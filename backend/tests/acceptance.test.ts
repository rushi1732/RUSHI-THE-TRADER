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
  StrategyOutput,
  Timeframe,
} from '../../shared/types.js';
import {
  ACTIVE_STRATEGY_IDS,
  ANALYSIS_TIMEFRAMES_DESC,
  DEFAULT_ENABLED_STRATEGIES,
  FIXED_TRADE_PIPS,
  PAPER_EXECUTION_TIMEFRAME,
  STRATEGY_DISPLAY_NAMES,
  TIMEFRAME_MS,
  getStrategyComboKey,
  validateEnabledStrategiesInput,
  type EnabledStrategiesConfig,
} from '../../shared/types.js';
import { runWalkForwardBacktest } from '../src/backtest/backtester.js';
import { getInstrumentPipSpec, getSafeCredentialFlags } from '../src/config/env.js';
import { TerminalDatabase } from '../src/db/database.js';
import { evaluateConfluence } from '../src/engine/confluenceEngine.js';
import { analyzeMultiTimeframe, type MtfSummary } from '../src/engine/mtfAnalyzer.js';
import { getMarketSessionLabel } from '../src/engine/sessionHelper.js';
import { validateSignalGates } from '../src/engine/signalValidator.js';
import { CandleEngine } from '../src/market-data/candleEngine.js';
import { NotificationService } from '../src/notifications/notificationService.js';
import { analyzeObAndFvg } from '../src/strategies/obFvg.js';
import { analyzeRsiDivergence } from '../src/strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../src/strategies/smcStructure.js';
import { PaperTradeEngine } from '../src/trading/paperTradeEngine.js';

function closesToCandles(
  closes: number[],
  symbol: AssetSymbol,
  tf: Timeframe,
  startTimeMs: number,
  markLastIncomplete = false
): Candle[] {
  const step = TIMEFRAME_MS[tf];
  const wickScale = symbol === 'XAUUSD' ? 1 : 20;
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    const dn = (c < o ? 1.5 : 0.4) * wickScale;
    const up = (c > o ? 1.5 : 0.4) * wickScale;
    return {
      symbol,
      timeframe: tf,
      time: startTimeMs + i * step,
      open: o,
      high: Math.max(o, c) + up,
      low: Math.min(o, c) - dn,
      close: c,
      volume: 100 + (i % 5) * 20,
      isClosed: markLastIncomplete && i === closes.length - 1 ? false : true,
      source: 'TestSyntheticFeed',
    };
  });
}

function makeSyntheticCandles(
  symbol: AssetSymbol,
  tf: Timeframe,
  count: number,
  startPrice: number,
  startTimeMs: number,
  mode: 'bull_pullback' | 'bull_trend' | 'oscillating' | 'bear_trend' = 'bull_pullback',
  markLastIncomplete = false
): Candle[] {
  const step = TIMEFRAME_MS[tf];
  const candles: Candle[] = [];
  let price = startPrice;
  const unit = symbol === 'XAUUSD' ? 2.4 : 180;
  for (let i = 0; i < count; i++) {
    const t = startTimeMs + i * step;
    const cyclePos = i % 14;
    let delta: number;
    if (mode === 'bull_pullback') {
      const wave = cyclePos < 9 ? unit * 0.95 : -unit * 0.85;
      const tailPullback = i >= count - 6 ? -unit * 0.45 : 0;
      delta = wave + tailPullback;
    } else if (mode === 'bull_trend') {
      delta = cyclePos < 9 ? unit * 1.1 : -unit * 0.75;
    } else if (mode === 'bear_trend') {
      delta = cyclePos < 9 ? -unit * 1.1 : unit * 0.75;
    } else {
      delta = Math.sin(i * 0.45) * (symbol === 'XAUUSD' ? 3.5 : 140);
    }
    const open = price;
    const close = Math.max(1, open + delta);
    const wick = symbol === 'XAUUSD' ? 1.4 : 55;
    const high = Math.max(open, close) + wick * (0.5 + (i % 3) * 0.25);
    const low = Math.min(open, close) - wick * (0.5 + ((i + 1) % 3) * 0.25);
    candles.push({
      symbol,
      timeframe: tf,
      time: t,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 7) * 25,
      isClosed: markLastIncomplete && i === count - 1 ? false : true,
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
  pipSize = symbol === 'XAUUSD' ? 0.1 : 10.0,
  slPips = FIXED_TRADE_PIPS.SL,
  tp1Pips = FIXED_TRADE_PIPS.TP1,
  tp2Pips = FIXED_TRADE_PIPS.TP2,
  tp3Pips = FIXED_TRADE_PIPS.TP3
): ConfluenceSignal {
  const slDist = slPips * pipSize;
  const strategyObj = {
    id: 'smc_structure' as const,
    name: 'SMC Market Structure',
    enabled: true,
    direction: 'BULLISH' as const,
    finalDirection: 'BULLISH' as const,
    confirmed: true,
    confirmedDirection: 'BULLISH' as const,
    weight: 36,
    scoreContribution: 36,
    evidence: ['Bullish BOS confirmed on closed 5m candle'],
    bullishEvidence: ['Bullish BOS confirmed'],
    bearishEvidence: [],
    historicalEvidence: ['Historical Higher High & Higher Low sequence'],
    currentCandleEvidence: ['Closed 5m candle held Bullish BOS'],
    unconfirmedConditions: [],
    dataQuality: 'GOOD' as const,
    explanation: 'Bullish market structure confirmed after 5m candle closure.',
    timeframe: PAPER_EXECUTION_TIMEFRAME,
    signalTimestamp: barTime,
    metrics: { bosChochLabel: 'BOS UP', closedCandleConfirmed: true },
  };

  return {
    symbol,
    action: 'BUY',
    signalStatus: 'BUY',
    statusLabel: 'CONFIRMED BUY (5M PAPER)',
    reasonForSignal: '5M BUY setup confirmed across SMC, OB/FVG, and RSI(14) Divergence.',
    whyNoTrade: {
      blocked: false,
      decision: 'BUY',
      headline: 'BUY setup verified — all 3 strategies & 7-TF confirmation gates passed',
      reasons: ['All 3 strategies confirmed in aligned BULLISH direction.'],
      missingConfirmations: [],
      conflicts: [],
      historicalVsCurrentNote: 'Historical context separated cleanly from active closed-candle triggers.',
    },
    strategyConfirmationSummary: '3/3 Strategies Confirmed (SMC + OB/FVG + RSI(14) Divergence)',
    alternativeConfirmationEvidence: null,
    enabledStrategies: { ...DEFAULT_ENABLED_STRATEGIES },
    activeStrategyCount: 3,
    availableScore: 100,
    earnedScore: 86,
    confirmationPct: 86,
    enabledStrategyNames: [
      STRATEGY_DISPLAY_NAMES.smc_structure,
      STRATEGY_DISPLAY_NAMES.ob_fvg,
      STRATEGY_DISPLAY_NAMES.rsi_divergence,
    ],
    confluenceScore: 86,
    scoreDisclaimer:
      'Educational score (0-100) measures 3-strategy closed-candle alignment intensity only — it does NOT represent win probability or guarantee profit.',
    direction: 'BULLISH',
    timeframe: PAPER_EXECUTION_TIMEFRAME,
    htfBias: 'BULLISH',
    mtfSetup: 'BULLISH',
    ltfTrigger: 'BULLISH',
    supplementary1m: 'BULLISH',
    hasTimeframeConflict: false,
    conflictDetails: null,
    marketStructure: 'BULLISH_TREND',
    activeSession: 'NY_AM_KILLZONE',
    signalTime: barTime,
    entryPrice: entry,
    entryZoneLow: entry - slDist * 0.15,
    entryZoneHigh: entry + slDist * 0.15,
    stopLoss: Number((entry - slDist).toFixed(2)),
    tp1: Number((entry + tp1Pips * pipSize).toFixed(2)),
    tp2: Number((entry + tp2Pips * pipSize).toFixed(2)),
    tp3: Number((entry + tp3Pips * pipSize).toFixed(2)),
    pipSize,
    slPips,
    tp1Pips,
    tp2Pips,
    tp3Pips,
    rrTp1: Number((tp1Pips / slPips).toFixed(2)),
    rrTp2: Number((tp2Pips / slPips).toFixed(2)),
    rrTp3: Number((tp3Pips / slPips).toFixed(2)),
    riskRewardRatio: Number((tp3Pips / slPips).toFixed(2)),
    positionUnits: symbol === 'XAUUSD' ? 6 : 0.06,
    riskAmountUsd: 90,
    strategies: [strategyObj],
    gates: [],
    priceSource: symbol === 'XAUUSD' ? 'Swissquote XAU/USD' : 'Coinbase BTC-USD',
  };
}

test('1 & 2. CandleEngine enforces closed-candle boundaries, deduplicates ticks, and isolates XAUUSD/BTCUSD', () => {
  const xau = new CandleEngine('XAUUSD');
  const btc = new CandleEngine('BTCUSD');
  const t0 = 1_796_274_000_000;

  const wrong = xau.ingestTick(
    {
      symbol: 'BTCUSD',
      bid: 58000,
      ask: 58005,
      mid: 58002.5,
      spread: 5,
      timestamp: t0 + 1000,
      source: 'test',
      transport: 'WS',
    },
    t0 + 1000
  );
  assert.equal(wrong.accepted, false);

  const q1 = {
    symbol: 'XAUUSD' as const,
    bid: 3650,
    ask: 3650.4,
    mid: 3650.2,
    spread: 0.4,
    timestamp: t0 + 10_000,
    source: 'SQ',
    transport: 'REST' as const,
  };
  const r1 = xau.ingestTick(q1, t0 + 10_000);
  assert.equal(r1.accepted, true);
  assert.equal(xau.getClosedCandles('1m', 10, t0 + 10_000).length, 0);

  const rDup = xau.ingestTick(q1, t0 + 11_000);
  assert.equal(rDup.duplicate, true);
  assert.equal(xau.getStats().duplicateTicksDropped, 1);

  const r2 = xau.ingestTick({ ...q1, mid: 3651.5, timestamp: t0 + 62_000 }, t0 + 62_000);
  assert.equal(r2.closedCandles.some((c) => c.timeframe === '1m'), true);
  assert.equal(xau.getClosedCandles('1m', 10, t0 + 62_000).length, 1);
  assert.equal(btc.getCandles('1m', 10).length, 0);
});

test('3. Strictly 3 institutional strategies (SMC, OB/FVG, RSI(14) Divergence) calculate independently with closed-candle validation', () => {
  assert.deepEqual([...ACTIVE_STRATEGY_IDS], ['smc_structure', 'ob_fvg', 'rsi_divergence']);

  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);
  const candles5m = makeSyntheticCandles('XAUUSD', '5m', 120, 3600, baseTime, 'bull_pullback', true);

  const s1 = analyzeSmcStructure(candles5m, '5m');
  const s2 = analyzeObAndFvg(candles5m, '5m');
  const s3 = analyzeRsiDivergence(candles5m, '5m');

  const three = [s1.output, s2, s3];
  assert.equal(three.length, 3);
  assert.equal(s3.id, 'rsi_divergence');
  assert.equal(s3.name, 'RSI(14) DIVERGENCE');
  for (const s of three) {
    assert.ok(['BULLISH', 'BEARISH', 'MIXED', 'NEUTRAL'].includes(s.finalDirection));
    assert.equal(s.direction, s.finalDirection);
    assert.ok(['BULLISH', 'BEARISH', 'NONE'].includes(s.confirmedDirection));
    if (!s.confirmed) assert.equal(s.confirmedDirection, 'NONE');
    assert.ok(typeof s.confirmed === 'boolean');
    assert.ok(s.weight > 0);
    assert.ok(Array.isArray(s.bullishEvidence));
    assert.ok(Array.isArray(s.bearishEvidence));
    assert.ok(Array.isArray(s.historicalEvidence));
    assert.ok(Array.isArray(s.currentCandleEvidence));
    assert.ok(Array.isArray(s.unconfirmedConditions));
    assert.ok(['GOOD', 'LIMITED', 'STALE', 'MISSING'].includes(s.dataQuality));
    assert.ok(s.explanation.length > 10);
    // Must ignore the trailing incomplete candle (uses closed index 118, NOT index 119)
    assert.equal(s.signalTimestamp, candles5m[candles5m.length - 2].time);
  }

  assert.equal(getMarketSessionLabel(Date.UTC(2026, 0, 15, 11, 30)), 'LONDON_SESSION');
  assert.equal(getMarketSessionLabel(Date.UTC(2026, 6, 15, 11, 30)), 'NY_AM_KILLZONE');
});

test('3C. Strategy Conflict Separation: Historical vs Current Evidence, MIXED conflict resolution, strict 3/3 gates & WHY NO TRADE diagnostics', () => {
  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);

  // Bull trend that suddenly breaks down via Bearish CHoCH: historical swings belong in historicalEvidence, NOT active bullishEvidence
  const chochSeries = [
    ...Array.from({ length: 18 }, (_, i) => 3600 + (i % 4 < 3 ? 4 : -2.5)),
    3618, 3624, 3630, 3626, 3620, 3616, // swing low HL ~3616
    3622, 3632, 3642, 3637, 3631, // swing high HH ~3642
    3620, 3609, 3602, // sharp closed break below HL -> Bearish CHoCH
  ];
  const smcChoch = analyzeSmcStructure(closesToCandles(chochSeries, 'XAUUSD', '5m', baseTime), '5m');
  assert.equal(smcChoch.output.finalDirection, 'BEARISH');
  assert.equal(smcChoch.output.confirmedDirection, 'BEARISH');
  assert.equal(smcChoch.output.bullishEvidence.length, 0);
  assert.ok(smcChoch.output.historicalEvidence.length > 0);
  assert.ok(smcChoch.output.currentCandleEvidence.length > 0);

  // Aligned 7-TF bull trend where OB/FVG or RSI Divergence is unconfirmed -> MUST show WAITING + WHY NO TRADE (never BUY!)
  const makeBull = (tf: Timeframe) => makeSyntheticCandles('XAUUSD', tf, 90, 3600, baseTime, 'bull_trend');
  const alignedTf: Record<Timeframe, Candle[]> = {
    '1d': makeBull('1d'),
    '4h': makeBull('4h'),
    '1h': makeBull('1h'),
    '30m': makeBull('30m'),
    '15m': makeBull('15m'),
    '5m': makeBull('5m'),
    '1m': makeBull('1m'),
  };
  const waitSig = evaluateConfluence({
    symbol: 'XAUUSD',
    closedCandlesByTf: alignedTf,
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    accountBalanceUsd: 100_000,
    spread: 0.35,
  });
  assert.equal(waitSig.whyNoTrade.blocked, true);
  if (waitSig.strategies.some((s) => !s.confirmed)) {
    assert.ok(['WAITING', 'CONFLICT'].includes(waitSig.signalStatus));
    assert.equal(waitSig.action, 'WAITING');
    assert.equal(waitSig.entryPrice, null);
    assert.ok(waitSig.whyNoTrade.reasons.length > 0);
    assert.ok(waitSig.whyNoTrade.missingConfirmations.length > 0);
    assert.match(waitSig.whyNoTrade.historicalVsCurrentNote, /never trigger a BUY or SELL/i);
  }
});

test('3B. RSI(14) Divergence detects all 4 divergence types (Regular/Hidden Bullish & Bearish), detects invalidation, & blocks OB/OS-only signals', () => {
  const baseTime = Date.UTC(2026, 10, 1, 0, 0, 0);

  // 1. Regular Bullish Divergence (Price LL, RSI HL + closed bounce)
  const regBullCloses = [
    ...Array.from({ length: 18 }, (_, i) => 3700 - i * 1.0), // 3700 -> 3683
    3662, 3638, 3610, 3580, // sharp drop -> deep low p1 (3580) with low RSI
    3594, 3610, 3624, 3636, 3642, 3644, 3640, // strong relief bounce -> resets RSI upward
    3630, 3620, 3610, 3600, 3590, 3581, 3574, // gentler drift lower -> lower low p2 (3574 < 3580) with HIGHER RSI!
    3584, 3594, 3604, // confirms p2 + bullish bounce hold
  ];
  const regBullCandles = closesToCandles(regBullCloses, 'XAUUSD', '5m', baseTime);
  const regBullRes = analyzeRsiDivergence(regBullCandles, '5m');
  assert.equal(regBullRes.direction, 'BULLISH');
  assert.equal(regBullRes.metrics.divergenceType, 'REGULAR_BULLISH');
  assert.equal(regBullRes.metrics.divergenceClass, 'REGULAR');
  assert.equal(regBullRes.confirmed, true);
  assert.equal(regBullRes.metrics.invalidated, false);

  // Trailing incomplete breakdown candle must NOT repaint or invalidate historical confirmed divergence!
  const withUnclosedBreak = [
    ...regBullCandles,
    { ...regBullCandles[regBullCandles.length - 1], time: regBullCandles[regBullCandles.length - 1].time + 300_000, close: 3530, low: 3525, isClosed: false },
  ];
  const unclosedCheck = analyzeRsiDivergence(withUnclosedBreak, '5m');
  assert.equal(unclosedCheck.confirmed, true);
  assert.equal(unclosedCheck.metrics.divergenceType, 'REGULAR_BULLISH');

  // 2. Invalidated Divergence (closed candle closes below p2 low)
  const invCloses = [...regBullCloses, 3560, 3548];
  const invRes = analyzeRsiDivergence(closesToCandles(invCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.equal(invRes.metrics.invalidated, true);
  assert.equal(invRes.confirmed, false);
  assert.equal(invRes.direction, 'NEUTRAL');
  assert.ok(invRes.metrics.invalidationReason);

  // 3. Regular Bearish Divergence (mirror of Regular Bullish: Price HH, RSI LH)
  const regBearCloses = regBullCloses.map((p) => 7300 - p);
  const regBearRes = analyzeRsiDivergence(closesToCandles(regBearCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.equal(regBearRes.direction, 'BEARISH');
  assert.equal(regBearRes.metrics.divergenceType, 'REGULAR_BEARISH');
  assert.equal(regBearRes.metrics.divergenceClass, 'REGULAR');
  assert.equal(regBearRes.confirmed, true);

  // 4. Hidden Bullish Divergence (Price HL: 3616.5 -> 3620.5, RSI LL: 54.9 -> 45.9)
  const hidBullCloses = [
    3600, 3604, 3601, 3606, 3603, 3608, 3605, 3610, 3607, 3612, 3609, 3614, 3611, 3616, 3613, 3618,
    3624, 3630, 3636, 3632, 3628, 3624, 3620, 3618, 3628, 3640, 3654, 3668, 3680, 3668, 3654, 3640,
    3628, 3622, 3630, 3640, 3650,
  ];
  const hidBullRes = analyzeRsiDivergence(closesToCandles(hidBullCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.equal(hidBullRes.direction, 'BULLISH');
  assert.equal(hidBullRes.metrics.divergenceType, 'HIDDEN_BULLISH');
  assert.equal(hidBullRes.metrics.divergenceClass, 'HIDDEN');
  assert.equal(hidBullRes.confirmed, true);

  // 5. Hidden Bearish Divergence (mirror of Hidden Bullish: Price LH, RSI HH)
  const hidBearCloses = hidBullCloses.map((p) => 7300 - p);
  const hidBearRes = analyzeRsiDivergence(closesToCandles(hidBearCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.equal(hidBearRes.direction, 'BEARISH');
  assert.equal(hidBearRes.metrics.divergenceType, 'HIDDEN_BEARISH');
  assert.equal(hidBearRes.metrics.divergenceClass, 'HIDDEN');
  assert.equal(hidBearRes.confirmed, true);

  // 6. Overbought (>=70) and Oversold (<=30) alone MUST NEVER generate BUY/SELL or confirmed signal
  const obCloses = Array.from({ length: 35 }, (_, i) => 3600 + i * 4);
  const obRes = analyzeRsiDivergence(closesToCandles(obCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.ok(Number(obRes.metrics.rsi14) >= 70);
  assert.equal(obRes.direction, 'NEUTRAL');
  assert.equal(obRes.confirmed, false);

  const osCloses = Array.from({ length: 35 }, (_, i) => 3750 - i * 4);
  const osRes = analyzeRsiDivergence(closesToCandles(osCloses, 'XAUUSD', '5m', baseTime), '5m');
  assert.ok(Number(osRes.metrics.rsi14) <= 30);
  assert.equal(osRes.direction, 'NEUTRAL');
  assert.equal(osRes.confirmed, false);
});

test('4. 7-TF Multi-Timeframe Engine evaluates 1D–1M independently, detects MISSING/STALE data & explicit CONFLICT', () => {
  const baseTime = Date.UTC(2026, 9, 1, 0, 0, 0);
  const makeTf = (tf: Timeframe, mode: 'bull_trend' | 'bear_trend', start = 49000) =>
    makeSyntheticCandles('BTCUSD', tf, 90, start, baseTime, mode);

  const conflictByTf: Record<Timeframe, Candle[]> = {
    '1d': makeTf('1d', 'bear_trend', 62000),
    '4h': makeTf('4h', 'bear_trend', 56000),
    '1h': makeTf('1h', 'bear_trend', 52000),
    '30m': makeTf('30m', 'bull_trend', 48500),
    '15m': makeTf('15m', 'bull_trend', 48800),
    '5m': makeTf('5m', 'bull_trend', 49000),
    '1m': makeTf('1m', 'bull_trend', 49100),
  };

  const mtf = analyzeMultiTimeframe('BTCUSD', conflictByTf, '5m');
  for (const tf of ANALYSIS_TIMEFRAMES_DESC) {
    const cell = mtf.tfMatrix[tf];
    assert.ok(cell, `Missing matrix row for ${tf}`);
    assert.equal(Object.keys(cell.strategiesSummary).length, 3);
    assert.ok(cell.strategiesSummary.rsi_divergence);
    assert.ok(typeof cell.bosChoch === 'string');
    assert.ok(typeof cell.orderBlockStatus === 'string');
    assert.ok(typeof cell.fvgStatus === 'string');
    assert.ok(typeof cell.rsiDivergenceStatus === 'string');
    assert.equal(typeof cell.rsiValue, 'number');
    assert.ok(typeof cell.candleConfirmationLabel === 'string');
    assert.ok(['GOOD', 'LIMITED', 'STALE', 'MISSING'].includes(cell.dataQuality));
  }
  assert.equal(mtf.hasTimeframeConflict, true);

  const conflictSig = evaluateConfluence({
    symbol: 'BTCUSD',
    closedCandlesByTf: conflictByTf,
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('BTCUSD', true),
    accountBalanceUsd: 100_000,
    spread: 4.5,
  });
  assert.equal(conflictSig.timeframe, '5m');
  assert.equal(conflictSig.strategies.length, 3);
  assert.equal(conflictSig.action, 'WAITING');
  assert.equal(conflictSig.signalStatus, 'CONFLICT');
  assert.ok(conflictSig.conflictDetails && conflictSig.conflictDetails.length > 0);
  assert.equal(conflictSig.entryPrice, null);

  // Missing 5M data & stale timestamps blocked cleanly
  const missing5m = { ...conflictByTf, '5m': [] };
  const missingSig = evaluateConfluence({
    symbol: 'BTCUSD',
    closedCandlesByTf: missing5m,
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('BTCUSD', true),
    accountBalanceUsd: 100_000,
    spread: 4.5,
  });
  assert.equal(missingSig.timeframeMatrix?.['5m'].dataQuality, 'MISSING');
  assert.equal(missingSig.action, 'WAITING');
  assert.equal(missingSig.entryPrice, null);

  const staleMtf = analyzeMultiTimeframe(
    'BTCUSD',
    conflictByTf,
    '5m',
    undefined,
    conflictByTf['5m'][conflictByTf['5m'].length - 1].time + 10 * 3_600_000
  );
  assert.equal(staleMtf.tfMatrix['5m'].dataQuality, 'STALE');

  const disconnectedSig = evaluateConfluence({
    symbol: 'BTCUSD',
    closedCandlesByTf: conflictByTf,
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('BTCUSD', false),
    accountBalanceUsd: 100_000,
    spread: 4.5,
  });
  assert.equal(disconnectedSig.action, 'WAITING');
  assert.equal(disconnectedSig.statusLabel, 'DATA DISCONNECTED');
  assert.equal(disconnectedSig.entryPrice, null);
  assert.match(disconnectedSig.scoreDisclaimer, /does NOT represent win probability/i);
});

test('5. Configurable 150/200/300/500p research preset, distinct XAUUSD/BTCUSD pip/point specs & custom overrides', () => {
  assert.equal(FIXED_TRADE_PIPS.SL, 150);
  assert.equal(FIXED_TRADE_PIPS.TP1, 200);
  assert.equal(FIXED_TRADE_PIPS.TP2, 300);
  assert.equal(FIXED_TRADE_PIPS.TP3, 500);

  const xauSpec = getInstrumentPipSpec('XAUUSD');
  const btcDefault = getInstrumentPipSpec('BTCUSD');
  const btcCustom = getInstrumentPipSpec('BTCUSD', 'Coinbase', 2.0);
  assert.equal(xauSpec.pipSize, 0.1);
  assert.equal(xauSpec.pointSize, 0.01);
  assert.equal(btcDefault.pipSize, 10.0);
  assert.equal(btcDefault.pointSize, 1.0);
  assert.equal(btcCustom.pipSize, 2.0);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-preset-'));
  const dbPath = path.join(tmpDir, 'preset.db');
  const db = new TerminalDatabase(dbPath, 100_000);
  const notifications = new NotificationService(db);
  const engine = new PaperTradeEngine(db, notifications, {
    onTradeUpdated: () => {},
    onTradeClosed: () => {},
  });

  const barT = 1_796_200_000_000;
  const xauDefaultSig = makeConfirmedBuySignal('XAUUSD', barT, 3650, 0.1);
  assert.equal(xauDefaultSig.rrTp1, 1.33);
  assert.equal(xauDefaultSig.rrTp2, 2);
  assert.equal(xauDefaultSig.rrTp3, 3.33);

  const t1 = engine.tryOpenTradeFromSignal('XAUUSD', xauDefaultSig, 3650);
  assert.ok(t1);
  assert.equal(t1.slPips, 150);
  assert.equal(t1.tp1Pips, 200);
  assert.equal(t1.tp2Pips, 300);
  assert.equal(t1.tp3Pips, 500);
  assert.equal(t1.stopLoss, 3635);
  assert.equal(t1.tp1, 3670);
  assert.equal(t1.tp2, 3680);
  assert.equal(t1.tp3, 3700);

  const updated = engine.updateRiskConfig({
    slPips: 100,
    tp1Pips: 150,
    tp2Pips: 250,
    tp3Pips: 400,
  });
  assert.equal(updated.slPips, 100);
  assert.equal(updated.tp1Pips, 150);
  assert.equal(updated.tp2Pips, 250);
  assert.equal(updated.tp3Pips, 400);

  const btcCustomSig = makeConfirmedBuySignal('BTCUSD', barT, 60000, 10.0, 100, 150, 250, 400);
  const t2 = engine.tryOpenTradeFromSignal('BTCUSD', btcCustomSig, 60000);
  assert.ok(t2);
  assert.equal(t2.stopLoss, 59000);
  assert.equal(t2.tp1, 61500);
  assert.equal(t2.tp2, 62500);
  assert.equal(t2.tp3, 64000);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('6. Single-Active-Trade Lock, TP1/TP2 update-only, TP3/SL closure, conservative gaps, restart persistence & deduped notifications', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-lock-'));
  const dbPath = path.join(tmpDir, 'lock.db');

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

  const xauSig2 = makeConfirmedBuySignal('XAUUSD', barT1 + 300_000, 3652, 0.1);
  assert.equal(engine.tryOpenTradeFromSignal('XAUUSD', xauSig2, 3652), null);

  const btcSig = makeConfirmedBuySignal('BTCUSD', barT1, 58000, 1.0);
  const openedBtc = engine.tryOpenTradeFromSignal('BTCUSD', btcSig, 58000);
  assert.ok(openedBtc !== null);

  const afterTp1 = engine.processMarketUpdate('XAUUSD', {
    open: 3655,
    high: 3672,
    low: 3651,
    close: 3670,
    timestamp: barT1 + 300_000,
  });
  assert.ok(afterTp1);
  assert.equal(afterTp1.state, 'TP1_HIT');
  assert.equal(afterTp1.closedAt, null);
  assert.ok(afterTp1.remainingUnits > 0 && afterTp1.remainingUnits < afterTp1.positionUnits);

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

  const afterTp2 = engine.processMarketUpdate('XAUUSD', {
    open: 3671,
    high: 3682,
    low: 3669,
    close: 3680,
    timestamp: barT1 + 600_000,
  });
  assert.ok(afterTp2);
  assert.equal(afterTp2.state, 'TP2_HIT');
  assert.equal(afterTp2.closedAt, null);

  const afterTp3 = engine.processMarketUpdate('XAUUSD', {
    open: 3682,
    high: 3702,
    low: 3680,
    close: 3700,
    timestamp: barT1 + 900_000,
  });
  assert.ok(afterTp3);
  assert.equal(afterTp3.state, 'CLOSED');
  assert.equal(afterTp3.exitReason, 'TP3_HIT');
  assert.equal(afterTp3.remainingUnits, 0);
  assert.equal(engine.getActiveTrade('XAUUSD'), null);

  const xauSig3 = makeConfirmedBuySignal('XAUUSD', barT1 + 1_200_000, 3715, 0.1);
  assert.ok(engine.tryOpenTradeFromSignal('XAUUSD', xauSig3, 3715) !== null);

  const btcClosed = engine.processMarketUpdate('BTCUSD', {
    open: 57980,
    high: 58600,
    low: 57800,
    close: 58550,
    timestamp: barT1 + 600_000,
  });
  assert.ok(btcClosed);
  assert.equal(btcClosed.state, 'CLOSED');
  assert.equal(btcClosed.exitReason, 'SL_HIT');

  const gapClosed = engine.processMarketUpdate('XAUUSD', {
    open: 3692,
    high: 3695,
    low: 3690,
    close: 3693,
    timestamp: barT1 + 1_500_000,
  });
  assert.ok(gapClosed);
  assert.equal(gapClosed.exitReason, 'SL_HIT');
  assert.equal(gapClosed.exitPrice, 3692);

  const before = delivered.length;
  assert.equal(notifications.notifyTradeEvent(openedXau, 'ENTRY_CONFIRMED', 3650), false);
  assert.equal(delivered.length, before);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('7. Risk protection: anti-martingale sizing & daily loss lockout', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-risk-'));
  const dbPath = path.join(tmpDir, 'risk.db');
  const db = new TerminalDatabase(dbPath, 100_000);
  const notifications = new NotificationService(db);
  const engine = new PaperTradeEngine(db, notifications, {
    onTradeUpdated: () => {},
    onTradeClosed: () => {},
  });

  engine.updateRiskConfig({
    tp1ClosePct: 50,
    tp2ClosePct: 25,
    maxRiskPerTradeUsd: 100,
    maxDailyLossUsd: 90,
    maxDrawdownPct: 5,
  });

  const barT = Date.now() - 3_600_000;
  const sig1 = makeConfirmedBuySignal('XAUUSD', barT, 3650, 0.1);
  sig1.riskAmountUsd = 1000;
  const t1 = engine.tryOpenTradeFromSignal('XAUUSD', sig1, 3650);
  assert.ok(t1);
  assert.ok(t1.riskAmountUsd <= 100.01);

  engine.processMarketUpdate('XAUUSD', {
    open: 3630,
    high: 3632,
    low: 3628,
    close: 3629,
    timestamp: barT + 60_000,
  });

  const prot = engine.getRiskProtectionState();
  assert.equal(prot.dailyLossLocked, true);
  const sig2 = makeConfirmedBuySignal('BTCUSD', barT + 120_000, 58000, 10.0);
  assert.equal(engine.tryOpenTradeFromSignal('BTCUSD', sig2, 58000), null);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('8. Walk-forward 5M backtest is causal (zero look-ahead), uses 150/200/300/500p default & evaluates strictly 3 strategies', () => {
  const baseTime = Date.UTC(2026, 9, 1, 0, 0, 0);
  const seriesA = makeSyntheticCandles('XAUUSD', '5m', 140, 3550, baseTime, 'bull_pullback');
  const cutoffBarTime = seriesA[93].time;
  const seriesB = seriesA.map((c, idx) =>
    idx >= 95
      ? { ...c, open: c.open + 400, high: c.high + 450, low: c.low + 350, close: c.close + 420 }
      : c
  );

  const prefixA = seriesA.slice(0, 94);
  const prefixB = seriesB.slice(0, 94);
  const mapTf = (arr: Candle[]): Record<Timeframe, Candle[]> => ({
    '1m': arr,
    '5m': arr,
    '15m': arr,
    '30m': arr,
    '1h': arr,
    '4h': arr,
    '1d': arr,
  });

  const sigA = evaluateConfluence({
    symbol: 'XAUUSD',
    closedCandlesByTf: mapTf(prefixA),
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    accountBalanceUsd: 100_000,
    spread: 0.35,
  });
  const sigB = evaluateConfluence({
    symbol: 'XAUUSD',
    closedCandlesByTf: mapTf(prefixB),
    primaryTimeframe: '5m',
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    accountBalanceUsd: 100_000,
    spread: 0.35,
  });
  assert.equal(sigA.action, sigB.action);
  assert.equal(sigA.confluenceScore, sigB.confluenceScore);
  assert.equal(sigA.strategies.length, 3);

  const fullA = runWalkForwardBacktest('XAUUSD', '5m', seriesA, { initialBalance: 100_000, pipSize: 0.1 });
  const fullB = runWalkForwardBacktest('XAUUSD', '5m', seriesB, { initialBalance: 100_000, pipSize: 0.1 });
  assert.equal(fullA.lookaheadFree, true);
  assert.equal(fullA.closedCandleOnly, true);
  assert.equal(fullA.slPips, 150);
  assert.equal(fullA.tp1Pips, 200);
  assert.equal(fullA.tp2Pips, 300);
  assert.equal(fullA.tp3Pips, 500);
  assert.equal(fullA.strategyBreakdown.length, 3);
  assert.deepEqual(
    fullA.strategyBreakdown.map((s) => s.strategyId),
    ['smc_structure', 'ob_fvg', 'rsi_divergence']
  );

  const closedBeforeCutoffA = fullA.sampleTrades.filter((t) => t.exitTime <= cutoffBarTime);
  const closedBeforeCutoffB = fullB.sampleTrades.filter((t) => t.exitTime <= cutoffBarTime);
  assert.equal(closedBeforeCutoffA.length, closedBeforeCutoffB.length);
  for (let i = 0; i < closedBeforeCutoffA.length; i++) {
    assert.equal(closedBeforeCutoffA[i].entryTime, closedBeforeCutoffB[i].entryTime);
    assert.equal(closedBeforeCutoffA[i].entryPrice, closedBeforeCutoffB[i].entryPrice);
    assert.equal(closedBeforeCutoffA[i].stopLoss, closedBeforeCutoffB[i].stopLoss);
  }
});

test('Security: backend credential flags never leak secret values', () => {
  const flags = getSafeCredentialFlags();
  assert.equal(typeof flags.twelveDataConfigured, 'boolean');
  assert.equal(typeof flags.finnhubConfigured, 'boolean');
  assert.equal(typeof flags.oandaConfigured, 'boolean');
});

test('9. Dynamic Strategy Selection System: 7 combos, dynamic scoring, disabled gate exclusion, DB persistence, XAU/BTC isolation & isolated backtest history', () => {
  const invalidAllOff = validateEnabledStrategiesInput({
    smc_structure: false,
    ob_fvg: false,
    rsi_divergence: false,
  });
  assert.equal(invalidAllOff.ok, false);

  const baseTime = Date.UTC(2026, 10, 1, 8, 0, 0);
  const series = makeSyntheticCandles('XAUUSD', '5m', 140, 3600, baseTime, 'bull_pullback');
  const closedByTf: Record<Timeframe, Candle[]> = {
    '1m': series,
    '5m': series,
    '15m': series,
    '30m': series,
    '1h': series,
    '4h': series,
    '1d': series,
  };

  const combos: Array<{
    cfg: EnabledStrategiesConfig;
    expectedAvailable: number;
    expectedCount: number;
  }> = [
    { cfg: { smc_structure: true, ob_fvg: false, rsi_divergence: false }, expectedAvailable: 36, expectedCount: 1 },
    { cfg: { smc_structure: false, ob_fvg: true, rsi_divergence: false }, expectedAvailable: 34, expectedCount: 1 },
    { cfg: { smc_structure: false, ob_fvg: false, rsi_divergence: true }, expectedAvailable: 30, expectedCount: 1 },
    { cfg: { smc_structure: true, ob_fvg: true, rsi_divergence: false }, expectedAvailable: 70, expectedCount: 2 },
    { cfg: { smc_structure: true, ob_fvg: false, rsi_divergence: true }, expectedAvailable: 66, expectedCount: 2 },
    { cfg: { smc_structure: false, ob_fvg: true, rsi_divergence: true }, expectedAvailable: 64, expectedCount: 2 },
    { cfg: { smc_structure: true, ob_fvg: true, rsi_divergence: true }, expectedAvailable: 100, expectedCount: 3 },
  ];

  for (const combo of combos) {
    const sig = evaluateConfluence({
      symbol: 'XAUUSD',
      closedCandlesByTf: closedByTf,
      primaryTimeframe: '5m',
      providerStatus: makeLiveProviderStatus('XAUUSD', true),
      accountBalanceUsd: 100_000,
      spread: 0.35,
      enabledStrategies: combo.cfg,
    });

    assert.equal(sig.availableScore, combo.expectedAvailable);
    assert.equal(sig.activeStrategyCount, combo.expectedCount);
    assert.equal(sig.strategies.length, 3);
    assert.ok(sig.earnedScore >= 0 && sig.earnedScore <= combo.expectedAvailable);
    assert.equal(
      sig.confirmationPct,
      Math.round((sig.earnedScore / combo.expectedAvailable) * 100)
    );

    const disabledStrategies = sig.strategies.filter((s) => !combo.cfg[s.id]);
    for (const dis of disabledStrategies) {
      assert.equal(dis.enabled, false);
      assert.equal(dis.scoreContribution, 0);
      assert.equal(dis.finalDirection, 'NEUTRAL');
      assert.equal(dis.confirmed, false);
      assert.equal(sig.whyNoTrade.missingConfirmations.includes(dis.name), false);
    }

    if (!combo.cfg.smc_structure) {
      assert.equal(sig.gates.some((g) => g.name.includes('SMC Market Structure')), false);
    }
    if (!combo.cfg.ob_fvg) {
      assert.equal(sig.gates.some((g) => g.name.includes('Order Blocks & FVG')), false);
    }
    if (!combo.cfg.rsi_divergence) {
      assert.equal(sig.gates.some((g) => g.name.includes('RSI(14) Divergence')), false);
    }
  }

  // Opposing enabled strategy triggers CONFLICT, whereas disabling that opposing strategy removes artificial conflict
  const mockStrat = (
    id: 'smc_structure' | 'ob_fvg' | 'rsi_divergence',
    dir: 'BULLISH' | 'BEARISH' | 'NEUTRAL',
    confirmed: boolean,
    enabled = true
  ): StrategyOutput => ({
    id,
    name: STRATEGY_DISPLAY_NAMES[id],
    enabled,
    direction: dir,
    finalDirection: dir,
    confirmed,
    confirmedDirection: confirmed && (dir === 'BULLISH' || dir === 'BEARISH') ? dir : 'NONE',
    weight: id === 'smc_structure' ? 36 : id === 'ob_fvg' ? 34 : 30,
    scoreContribution: enabled && confirmed ? (id === 'smc_structure' ? 36 : id === 'ob_fvg' ? 34 : 30) : 0,
    evidence: [enabled ? `${id} ${dir}` : `${id} disabled`],
    bullishEvidence: enabled && dir === 'BULLISH' ? [`${id} bullish`] : [],
    bearishEvidence: enabled && dir === 'BEARISH' ? [`${id} bearish`] : [],
    historicalEvidence: [],
    currentCandleEvidence: [],
    unconfirmedConditions: enabled && !confirmed ? ['Awaiting confirmation'] : [],
    dataQuality: 'GOOD',
    explanation: `${id} test state`,
    timeframe: '5m',
    signalTimestamp: baseTime,
    metrics: {
      closedCandleConfirmed: confirmed,
      bosChochLabel: dir === 'BULLISH' ? 'BOS UP' : 'BOS DOWN',
      swingSequence: 'HH/HL',
      obStatus: 'Fresh OB',
      fvgStatus: 'Fresh FVG',
      divergenceStatus: 'Confirmed Divergence',
      rsi14: 44,
      rsiSwings: 'HL',
      invalidated: false,
    },
  });
  const rawMtf = analyzeMultiTimeframe(
    'XAUUSD',
    closedByTf,
    '5m',
    undefined,
    DEFAULT_ENABLED_STRATEGIES
  );
  const mtfAlignedBull: MtfSummary = {
    ...rawMtf,
    htfBias: 'BULLISH',
    mtfSetup: 'BULLISH',
    ltfTrigger: 'BULLISH',
    supplementary1m: 'BULLISH',
    hasTimeframeConflict: false,
    conflictDetails: null,
    criticalDataQualityError: null,
    latestClosedBarTime: baseTime + 300_000,
    latestBarIsClosed: true,
    tfMatrix: {
      ...rawMtf.tfMatrix,
      '5m': {
        ...rawMtf.tfMatrix['5m'],
        direction: 'BULLISH',
        candleConfirmed: true,
        dataQuality: 'GOOD',
      },
    },
  };
  const smcBull = mockStrat('smc_structure', 'BULLISH', true, true);
  const obBull = mockStrat('ob_fvg', 'BULLISH', true, true);
  const rsiBear = mockStrat('rsi_divergence', 'BEARISH', true, true);
  const planBull = {
    direction: 'BUY' as const,
    entry: 3650,
    entryZoneLow: 3648,
    entryZoneHigh: 3652,
    stopLoss: 3635,
    tp1: 3670,
    tp2: 3680,
    tp3: 3700,
    pipSize: 0.1,
    slPips: 150,
    tp1Pips: 200,
    tp2Pips: 300,
    tp3Pips: 500,
    slPriceDistance: 15,
    tp1PriceDistance: 20,
    tp2PriceDistance: 30,
    tp3PriceDistance: 50,
    riskRewardTp1: 1.33,
    riskRewardTp2: 2.0,
    riskRewardTp3: 3.33,
    positionUnits: 6,
    riskAmountUsd: 90,
    riskPct: 0.09,
  };
  const conflictAllThree = validateSignalGates({
    symbol: 'XAUUSD',
    primaryTimeframe: '5m',
    enabledStrategies: DEFAULT_ENABLED_STRATEGIES,
    activeStrategyCount: 3,
    availableScore: 100,
    earnedScore: 56,
    confirmationPct: 56,
    enabledStrategyNames: [
      STRATEGY_DISPLAY_NAMES.smc_structure,
      STRATEGY_DISPLAY_NAMES.ob_fvg,
      STRATEGY_DISPLAY_NAMES.rsi_divergence,
    ],
    candidateDirection: 'BULLISH',
    confluenceScore: 56,
    alignedConfirmedCount: 2,
    strategyConflict: true,
    strategies: [smcBull, obBull, rsiBear],
    smcRegime: 'BULLISH_TREND',
    smcStrategy: smcBull,
    obStrategy: obBull,
    rsiStrategy: rsiBear,
    mtf: mtfAlignedBull,
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    researchPreset: { slPips: 150, tp1Pips: 200, tp2Pips: 300, tp3Pips: 500 },
    entryPlan: planBull,
    activeSession: 'NY_AM_KILLZONE',
    latestClosedBarTime: baseTime + 300_000,
    lastEmittedSignalBarTime: null,
    priceSource: 'Swissquote XAU/USD',
  });
  assert.equal(conflictAllThree.signalStatus, 'CONFLICT');
  assert.equal(conflictAllThree.action, 'WAITING');

  const rsiDisabled = mockStrat('rsi_divergence', 'NEUTRAL', false, false);
  const resolvedTwoOfThree = validateSignalGates({
    symbol: 'XAUUSD',
    primaryTimeframe: '5m',
    enabledStrategies: { smc_structure: true, ob_fvg: true, rsi_divergence: false },
    activeStrategyCount: 2,
    availableScore: 70,
    earnedScore: 70,
    confirmationPct: 100,
    enabledStrategyNames: [STRATEGY_DISPLAY_NAMES.smc_structure, STRATEGY_DISPLAY_NAMES.ob_fvg],
    candidateDirection: 'BULLISH',
    confluenceScore: 100,
    alignedConfirmedCount: 2,
    strategyConflict: false,
    strategies: [smcBull, obBull, rsiDisabled],
    smcRegime: 'BULLISH_TREND',
    smcStrategy: smcBull,
    obStrategy: obBull,
    rsiStrategy: rsiDisabled,
    mtf: mtfAlignedBull,
    providerStatus: makeLiveProviderStatus('XAUUSD', true),
    researchPreset: { slPips: 150, tp1Pips: 200, tp2Pips: 300, tp3Pips: 500 },
    entryPlan: planBull,
    activeSession: 'NY_AM_KILLZONE',
    latestClosedBarTime: baseTime + 300_000,
    lastEmittedSignalBarTime: null,
    priceSource: 'Swissquote XAU/USD',
  });
  assert.equal(resolvedTwoOfThree.signalStatus, 'BUY');
  assert.equal(resolvedTwoOfThree.action, 'BUY');
  assert.equal(resolvedTwoOfThree.availableScore, 70);
  assert.equal(resolvedTwoOfThree.earnedScore, 70);
  assert.equal(resolvedTwoOfThree.confirmationPct, 100);
  assert.match(resolvedTwoOfThree.scoreDisclaimer, /narrower confirmation/i);
  assert.equal(resolvedTwoOfThree.gates.some((g) => g.name.includes('RSI(14) Divergence')), false);

  // Persistence across DB close/reopen + strict XAUUSD / BTCUSD separation + isolated backtest history
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-dyn-strat-'));
  const dbPath = path.join(tmpDir, 'dyn.db');
  let db = new TerminalDatabase(dbPath, 100_000);

  assert.throws(() =>
    db.saveStrategyConfig('XAUUSD', { smc_structure: false, ob_fvg: false, rsi_divergence: false })
  );

  const xauCfg: EnabledStrategiesConfig = {
    smc_structure: true,
    ob_fvg: false,
    rsi_divergence: false,
  };
  const btcCfg: EnabledStrategiesConfig = {
    smc_structure: false,
    ob_fvg: true,
    rsi_divergence: true,
  };
  db.saveStrategyConfig('XAUUSD', xauCfg);
  db.saveStrategyConfig('BTCUSD', btcCfg);

  const btSmc = runWalkForwardBacktest('XAUUSD', '5m', series, {
    initialBalance: 100_000,
    pipSize: 0.1,
    enabledStrategies: xauCfg,
  });
  const btPair = runWalkForwardBacktest('XAUUSD', '5m', series, {
    initialBalance: 100_000,
    pipSize: 0.1,
    enabledStrategies: { smc_structure: true, ob_fvg: true, rsi_divergence: false },
  });
  const btAll = runWalkForwardBacktest('XAUUSD', '5m', series, {
    initialBalance: 100_000,
    pipSize: 0.1,
    enabledStrategies: DEFAULT_ENABLED_STRATEGIES,
  });

  assert.equal(btSmc.strategyConfigKey, 'smc_structure');
  assert.deepEqual(
    btSmc.strategyBreakdown.map((s) => s.strategyId),
    ['smc_structure']
  );
  assert.equal(btPair.strategyConfigKey, 'smc_structure+ob_fvg');
  assert.deepEqual(
    btPair.strategyBreakdown.map((s) => s.strategyId),
    ['smc_structure', 'ob_fvg']
  );
  assert.equal(btAll.strategyConfigKey, 'smc_structure+ob_fvg+rsi_divergence');
  assert.deepEqual(
    btAll.strategyBreakdown.map((s) => s.strategyId),
    ['smc_structure', 'ob_fvg', 'rsi_divergence']
  );

  db.saveBacktest(btSmc);
  db.saveBacktest(btPair);
  db.saveBacktest(btAll);

  db.close();
  db = new TerminalDatabase(dbPath, 100_000);

  assert.deepEqual(db.getStrategyConfig('XAUUSD'), xauCfg);
  assert.deepEqual(db.getStrategyConfig('BTCUSD'), btcCfg);

  const latestSmcOnly = db.getLatestBacktest('XAUUSD', getStrategyComboKey(xauCfg));
  const latestPair = db.getLatestBacktest('XAUUSD', 'smc_structure+ob_fvg');
  const latestAll = db.getLatestBacktest('XAUUSD', getStrategyComboKey(DEFAULT_ENABLED_STRATEGIES));
  assert.ok(latestSmcOnly && latestSmcOnly.strategyConfigKey === 'smc_structure');
  assert.ok(latestPair && latestPair.strategyConfigKey === 'smc_structure+ob_fvg');
  assert.ok(
    latestAll && latestAll.strategyConfigKey === 'smc_structure+ob_fvg+rsi_divergence'
  );

  const history = db.getBacktestHistory('XAUUSD', 10);
  assert.equal(history.length, 3);
  assert.equal(
    new Set(history.map((h) => h.strategyConfigKey)).size,
    3
  );

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
