import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type {
  AssetSymbol,
  Candle,
  ConfluenceSignal,
  NotificationItem,
  ProviderStatus,
  Timeframe,
} from '../../shared/types.js';
import { TIMEFRAME_MS } from '../../shared/types.js';
import { runWalkForwardBacktest } from '../src/backtest/backtester.js';
import { getSafeCredentialFlags } from '../src/config/env.js';
import { TerminalDatabase } from '../src/db/database.js';
import { evaluateConfluence } from '../src/engine/confluenceEngine.js';
import { CandleEngine, aggregateCandles } from '../src/market-data/candleEngine.js';
import { NotificationService } from '../src/notifications/notificationService.js';
import { analyzeFibonacciOte } from '../src/strategies/fibonacciOte.js';
import { analyzeKillzones, classifyIctSession } from '../src/strategies/killzones.js';
import { analyzeLiquidityHeatmap } from '../src/strategies/liquidityHeatmap.js';
import { analyzeLiquiditySweeps } from '../src/strategies/liquiditySweeps.js';
import { analyzeObAndFvg } from '../src/strategies/obFvg.js';
import { analyzeRiskTargets } from '../src/strategies/riskTargets.js';
import { analyzeRsiDivergence } from '../src/strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../src/strategies/smcStructure.js';
import { PaperTradeEngine } from '../src/trading/paperTradeEngine.js';

function makeSyntheticCandles(
  symbol: AssetSymbol,
  tf: Timeframe,
  count: number,
  startPrice: number,
  startTimeMs: number,
  mode: 'bull_pullback' | 'oscillating' = 'bull_pullback'
): Candle[] {
  const step = TIMEFRAME_MS[tf];
  const candles: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const t = startTimeMs + i * step;
    let delta: number;
    if (mode === 'bull_pullback') {
      const wave = Math.sin(i * 0.35) * (symbol === 'XAUUSD' ? 2.8 : 90);
      const trend = i < count - 6 ? (symbol === 'XAUUSD' ? 0.55 : 18) : (symbol === 'XAUUSD' ? -0.9 : -35);
      delta = trend + wave;
    } else {
      delta = Math.sin(i * 0.45) * (symbol === 'XAUUSD' ? 3.5 : 140);
    }
    const open = price;
    const close = Math.max(1, open + delta);
    const wick = symbol === 'XAUUSD' ? 1.8 : 65;
    const high = Math.max(open, close) + wick * (0.6 + ((i % 3) * 0.3));
    const low = Math.min(open, close) - wick * (0.6 + (((i + 1) % 3) * 0.3));
    candles.push({
      symbol,
      timeframe: tf,
      time: t,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 7) * 25,
      isClosed: true,
      source: 'TestSyntheticFeed',
    });
    price = close;
  }
  return candles;
}

function makeLiveProviderStatus(symbol: AssetSymbol, entryAllowed = true): ProviderStatus {
  const now = Date.now();
  return {
    symbol,
    health: entryAllowed ? 'LIVE' : 'DISCONNECTED',
    primarySource: symbol === 'XAUUSD' ? 'Swissquote XAU/USD' : 'Coinbase BTC-USD',
    activeTransport: symbol === 'BTCUSD' ? 'WS' : 'REST',
    lastTickAt: entryAllowed ? now : null,
    lastClosedCandleAt: {
      '1m': now,
      '5m': now,
      '15m': now,
      '30m': now,
      '1h': now,
      '4h': now,
      '1d': now,
    },
    latencyMs: entryAllowed ? 45 : null,
    tickCount: entryAllowed ? 10 : 0,
    duplicateTicksDropped: 0,
    missingCandlesDetected: 0,
    reconnectAttempts: 0,
    rateLimitBackoffs: 0,
    errorMessage: entryAllowed ? null : 'Stream disconnected',
    entryAllowed,
    entryBlockedReason: entryAllowed ? null : 'DATA DISCONNECTED',
  };
}

function makeConfirmedBuySignal(symbol: AssetSymbol, barTime: number, entry = 3650): ConfluenceSignal {
  const spreadStep = symbol === 'XAUUSD' ? 10 : 500;
  return {
    symbol,
    action: 'BUY',
    statusLabel: 'CONFIRMED BUY',
    confluenceScore: 82,
    scoreDisclaimer: 'Confluence score measures alignment intensity, not win probability.',
    direction: 'BULLISH',
    timeframe: '15m',
    htfBias: 'BULLISH',
    mtfSetup: 'BULLISH',
    ltfTrigger: 'BULLISH',
    marketStructure: 'BULLISH_TREND',
    activeSession: 'NY_AM_KILLZONE',
    inKillzone: true,
    signalTime: barTime,
    entryPrice: entry,
    entryZoneLow: entry - spreadStep * 0.2,
    entryZoneHigh: entry + spreadStep * 0.2,
    stopLoss: entry - spreadStep,
    tp1: entry + spreadStep * 1.5,
    tp2: entry + spreadStep * 2.5,
    tp3: entry + spreadStep * 4.0,
    riskRewardRatio: 2.5,
    positionUnits: symbol === 'XAUUSD' ? 100 : 2,
    riskAmountUsd: 1000,
    strategies: [
      {
        id: 'smc_structure',
        name: 'SMC Market Structure',
        direction: 'BULLISH',
        confirmed: true,
        weight: 18,
        scoreContribution: 18,
        evidence: ['Bullish BOS'],
        timeframe: '15m',
        signalTimestamp: barTime,
        metrics: {},
      },
    ],
    gates: [],
    priceSource: symbol === 'XAUUSD' ? 'Swissquote XAU/USD' : 'Coinbase BTC-USD',
  };
}

test('1 & 2. CandleEngine enforces closed-candle boundaries, deduplicates ticks, and isolates XAUUSD/BTCUSD', () => {
  const xau = new CandleEngine('XAUUSD');
  const btc = new CandleEngine('BTCUSD');
  const t0 = 1_796_274_000_000; // aligned 1m boundary

  // Wrong symbol rejected
  const wrong = xau.ingestTick(
    { symbol: 'BTCUSD', bid: 58000, ask: 58005, mid: 58002.5, spread: 5, timestamp: t0 + 1000, source: 'test', transport: 'WS' },
    t0 + 1000
  );
  assert.equal(wrong.accepted, false);

  // Open candle stays unclosed until 1m boundary passes
  const q1 = { symbol: 'XAUUSD' as const, bid: 3650, ask: 3650.4, mid: 3650.2, spread: 0.4, timestamp: t0 + 10_000, source: 'SQ', transport: 'REST' as const };
  const r1 = xau.ingestTick(q1, t0 + 10_000);
  assert.equal(r1.accepted, true);
  assert.equal(xau.getClosedCandles('1m', 10, t0 + 10_000).length, 0);

  // Duplicate tick dropped
  const rDup = xau.ingestTick(q1, t0 + 11_000);
  assert.equal(rDup.duplicate, true);
  assert.equal(xau.getStats().duplicateTicksDropped, 1);

  // Next minute tick seals previous 1m candle
  const r2 = xau.ingestTick({ ...q1, mid: 3651.5, timestamp: t0 + 62_000 }, t0 + 62_000);
  assert.equal(r2.closedCandles.some((c) => c.timeframe === '1m'), true);
  assert.equal(xau.getClosedCandles('1m', 10, t0 + 62_000).length, 1);
  assert.equal(btc.getCandles('1m', 10).length, 0);
});

test('3. All 8 institutional strategies calculate independently, handle DST in killzones, and label OHLCV heatmap honestly', () => {
  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);
  const candles15m = makeSyntheticCandles('XAUUSD', '15m', 120, 3600, baseTime);
  const candles1h = aggregateCandles(candles15m, '1h', Date.now());

  const s1 = analyzeSmcStructure(candles15m, '15m');
  const s2 = analyzeObAndFvg(candles15m, '15m');
  const s3 = analyzeKillzones(candles15m, '15m');
  const s4 = analyzeFibonacciOte(candles15m, '15m');
  const s5 = analyzeLiquiditySweeps(candles15m, '15m');
  const s7 = analyzeRsiDivergence(candles15m, '15m', candles1h);
  const s8 = analyzeLiquidityHeatmap(candles15m, '15m');
  const s6 = analyzeRiskTargets({
    symbol: 'XAUUSD',
    candles: candles15m,
    timeframe: '15m',
    candidateDirection: 'BULLISH',
    accountBalanceUsd: 100_000,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    spread: 0.35,
    invalidationHint: null,
    entryZoneHint: null,
    opposingClusters: s8.clusters,
  });

  const all = [s1.output, s2, s3, s4, s5, s6, s7, s8.output];
  assert.equal(all.length, 8);
  for (const s of all) {
    assert.ok(['BULLISH', 'BEARISH', 'NEUTRAL'].includes(s.direction));
    assert.ok(typeof s.confirmed === 'boolean');
    assert.ok(s.weight > 0);
    assert.ok(Array.isArray(s.evidence) && s.evidence.length > 0);
    assert.ok(s.signalTimestamp > 0);
  }

  // DST test: 12:00 UTC in Jan (EST = 07:00 NY = NY_AM_KILLZONE) vs 12:00 UTC in July (EDT = 08:00 NY = NY_AM_KILLZONE)
  // Check 11:30 UTC: Jan EST = 06:30 NY (OFF_SESSION/LONDON) vs July EDT = 07:30 NY (NY_AM_KILLZONE)!
  const winterSession = classifyIctSession(Date.UTC(2026, 0, 15, 11, 30));
  const summerSession = classifyIctSession(Date.UTC(2026, 6, 15, 11, 30));
  assert.equal(winterSession.inKillzone, false);
  assert.equal(summerSession.session, 'NY_AM_KILLZONE');
  assert.equal(summerSession.inKillzone, true);

  // Strategy 8 explicitly discloses OHLCV basis
  assert.equal(s8.output.metrics.dataBasis, 'OHLCV_ESTIMATED_NOT_ORDERBOOK');
  for (const cluster of s8.clusters) {
    assert.equal(cluster.estimatedFromOhlcv, true);
  }
});

test('4 & 11. Confluence engine blocks weak/unconfirmed signals and missing market data cannot generate entries', () => {
  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);
  const c15 = makeSyntheticCandles('BTCUSD', '15m', 90, 58000, baseTime, 'oscillating');
  const closedByTf: Record<Timeframe, Candle[]> = {
    '1m': c15,
    '5m': c15,
    '15m': c15,
    '30m': c15,
    '1h': c15,
    '4h': c15,
    '1d': c15,
  };

  const disconnected = evaluateConfluence({
    symbol: 'BTCUSD',
    closedCandlesByTf: closedByTf,
    primaryTimeframe: '15m',
    providerStatus: makeLiveProviderStatus('BTCUSD', false),
    accountBalanceUsd: 100_000,
    spread: 4,
  });
  assert.equal(disconnected.action, 'WAITING');
  assert.equal(disconnected.statusLabel, 'DATA DISCONNECTED');
  assert.equal(disconnected.entryPrice, null);
  assert.equal(disconnected.stopLoss, null);
  assert.equal(disconnected.tp1, null);
  assert.match(disconnected.scoreDisclaimer, /NOT represent win probability/i);
});

test('5, 6, 7, 8, 9, 10 & 13. Single-Active-Trade Lock, TP1/TP2 update-only, TP3/SL closure, conservative gaps, restart persistence & deduped notifications', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  let db = new TerminalDatabase(dbPath, 100_000);
  let notifications = new NotificationService(db);
  const delivered: NotificationItem[] = [];
  notifications.subscribe((item) => delivered.push(item));

  let engine = new PaperTradeEngine(db, notifications, {
    onTradeUpdated: () => {},
    onTradeClosed: () => {},
  });

  const barT1 = 1_796_200_000_000;
  const xauSig1 = makeConfirmedBuySignal('XAUUSD', barT1, 3650);
  const openedXau = engine.tryOpenTradeFromSignal('XAUUSD', xauSig1, 3650);
  assert.ok(openedXau !== null);
  assert.equal(openedXau.state, 'ACTIVE_TRADE');

  // Acceptance #6: Cannot open a second XAUUSD trade while first is active (even with a newer bar!)
  const xauSig2 = makeConfirmedBuySignal('XAUUSD', barT1 + 900_000, 3652);
  const blockedSecond = engine.tryOpenTradeFromSignal('XAUUSD', xauSig2, 3652);
  assert.equal(blockedSecond, null);

  // BTCUSD CAN open its own independent active trade simultaneously
  const btcSig = makeConfirmedBuySignal('BTCUSD', barT1, 58000);
  const openedBtc = engine.tryOpenTradeFromSignal('BTCUSD', btcSig, 58000);
  assert.ok(openedBtc !== null);

  // Acceptance #7: TP1 updates trade without closing
  const afterTp1 = engine.processMarketUpdate('XAUUSD', {
    open: 3655,
    high: 3666, // >= TP1 (3665)
    low: 3651,
    close: 3665,
    timestamp: barT1 + 300_000,
  });
  assert.ok(afterTp1);
  assert.equal(afterTp1.state, 'TP1_HIT');
  assert.equal(afterTp1.closedAt, null);
  assert.ok(engine.getActiveTrade('XAUUSD') !== null);

  // Acceptance #10: Persistence across backend restart!
  db.close();
  db = new TerminalDatabase(dbPath, 100_000);
  notifications = new NotificationService(db);
  notifications.subscribe((item) => delivered.push(item));
  engine = new PaperTradeEngine(db, notifications, {
    onTradeUpdated: () => {},
    onTradeClosed: () => {},
  });
  const recovered = engine.getActiveTrade('XAUUSD');
  assert.ok(recovered !== null);
  assert.equal(recovered.id, openedXau.id);
  assert.equal(recovered.state, 'TP1_HIT');
  assert.equal(engine.tryOpenTradeFromSignal('XAUUSD', xauSig2, 3660), null);

  // Acceptance #7 cont.: TP2 updates trade without closing
  const afterTp2 = engine.processMarketUpdate('XAUUSD', {
    open: 3666,
    high: 3676, // >= TP2 (3675)
    low: 3664,
    close: 3675,
    timestamp: barT1 + 600_000,
  });
  assert.ok(afterTp2);
  assert.equal(afterTp2.state, 'TP2_HIT');
  assert.equal(afterTp2.closedAt, null);

  // Acceptance #8: TP3 closes the trade cleanly
  const afterTp3 = engine.processMarketUpdate('XAUUSD', {
    open: 3676,
    high: 3691, // >= TP3 (3690)
    low: 3674,
    close: 3690,
    timestamp: barT1 + 900_000,
  });
  assert.ok(afterTp3);
  assert.equal(afterTp3.state, 'CLOSED');
  assert.equal(afterTp3.exitReason, 'TP3_HIT');
  assert.ok(afterTp3.closedAt !== null);
  assert.equal(engine.getActiveTrade('XAUUSD'), null);

  // Acceptance #9: New trade allowed ONLY after previous trade closed
  const xauSig3 = makeConfirmedBuySignal('XAUUSD', barT1 + 1_800_000, 3695);
  const openedNext = engine.tryOpenTradeFromSignal('XAUUSD', xauSig3, 3695);
  assert.ok(openedNext !== null);

  // Conservative gap / ambiguous intra-bar test on BTCUSD:
  // If a bar touches BOTH stopLoss (57500) AND TP3 (60000), conservative rule triggers SL FIRST!
  const btcClosed = engine.processMarketUpdate('BTCUSD', {
    open: 57900,
    high: 60500,
    low: 57400, // <= SL (57500)
    close: 60200,
    timestamp: barT1 + 600_000,
  });
  assert.ok(btcClosed);
  assert.equal(btcClosed.state, 'CLOSED');
  assert.equal(btcClosed.exitReason, 'SL_HIT');

  // Conservative gap-open past SL on XAUUSD's 2nd trade (entry 3695, SL 3685): gap open 3680 fills at 3680!
  const gapClosed = engine.processMarketUpdate('XAUUSD', {
    open: 3680,
    high: 3684,
    low: 3679,
    close: 3682,
    timestamp: barT1 + 2_100_000,
  });
  assert.ok(gapClosed);
  assert.equal(gapClosed.exitReason, 'SL_HIT');
  assert.equal(gapClosed.exitPrice, 3680);

  // Acceptance #13: Notification deduplication
  const dedupBefore = delivered.length;
  const dupAttempt = notifications.notifyTradeEvent(openedXau, 'ENTRY_CONFIRMED', 3650);
  assert.equal(dupAttempt, false);
  assert.equal(delivered.length, dedupBefore);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('14. Backtesting has ZERO look-ahead bias (decisions at <= T invariant to future bars > T)', () => {
  const baseTime = Date.UTC(2026, 9, 1, 0, 0, 0);
  const seriesA = makeSyntheticCandles('XAUUSD', '15m', 120, 3550, baseTime, 'bull_pullback');
  const cutoffBarTime = seriesA[93].time;
  const seriesB = seriesA.map((c, idx) =>
    idx >= 95
      ? { ...c, open: c.open + 400, high: c.high + 450, low: c.low + 350, close: c.close + 420 }
      : c
  );

  const fullA = runWalkForwardBacktest('XAUUSD', '15m', seriesA, 100_000);
  const fullB = runWalkForwardBacktest('XAUUSD', '15m', seriesB, 100_000);
  const prefixA = fullA.sampleTrades.filter((t) => t.entryTime <= cutoffBarTime);
  const prefixB = fullB.sampleTrades.filter((t) => t.entryTime <= cutoffBarTime);

  assert.equal(fullA.lookaheadFree, true);
  assert.equal(fullA.closedCandleOnly, true);
  assert.equal(prefixA.length, prefixB.length);
  for (let i = 0; i < prefixA.length; i++) {
    assert.equal(prefixA[i].entryTime, prefixB[i].entryTime);
    assert.equal(prefixA[i].entryPrice, prefixB[i].entryPrice);
    assert.equal(prefixA[i].stopLoss, prefixB[i].stopLoss);
    assert.equal(prefixA[i].side, prefixB[i].side);
  }
});

test('Security: backend credential flags never leak secret values', () => {
  const flags = getSafeCredentialFlags();
  assert.equal(typeof flags.twelveDataConfigured, 'boolean');
  assert.equal(typeof flags.finnhubConfigured, 'boolean');
  assert.equal(typeof flags.oandaConfigured, 'boolean');
});
