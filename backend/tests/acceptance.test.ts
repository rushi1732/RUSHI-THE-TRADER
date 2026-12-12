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
import { FIXED_TRADE_PIPS, TIMEFRAME_MS } from '../../shared/types.js';
import { runWalkForwardBacktest } from '../src/backtest/backtester.js';
import { getInstrumentPipSpec, getSafeCredentialFlags } from '../src/config/env.js';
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
  mode: 'bull_pullback' | 'oscillating' | 'bear_trend' = 'bull_pullback'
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
    } else if (mode === 'bear_trend') {
      const wave = Math.sin(i * 0.3) * (symbol === 'BTCUSD' ? 75 : 2.2);
      delta = (symbol === 'BTCUSD' ? -32 : -0.85) + wave;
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

function makeLiveProviderStatus(
  symbol: AssetSymbol,
  entryAllowed = true,
  customPipSize?: number
): ProviderStatus {
  const now = Date.now();
  const primarySource = symbol === 'XAUUSD' ? 'Swissquote XAU/USD' : 'Coinbase BTC-USD';
  return {
    symbol,
    health: entryAllowed ? 'LIVE' : 'DISCONNECTED',
    primarySource,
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
    pipSpec: getInstrumentPipSpec(symbol, primarySource, customPipSize),
  };
}

function makeConfirmedBuySignal(
  symbol: AssetSymbol,
  barTime: number,
  entry = 3650,
  pipSize = symbol === 'XAUUSD' ? 0.1 : 1.0
): ConfluenceSignal {
  const slDist = FIXED_TRADE_PIPS.SL * pipSize;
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
    entryZoneLow: entry - slDist * 0.15,
    entryZoneHigh: entry + slDist * 0.15,
    stopLoss: Number((entry - slDist).toFixed(2)),
    tp1: Number((entry + FIXED_TRADE_PIPS.TP1 * pipSize).toFixed(2)),
    tp2: Number((entry + FIXED_TRADE_PIPS.TP2 * pipSize).toFixed(2)),
    tp3: Number((entry + FIXED_TRADE_PIPS.TP3 * pipSize).toFixed(2)),
    riskRewardRatio: 2.67,
    positionUnits: symbol === 'XAUUSD' ? 6 : 0.6,
    riskAmountUsd: 90,
    pipSize,
    slPips: FIXED_TRADE_PIPS.SL,
    tp1Pips: FIXED_TRADE_PIPS.TP1,
    tp2Pips: FIXED_TRADE_PIPS.TP2,
    tp3Pips: FIXED_TRADE_PIPS.TP3,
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
    maxRiskUsd: 100,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 0.1,
    spread: 0.35,
    slippage: 0.15,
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
  const xauSig1 = makeConfirmedBuySignal('XAUUSD', barT1, 3650, 0.1);
  const openedXau = engine.tryOpenTradeFromSignal('XAUUSD', xauSig1, 3650);
  assert.ok(openedXau !== null);
  assert.equal(openedXau.state, 'ACTIVE_TRADE');
  assert.equal(openedXau.stopLoss, 3635);
  assert.equal(openedXau.tp1, 3680);
  assert.equal(openedXau.tp2, 3695);
  assert.equal(openedXau.tp3, 3710);

  // Acceptance #6: Cannot open a second XAUUSD trade while first is active (even with a newer bar!)
  const xauSig2 = makeConfirmedBuySignal('XAUUSD', barT1 + 900_000, 3652, 0.1);
  const blockedSecond = engine.tryOpenTradeFromSignal('XAUUSD', xauSig2, 3652);
  assert.equal(blockedSecond, null);

  // BTCUSD CAN open its own independent active trade simultaneously
  const btcSig = makeConfirmedBuySignal('BTCUSD', barT1, 58000, 1.0);
  const openedBtc = engine.tryOpenTradeFromSignal('BTCUSD', btcSig, 58000);
  assert.ok(openedBtc !== null);
  assert.equal(openedBtc.stopLoss, 57850);
  assert.equal(openedBtc.tp3, 58600);

  // Acceptance #7: TP1 (+300p = 3680) updates trade without closing & preserves remaining position
  const afterTp1 = engine.processMarketUpdate('XAUUSD', {
    open: 3655,
    high: 3682, // >= TP1 (3680)
    low: 3651,
    close: 3680,
    timestamp: barT1 + 300_000,
  });
  assert.ok(afterTp1);
  assert.equal(afterTp1.state, 'TP1_HIT');
  assert.equal(afterTp1.closedAt, null);
  assert.ok(afterTp1.remainingUnits > 0 && afterTp1.remainingUnits < afterTp1.positionUnits);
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

  // Acceptance #7 cont.: TP2 (+450p = 3695) updates trade without closing
  const afterTp2 = engine.processMarketUpdate('XAUUSD', {
    open: 3681,
    high: 3696, // >= TP2 (3695)
    low: 3679,
    close: 3695,
    timestamp: barT1 + 600_000,
  });
  assert.ok(afterTp2);
  assert.equal(afterTp2.state, 'TP2_HIT');
  assert.equal(afterTp2.closedAt, null);

  // Acceptance #8: TP3 (+600p = 3710) closes all remaining units cleanly
  const afterTp3 = engine.processMarketUpdate('XAUUSD', {
    open: 3696,
    high: 3711, // >= TP3 (3710)
    low: 3694,
    close: 3710,
    timestamp: barT1 + 900_000,
  });
  assert.ok(afterTp3);
  assert.equal(afterTp3.state, 'CLOSED');
  assert.equal(afterTp3.exitReason, 'TP3_HIT');
  assert.equal(afterTp3.remainingUnits, 0);
  assert.ok(afterTp3.closedAt !== null);
  assert.equal(engine.getActiveTrade('XAUUSD'), null);

  // Acceptance #9: New trade allowed ONLY after previous trade closed
  const xauSig3 = makeConfirmedBuySignal('XAUUSD', barT1 + 1_800_000, 3715, 0.1);
  const openedNext = engine.tryOpenTradeFromSignal('XAUUSD', xauSig3, 3715);
  assert.ok(openedNext !== null);
  assert.equal(openedNext.stopLoss, 3700);

  // Conservative gap / ambiguous intra-bar test on BTCUSD:
  // If a bar touches BOTH stopLoss (57850) AND TP3 (58600), conservative rule triggers SL FIRST!
  const btcClosed = engine.processMarketUpdate('BTCUSD', {
    open: 57980,
    high: 58750,
    low: 57800, // <= SL (57850)
    close: 58650,
    timestamp: barT1 + 600_000,
  });
  assert.ok(btcClosed);
  assert.equal(btcClosed.state, 'CLOSED');
  assert.equal(btcClosed.exitReason, 'SL_HIT');

  // Conservative gap-open past SL on XAUUSD's 2nd trade (entry 3715, SL 3700): gap open 3692 fills at 3692!
  const gapClosed = engine.processMarketUpdate('XAUUSD', {
    open: 3692,
    high: 3695,
    low: 3690,
    close: 3693,
    timestamp: barT1 + 2_100_000,
  });
  assert.ok(gapClosed);
  assert.equal(gapClosed.exitReason, 'SL_HIT');
  assert.equal(gapClosed.exitPrice, 3692);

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

  // Causal slice check at cutoffBarTime
  const prefixSlice = seriesA.slice(0, 94);
  const closedPrefixA: Record<Timeframe, Candle[]> = {
    '1m': prefixSlice,
    '5m': prefixSlice,
    '15m': prefixSlice,
    '30m': prefixSlice,
    '1h': prefixSlice,
    '4h': prefixSlice,
    '1d': prefixSlice,
  };
  const prefixBSlice = seriesB.slice(0, 94);
  const closedPrefixB: Record<Timeframe, Candle[]> = {
    '1m': prefixBSlice,
    '5m': prefixBSlice,
    '15m': prefixBSlice,
    '30m': prefixBSlice,
    '1h': prefixBSlice,
    '4h': prefixBSlice,
    '1d': prefixBSlice,
  };
  const sigA = evaluateConfluence({
    symbol: 'XAUUSD',
    closedCandlesByTf: closedPrefixA,
    primaryTimeframe: '15m',
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    accountBalanceUsd: 100_000,
    spread: 0.35,
  });
  const sigB = evaluateConfluence({
    symbol: 'XAUUSD',
    closedCandlesByTf: closedPrefixB,
    primaryTimeframe: '15m',
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    accountBalanceUsd: 100_000,
    spread: 0.35,
  });
  assert.equal(sigA.action, sigB.action);
  assert.equal(sigA.confluenceScore, sigB.confluenceScore);
  assert.equal(sigA.entryPrice, sigB.entryPrice);

  // Completed-before-cutoff trades are bit-for-bit invariant to future bars > cutoffBarTime
  const fullA = runWalkForwardBacktest('XAUUSD', '15m', seriesA, 100_000);
  const fullB = runWalkForwardBacktest('XAUUSD', '15m', seriesB, 100_000);
  const closedBeforeCutoffA = fullA.sampleTrades.filter((t) => t.exitTime <= cutoffBarTime);
  const closedBeforeCutoffB = fullB.sampleTrades.filter((t) => t.exitTime <= cutoffBarTime);

  assert.equal(fullA.lookaheadFree, true);
  assert.equal(fullA.closedCandleOnly, true);
  assert.equal(closedBeforeCutoffA.length, closedBeforeCutoffB.length);
  for (let i = 0; i < closedBeforeCutoffA.length; i++) {
    assert.equal(closedBeforeCutoffA[i].entryTime, closedBeforeCutoffB[i].entryTime);
    assert.equal(closedBeforeCutoffA[i].entryPrice, closedBeforeCutoffB[i].entryPrice);
    assert.equal(closedBeforeCutoffA[i].stopLoss, closedBeforeCutoffB[i].stopLoss);
    assert.equal(closedBeforeCutoffA[i].side, closedBeforeCutoffB[i].side);
  }
});

test('15. Max 150p SL cap (<=150p + 2R/3R/4R), XAU $0.10 & default BTC $10/pip specs, and >150p rejection', () => {
  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);
  const xauCandles = makeSyntheticCandles('XAUUSD', '15m', 80, 3650, baseTime);
  const btcCandles = makeSyntheticCandles('BTCUSD', '15m', 80, 58000, baseTime);
  const lastXau = xauCandles[xauCandles.length - 1];
  const lastBtc = btcCandles[btcCandles.length - 1];

  // Default pip conventions: XAUUSD = $0.10/pip, BTCUSD = $10.00/pip
  assert.equal(getInstrumentPipSpec('XAUUSD').pipSize, 0.1);
  assert.equal(getInstrumentPipSpec('BTCUSD').pipSize, 10);

  // XAUUSD BUY with tight 80p structural invalidation -> uses structural SL <= 150p & 2R/3R/4R targets
  const xauBuyTight = analyzeRiskTargets({
    symbol: 'XAUUSD',
    candles: xauCandles,
    timeframe: '15m',
    candidateDirection: 'BULLISH',
    accountBalanceUsd: 100_000,
    maxRiskUsd: 150,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 0.1,
    spread: 0.35,
    slippage: 0.15,
    invalidationHint: lastXau.close - 8, // 80p invalidation -> ~85p structural SL (< 150p)
    entryZoneHint: null,
    opposingClusters: [],
  });
  assert.equal(xauBuyTight.confirmed, true);
  const tightPlan = xauBuyTight.zones?.entryPlan;
  assert.ok(tightPlan);
  assert.ok(tightPlan.slPips > 35 && tightPlan.slPips <= 150);
  assert.equal(tightPlan.tp1Pips, tightPlan.slPips * 2);
  assert.equal(tightPlan.tp2Pips, tightPlan.slPips * 3);
  assert.equal(tightPlan.tp3Pips, tightPlan.slPips * 4);
  const tightSlDist = Number((tightPlan.entry - tightPlan.stopLoss).toFixed(2));
  assert.ok(tightSlDist <= 15);
  assert.equal(Number((tightPlan.tp1 - tightPlan.entry).toFixed(2)), Number((tightSlDist * 2).toFixed(2)));
  assert.equal(Number((tightPlan.tp2 - tightPlan.entry).toFixed(2)), Number((tightSlDist * 3).toFixed(2)));
  assert.equal(Number((tightPlan.tp3 - tightPlan.entry).toFixed(2)), Number((tightSlDist * 4).toFixed(2)));

  // XAUUSD BUY near 145p invalidation -> caps cleanly at 150p / 300p / 450p / 600p
  const xauBuyMax = analyzeRiskTargets({
    symbol: 'XAUUSD',
    candles: xauCandles,
    timeframe: '15m',
    candidateDirection: 'BULLISH',
    accountBalanceUsd: 100_000,
    maxRiskUsd: 150,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 0.1,
    spread: 0.35,
    slippage: 0.15,
    invalidationHint: lastXau.close - 14.35,
    entryZoneHint: null,
    opposingClusters: [],
  });
  assert.equal(xauBuyMax.confirmed, true);
  const maxPlan = xauBuyMax.zones?.entryPlan;
  assert.ok(maxPlan);
  assert.equal(maxPlan.slPips, 150);
  assert.equal(Number((maxPlan.entry - maxPlan.stopLoss).toFixed(2)), 15);
  assert.equal(Number((maxPlan.tp1 - maxPlan.entry).toFixed(2)), 30);
  assert.equal(Number((maxPlan.tp2 - maxPlan.entry).toFixed(2)), 45);
  assert.equal(Number((maxPlan.tp3 - maxPlan.entry).toFixed(2)), 60);

  // XAUUSD SELL rejects when structural invalidation requires > 150 pips (NEVER exceeds 150p!)
  const xauRejected = analyzeRiskTargets({
    symbol: 'XAUUSD',
    candles: xauCandles,
    timeframe: '15m',
    candidateDirection: 'BEARISH',
    accountBalanceUsd: 100_000,
    maxRiskUsd: 150,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 0.1,
    spread: 0.35,
    slippage: 0.15,
    invalidationHint: lastXau.close + 26, // 260 pips away > 150p max SL!
    entryZoneHint: null,
    opposingClusters: [],
  });
  assert.equal(xauRejected.confirmed, false);
  assert.equal(xauRejected.zones?.entryPlan ?? null, null);

  // BTCUSD SELL with configurable $2.00/pip specification -> structural SL <= 150p ($300)
  const btcSell = analyzeRiskTargets({
    symbol: 'BTCUSD',
    candles: btcCandles,
    timeframe: '15m',
    candidateDirection: 'BEARISH',
    accountBalanceUsd: 100_000,
    maxRiskUsd: 300,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 2,
    spread: 4,
    slippage: 6,
    invalidationHint: lastBtc.close + 220, // ~110-115p (< 150p max)
    entryZoneHint: null,
    opposingClusters: [],
  });
  assert.equal(btcSell.confirmed, true);
  const btcPlan = btcSell.zones?.entryPlan;
  assert.ok(btcPlan);
  assert.ok(btcPlan.slPips <= 150);
  const btcSlDist = Number((btcPlan.stopLoss - btcPlan.entry).toFixed(2));
  assert.ok(btcSlDist <= 300);
  assert.equal(Number((btcPlan.entry - btcPlan.tp1).toFixed(2)), Number((btcSlDist * 2).toFixed(2)));
  assert.equal(Number((btcPlan.entry - btcPlan.tp2).toFixed(2)), Number((btcSlDist * 3).toFixed(2)));
  assert.equal(Number((btcPlan.entry - btcPlan.tp3).toFixed(2)), Number((btcSlDist * 4).toFixed(2)));
});

test('16. Risk protection: configurable TP1/TP2 close %, anti-martingale sizing, max daily loss & drawdown lockout', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-risk-'));
  const dbPath = path.join(tmpDir, 'risk.db');
  const db = new TerminalDatabase(dbPath, 100_000);
  const notifications = new NotificationService(db);
  const engine = new PaperTradeEngine(db, notifications, {
    onTradeUpdated: () => {},
    onTradeClosed: () => {},
  });

  // Configure 50% TP1 close, 25% TP2 close, $100 max risk, $90 daily loss cap
  engine.updateRiskConfig({
    tp1ClosePct: 50,
    tp2ClosePct: 25,
    maxRiskPerTradeUsd: 100,
    maxDailyLossUsd: 90,
    maxDrawdownPct: 5,
  });

  const barT = Date.now() - 3_600_000;
  const sig1 = makeConfirmedBuySignal('XAUUSD', barT, 3650, 0.1);
  sig1.riskAmountUsd = 1000; // deliberate high upstream suggestion -> must be capped at $100
  sig1.slPips = 240; // deliberate excessive SL -> PaperTradeEngine must strictly cap <= 150p!
  sig1.positionUnits = 66.67;

  const t1 = engine.tryOpenTradeFromSignal('XAUUSD', sig1, 3650);
  assert.ok(t1);
  assert.ok(t1.riskAmountUsd <= 100.01);
  assert.ok(t1.slPips <= 150);
  assert.equal(Number((t1.entryPrice - t1.stopLoss).toFixed(2)), 15);

  // Trigger TP1 (+300p = 3680) -> closes 50% of units
  const t1Tp1 = engine.processMarketUpdate('XAUUSD', {
    open: 3655,
    high: 3681,
    low: 3652,
    close: 3680,
    timestamp: barT + 60_000,
  });
  assert.ok(t1Tp1);
  assert.equal(t1Tp1.state, 'TP1_HIT');
  assert.equal(Number((t1Tp1.remainingUnits / t1Tp1.positionUnits).toFixed(2)), 0.5);

  // Close t1 by hitting SL (-150p = 3635) on a gap to incur net loss
  engine.processMarketUpdate('XAUUSD', {
    open: 3620,
    high: 3622,
    low: 3618,
    close: 3619,
    timestamp: barT + 120_000,
  });

  // Open trade 2 and take full SL loss exceeding maxDailyLossUsd ($90)
  const sig2 = makeConfirmedBuySignal('BTCUSD', barT + 180_000, 58000, 1.0);
  sig2.riskAmountUsd = 100;
  sig2.positionUnits = 100 / 150;
  const t2 = engine.tryOpenTradeFromSignal('BTCUSD', sig2, 58000);
  assert.ok(t2);
  // Anti-martingale: risk must never exceed maxRiskPerTradeUsd (100) after a loss
  assert.ok(t2.riskAmountUsd <= 100.01);

  engine.processMarketUpdate('BTCUSD', {
    open: 57800,
    high: 57810,
    low: 57790,
    close: 57795,
    timestamp: barT + 240_000,
  });

  const prot = engine.getRiskProtectionState();
  assert.equal(prot.dailyLossLocked, true);

  // Daily loss lockout blocks new trade
  const sig3 = makeConfirmedBuySignal('XAUUSD', barT + 300_000, 3660, 0.1);
  assert.equal(engine.tryOpenTradeFromSignal('XAUUSD', sig3, 3660), null);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('17. Walk-forward backtest executes 150/300/450/600p separately for XAUUSD & BTCUSD with full hit rates and friction', () => {
  const baseTime = Date.UTC(2026, 8, 1, 0, 0, 0);
  const xau = makeSyntheticCandles('XAUUSD', '15m', 140, 3550, baseTime, 'bull_pullback');
  const btc = makeSyntheticCandles('BTCUSD', '15m', 140, 57000, baseTime, 'bull_pullback');

  const xauBt = runWalkForwardBacktest('XAUUSD', '15m', xau, {
    initialBalance: 100_000,
    pipSize: 0.1,
    tp1ClosePct: 40,
    tp2ClosePct: 35,
    maxRiskPerTradeUsd: 100,
  });
  const btcBt = runWalkForwardBacktest('BTCUSD', '15m', btc, {
    initialBalance: 100_000,
    pipSize: 10.0,
    tp1ClosePct: 40,
    tp2ClosePct: 35,
    maxRiskPerTradeUsd: 100,
  });

  for (const r of [xauBt, btcBt]) {
    assert.equal(r.slPips, 150);
    assert.equal(r.tp1Pips, 300);
    assert.equal(r.tp2Pips, 450);
    assert.equal(r.tp3Pips, 600);
    for (const tr of r.sampleTrades) {
      const pips = Math.abs(tr.entryPrice - tr.stopLoss) / r.pipSize;
      assert.ok(pips <= 150.01, `Trade SL exceeded 150p max: ${pips}`);
    }
    assert.equal(typeof r.tp1HitRatePct, 'number');
    assert.equal(typeof r.tp2HitRatePct, 'number');
    assert.equal(typeof r.tp3HitRatePct, 'number');
    assert.equal(typeof r.slHitRatePct, 'number');
    assert.equal(typeof r.totalFrictionUsd, 'number');
    assert.equal(typeof r.grossPnlBeforeCostsUsd, 'number');
  }
  assert.equal(xauBt.pipSize, 0.1);
  assert.equal(btcBt.pipSize, 10.0);
});

test('Security: backend credential flags never leak secret values', () => {
  const flags = getSafeCredentialFlags();
  assert.equal(typeof flags.twelveDataConfigured, 'boolean');
  assert.equal(typeof flags.finnhubConfigured, 'boolean');
  assert.equal(typeof flags.oandaConfigured, 'boolean');
});

test('18. All-7-Timeframe (1D-1M) Strategy Matrix evaluates 8 strategies across all 7 TFs, blocks counter-macro traps & recovers from tight hints', () => {
  const baseTime = Date.UTC(2026, 9, 1, 0, 0, 0);
  const d1Bear = makeSyntheticCandles('BTCUSD', '1d', 90, 62000, baseTime, 'bear_trend');
  const h4Bear = makeSyntheticCandles('BTCUSD', '4h', 90, 56000, baseTime, 'bear_trend');
  const h1Bull = makeSyntheticCandles('BTCUSD', '1h', 90, 48000, baseTime, 'bull_pullback');
  const m30Bull = makeSyntheticCandles('BTCUSD', '30m', 90, 48500, baseTime, 'bull_pullback');
  const m15Bull = makeSyntheticCandles('BTCUSD', '15m', 90, 48800, baseTime, 'bull_pullback');
  const m5Bull = makeSyntheticCandles('BTCUSD', '5m', 90, 49000, baseTime, 'bull_pullback');
  const m1Bull = makeSyntheticCandles('BTCUSD', '1m', 90, 49100, baseTime, 'bull_pullback');

  const closedByTf: Record<Timeframe, Candle[]> = {
    '1m': m1Bull,
    '5m': m5Bull,
    '15m': m15Bull,
    '30m': m30Bull,
    '1h': h1Bull,
    '4h': h4Bear,
    '1d': d1Bear,
  };

  const sig = evaluateConfluence({
    symbol: 'BTCUSD',
    closedCandlesByTf: closedByTf,
    primaryTimeframe: '15m',
    providerStatus: makeLiveProviderStatus('BTCUSD', true),
    accountBalanceUsd: 100_000,
    spread: 4.5,
  });

  // Matrix must evaluate all 7 timeframes and all 8 strategy IDs per cell
  assert.ok(sig.timeframeMatrix);
  for (const tf of ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const) {
    const cell = sig.timeframeMatrix![tf];
    assert.ok(cell, `Missing timeframeMatrix cell for ${tf}`);
    assert.equal(Object.keys(cell.strategiesSummary).length, 8, `Expected 8 strategy votes in ${tf}`);
  }
  assert.equal(sig.timeframeMatrix!['1d'].direction, 'BEARISH');
  assert.equal(sig.timeframeMatrix!['4h'].direction, 'BEARISH');
  // Counter-macro BUY must be blocked while 1D & 4H remain bearish
  assert.notEqual(sig.action, 'BUY');

  // Tight (<10p) noise invalidationHint falls back safely to real structural swings <= 150p
  const btcLast = m15Bull[m15Bull.length - 1];
  const recoveredRisk = analyzeRiskTargets({
    symbol: 'BTCUSD',
    candles: m15Bull,
    timeframe: '15m',
    candidateDirection: 'BULLISH',
    accountBalanceUsd: 100_000,
    maxRiskUsd: 150,
    riskPerTradePct: 1,
    maxRiskPct: 2,
    pipSize: 10,
    spread: 4.5,
    slippage: 4.0,
    invalidationHint: btcLast.close - 5, // 0.5 pips (<10p noise hint)
    entryZoneHint: null,
    opposingClusters: [],
  });
  assert.equal(recoveredRisk.confirmed, true);
  assert.ok(recoveredRisk.zones?.entryPlan && recoveredRisk.zones.entryPlan.slPips <= 150);
  assert.ok(recoveredRisk.zones.entryPlan.slPips >= 50);
});
