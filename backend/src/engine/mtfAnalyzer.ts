import {
  DEFAULT_ENABLED_STRATEGIES,
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  getStrategyComboKey,
  type AssetSymbol,
  type Candle,
  type DataQualityStatus,
  type Direction,
  type EnabledStrategiesConfig,
  type StrategyId,
  type Timeframe,
  type TimeframeLayerRole,
  type TimeframeMatrixCell,
} from '../../../shared/types.js';
import { isXauMarketBreakGap } from '../market-data/candleEngine.js';
import { computeAtrSeries, computeEmaSeries } from '../strategies/indicators.js';
import { analyzeObAndFvg } from '../strategies/obFvg.js';
import { analyzeRsiDivergence } from '../strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';

export interface MtfSummary {
  htfBias: Direction; // 1D, 4H, 1H context
  mtfSetup: Direction; // 30M, 15M intermediate confirmation
  ltfTrigger: Direction; // 5M entry confirmation
  supplementary1m: Direction; // 1M supplementary only
  tfBreakdown: Record<Timeframe, Direction>;
  tfMatrix: Record<Timeframe, TimeframeMatrixCell>;
  alignedTimeframes: Timeframe[];
  hasTimeframeConflict: boolean;
  conflictDetails: string | null;
  criticalDataQualityError: string | null;
  latestClosedBarTime: number;
  latestBarIsClosed: boolean;
}

const TF_ROLES: Record<Timeframe, TimeframeLayerRole> = {
  '1d': 'HTF_CONTEXT',
  '4h': 'HTF_CONTEXT',
  '1h': 'HTF_CONTEXT',
  '30m': 'MTF_CONFIRM',
  '15m': 'MTF_CONFIRM',
  '5m': 'ENTRY_EVAL',
  '1m': 'SUPPLEMENTARY',
};

const TF_LAYER_WEIGHTS: Record<Timeframe, number> = {
  '1d': 2.0,
  '4h': 2.3,
  '1h': 1.9,
  '30m': 1.5,
  '15m': 1.7,
  '5m': 1.4,
  '1m': 0.6,
};

function sanitizeClosedCandles(symbol: AssetSymbol, tf: Timeframe, raw: Candle[]): Candle[] {
  const closedOnly = raw.filter((c) => c.isClosed);
  if (symbol === 'XAUUSD' && tf === '1d') {
    return closedOnly.filter((c) => {
      if (c.high === c.low && c.open === c.close) {
        const dow = new Date(c.time).getUTCDay();
        return dow !== 0 && dow !== 6;
      }
      return true;
    });
  }
  return closedOnly;
}

function countMissingGaps(symbol: AssetSymbol, tf: Timeframe, candles: Candle[]): number {
  if (candles.length < 2) return 0;
  const step = TIMEFRAME_MS[tf];
  let gaps = 0;
  const start = Math.max(1, candles.length - 80);
  for (let i = start; i < candles.length; i++) {
    const diff = candles[i].time - candles[i - 1].time;
    if (diff > step * 1.5) {
      if (symbol === 'XAUUSD' && isXauMarketBreakGap(candles[i - 1].time, candles[i].time)) {
        continue;
      }
      gaps += Math.max(1, Math.round(diff / step) - 1);
    }
  }
  return gaps;
}

function computeEmaTrendDirection(candles: Candle[]): Direction {
  if (candles.length < 22) return 'NEUTRAL';
  const ema20 = computeEmaSeries(candles, 20);
  const ema50 = computeEmaSeries(candles, Math.min(50, candles.length));
  const atr = computeAtrSeries(candles, 14);
  const idx = candles.length - 1;
  const close = candles[idx].close;
  const e20 = ema20[idx];
  const e20Prev = ema20[Math.max(0, idx - 3)];
  const e50 = ema50[idx];
  const curAtr = Math.max(atr[idx] || 1, 1e-6);
  const slope = (e20 - e20Prev) / curAtr;

  if (e20 > e50 && close > e50 && slope > -0.15) return 'BULLISH';
  if (e20 < e50 && close < e50 && slope < 0.15) return 'BEARISH';
  if (close > e20 && slope >= 0.2) return 'BULLISH';
  if (close < e20 && slope <= -0.2) return 'BEARISH';
  return 'NEUTRAL';
}

function evaluateDataQuality(
  symbol: AssetSymbol,
  tf: Timeframe,
  candles: Candle[],
  missingGaps: number,
  referenceNowMs: number | null
): DataQualityStatus {
  if (candles.length === 0) return 'MISSING';
  if (candles.length < 25) return 'LIMITED';

  if (referenceNowMs !== null) {
    const last = candles[candles.length - 1];
    const barCloseMs = last.time + TIMEFRAME_MS[tf];
    const maxAllowedAge = Math.max(TIMEFRAME_MS[tf] * 5, 15 * 60_000);
    if (
      referenceNowMs - barCloseMs > maxAllowedAge &&
      !(symbol === 'XAUUSD' && isXauMarketBreakGap(barCloseMs, referenceNowMs))
    ) {
      return 'STALE';
    }
  }

  if (missingGaps >= 5) return 'LIMITED';
  return 'GOOD';
}

function analyzeTimeframeCell(
  symbol: AssetSymbol,
  rawCandles: Candle[],
  tf: Timeframe,
  referenceNowMs: number | null,
  enabledStrategies: EnabledStrategiesConfig
): TimeframeMatrixCell {
  const hasTrailingIncomplete =
    rawCandles.length > 0 && !rawCandles[rawCandles.length - 1].isClosed;
  const candles = sanitizeClosedCandles(symbol, tf, rawCandles);
  const missingGaps = countMissingGaps(symbol, tf, candles);
  const dataQuality = evaluateDataQuality(symbol, tf, candles, missingGaps, referenceNowMs);
  const lastClosed = candles.length > 0 ? candles[candles.length - 1] : null;

  if (candles.length < 25) {
    return {
      timeframe: tf,
      role: TF_ROLES[tf],
      direction: 'NEUTRAL',
      marketDirection: 'NEUTRAL',
      bosChoch: enabledStrategies.smc_structure ? 'NONE' : 'DISABLED',
      orderBlockStatus: enabledStrategies.ob_fvg ? 'NONE' : 'DISABLED',
      fvgStatus: enabledStrategies.ob_fvg ? 'NONE' : 'DISABLED',
      rsiDivergenceStatus: enabledStrategies.rsi_divergence ? 'NONE' : 'DISABLED',
      rsiValue: null,
      candleConfirmation: false,
      candleConfirmationLabel:
        candles.length === 0 ? 'NO DATA' : hasTrailingIncomplete ? 'INCOMPLETE' : 'INSUFFICIENT',
      dataQuality,
      bullishCount: 0,
      bearishCount: 0,
      confirmedCount: 0,
      score: 0,
      regime: 'CONSOLIDATION',
      barCount: candles.length,
      lastClosedBarTime: lastClosed ? lastClosed.time : null,
      missingGaps,
      strategiesSummary: {
        ...(enabledStrategies.smc_structure
          ? { smc_structure: { direction: 'NEUTRAL' as Direction, confirmed: false } }
          : {}),
        ...(enabledStrategies.ob_fvg
          ? { ob_fvg: { direction: 'NEUTRAL' as Direction, confirmed: false } }
          : {}),
        ...(enabledStrategies.rsi_divergence
          ? { rsi_divergence: { direction: 'NEUTRAL' as Direction, confirmed: false } }
          : {}),
      },
    };
  }

  // Evaluate ONLY the enabled institutional strategy modules
  const smc = enabledStrategies.smc_structure ? analyzeSmcStructure(candles, tf) : null;
  const ob = enabledStrategies.ob_fvg ? analyzeObAndFvg(candles, tf) : null;
  const rsiDiv = enabledStrategies.rsi_divergence ? analyzeRsiDivergence(candles, tf) : null;
  const emaContext = computeEmaTrendDirection(candles);

  const pillars: Array<{ id: StrategyId; direction: Direction; confirmed: boolean; weight: number }> = [];
  if (smc) {
    pillars.push({
      id: 'smc_structure',
      direction: smc.output.direction,
      confirmed: smc.output.confirmed,
      weight: 3.6,
    });
  }
  if (ob) {
    pillars.push({
      id: 'ob_fvg',
      direction: ob.direction,
      confirmed: ob.confirmed,
      weight: 3.0,
    });
  }
  if (rsiDiv) {
    pillars.push({
      id: 'rsi_divergence',
      direction: rsiDiv.direction,
      confirmed: rsiDiv.confirmed,
      weight: 2.8,
    });
  }

  let bullScore = emaContext === 'BULLISH' ? 1.8 : 0;
  let bearScore = emaContext === 'BEARISH' ? 1.8 : 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let confirmedCount = 0;
  const maxWeight = 1.8 + pillars.reduce((s, p) => s + p.weight, 0);

  const strategiesSummary: TimeframeMatrixCell['strategiesSummary'] = {};
  for (const p of pillars) {
    strategiesSummary[p.id] = { direction: p.direction, confirmed: p.confirmed };
    const mult = p.confirmed ? 1.0 : 0.45;
    if (p.direction === 'BULLISH') {
      bullishCount += 1;
      bullScore += p.weight * mult;
      if (p.confirmed) confirmedCount += 1;
    } else if (p.direction === 'BEARISH') {
      bearishCount += 1;
      bearScore += p.weight * mult;
      if (p.confirmed) confirmedCount += 1;
    }
  }

  const anyMixed =
    (smc?.output.direction === 'MIXED') ||
    (ob?.direction === 'MIXED') ||
    (rsiDiv?.direction === 'MIXED');

  let direction: Direction = 'NEUTRAL';
  if (bullScore >= 2.6 && bullScore > bearScore + 1.0) {
    direction = 'BULLISH';
  } else if (bearScore >= 2.6 && bearScore > bullScore + 1.0) {
    direction = 'BEARISH';
  } else if (
    bullScore >= 2.0 &&
    bearScore >= 2.0 &&
    Math.abs(bullScore - bearScore) <= 1.2
  ) {
    direction = 'MIXED';
  } else if (anyMixed && emaContext === 'NEUTRAL') {
    direction = 'MIXED';
  } else if (emaContext !== 'NEUTRAL' && (!smc || smc.output.direction === emaContext)) {
    direction = emaContext;
  }

  const netSigned = Math.round(((bullScore - bearScore) / maxWeight) * 100);
  const candleConfirmed =
    lastClosed !== null &&
    lastClosed.isClosed &&
    Boolean(smc?.output.confirmed || ob?.confirmed || rsiDiv?.confirmed);
  const candleConfirmationLabel = candleConfirmed
    ? 'CONFIRMED'
    : hasTrailingIncomplete
      ? 'BAR CLOSED (LIVE FORMING)'
      : 'PENDING';

  return {
    timeframe: tf,
    role: TF_ROLES[tf],
    direction,
    marketDirection: direction,
    bosChoch: smc ? smc.bosChochLabel : 'DISABLED',
    orderBlockStatus: ob ? String(ob.metrics.obStatus || 'NONE') : 'DISABLED',
    fvgStatus: ob ? String(ob.metrics.fvgStatus || 'NONE') : 'DISABLED',
    rsiDivergenceStatus: rsiDiv ? String(rsiDiv.metrics.divergenceStatus || 'NONE') : 'DISABLED',
    rsiValue: rsiDiv && typeof rsiDiv.metrics.rsi14 === 'number' ? rsiDiv.metrics.rsi14 : null,
    candleConfirmation: candleConfirmed,
    candleConfirmationLabel,
    dataQuality,
    bullishCount,
    bearishCount,
    confirmedCount,
    score: Math.max(-100, Math.min(100, netSigned)),
    regime: smc ? smc.regime : 'CONSOLIDATION',
    barCount: candles.length,
    lastClosedBarTime: lastClosed ? lastClosed.time : null,
    missingGaps,
    strategiesSummary,
  };
}

/**
 * Multi-Timeframe Analysis Engine across all 7 timeframes using strictly enabled institutional strategies:
 * - HTF Context: 1D, 4H, 1H
 * - Intermediate Confirmation: 30M, 15M
 * - Hypothetical Entry Evaluation: 5M
 * - Supplementary Confirmation Only: 1M
 */
export function analyzeMultiTimeframe(
  symbol: AssetSymbol,
  candlesByTf: Record<Timeframe, Candle[]>,
  primaryTf: Timeframe,
  cellCache?: Map<string, TimeframeMatrixCell>,
  referenceNowMs: number | null = null,
  enabledStrategies: EnabledStrategiesConfig = DEFAULT_ENABLED_STRATEGIES
): MtfSummary {
  const comboKey = getStrategyComboKey(enabledStrategies);
  const getCell = (tf: Timeframe): TimeframeMatrixCell => {
    const arr = candlesByTf[tf] || [];
    const lastClosedIdx = (() => {
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].isClosed) return i;
      }
      return -1;
    })();
    const lastClosed = lastClosedIdx >= 0 ? arr[lastClosedIdx] : null;
    if (!cellCache || !lastClosed) {
      return analyzeTimeframeCell(symbol, arr, tf, referenceNowMs, enabledStrategies);
    }
    const key = `${symbol}|${tf}|${comboKey}|${arr.length}|${lastClosed.time}|${lastClosed.close}`;
    const hit = cellCache.get(key);
    if (hit) return hit;
    const computed = analyzeTimeframeCell(symbol, arr, tf, referenceNowMs, enabledStrategies);
    cellCache.set(key, computed);
    return computed;
  };

  const tfMatrix = {
    '1d': getCell('1d'),
    '4h': getCell('4h'),
    '1h': getCell('1h'),
    '30m': getCell('30m'),
    '15m': getCell('15m'),
    '5m': getCell('5m'),
    '1m': getCell('1m'),
  } as Record<Timeframe, TimeframeMatrixCell>;

  const tfBreakdown = {} as Record<Timeframe, Direction>;
  for (const tf of SUPPORTED_TIMEFRAMES) {
    tfBreakdown[tf] = tfMatrix[tf].direction;
  }

  const scoreGroup = (items: Array<[Timeframe, number]>, minPass: number): Direction => {
    let bull = 0;
    let bear = 0;
    for (const [tf, w] of items) {
      const d = tfMatrix[tf].direction;
      if (d === 'BULLISH') bull += w;
      else if (d === 'BEARISH') bear += w;
    }
    if (bull >= minPass && bull > bear + 0.6) return 'BULLISH';
    if (bear >= minPass && bear > bull + 0.6) return 'BEARISH';
    return 'NEUTRAL';
  };

  // HTF Context: 1D, 4H, 1H
  const htfBias = scoreGroup(
    [
      ['1d', 1.8],
      ['4h', 2.2],
      ['1h', 1.8],
    ],
    2.2
  );

  // Intermediate Confirmation: 30M, 15M
  const mtfSetup = scoreGroup(
    [
      ['30m', 1.5],
      ['15m', 2.0],
    ],
    1.8
  );

  // Entry Evaluation: 5M closed candle momentum & strategy alignment
  const cell5 = tfMatrix['5m'];
  const c5Closed = sanitizeClosedCandles(symbol, '5m', candlesByTf['5m'] || []);
  let ltfTrigger: Direction = 'NEUTRAL';
  if (c5Closed.length >= 3) {
    const last = c5Closed[c5Closed.length - 1];
    const prev = c5Closed[c5Closed.length - 2];
    const barRange = Math.max(last.high - last.low, 1e-6);
    const closePos = (last.close - last.low) / barRange;
    const isBullClose = last.close > last.open || (last.close > prev.close && closePos >= 0.55);
    const isBearClose = last.close < last.open || (last.close < prev.close && closePos <= 0.45);
    if (cell5.direction === 'BULLISH' && isBullClose) ltfTrigger = 'BULLISH';
    else if (cell5.direction === 'BEARISH' && isBearClose) ltfTrigger = 'BEARISH';
  }

  // 1M Supplementary ONLY (never overrides 5M or HTF)
  const supplementary1m = tfMatrix['1m'].direction;

  // Detect explicit timeframe conflicts
  const conflictReasons: string[] = [];
  if (htfBias !== 'NEUTRAL' && mtfSetup !== 'NEUTRAL' && htfBias !== mtfSetup) {
    conflictReasons.push(`HTF Context (${htfBias}) disagrees with Intermediate 30M/15M (${mtfSetup})`);
  }
  if (htfBias !== 'NEUTRAL' && cell5.direction !== 'NEUTRAL' && htfBias !== cell5.direction) {
    conflictReasons.push(`HTF Context (${htfBias}) opposes 5M Entry Bias (${cell5.direction})`);
  }
  if (mtfSetup !== 'NEUTRAL' && cell5.direction !== 'NEUTRAL' && mtfSetup !== cell5.direction) {
    conflictReasons.push(`Intermediate 30M/15M (${mtfSetup}) opposes 5M Entry Bias (${cell5.direction})`);
  }
  if (
    tfMatrix['1d'].direction !== 'NEUTRAL' &&
    tfMatrix['4h'].direction !== 'NEUTRAL' &&
    tfMatrix['1d'].direction !== tfMatrix['4h'].direction
  ) {
    conflictReasons.push(`1D (${tfMatrix['1d'].direction}) disagrees with 4H (${tfMatrix['4h'].direction})`);
  }

  const hasTimeframeConflict = conflictReasons.length > 0;
  const conflictDetails = hasTimeframeConflict ? conflictReasons.join('; ') : null;

  // Check critical data-quality issues across required timeframes
  const dqIssues: string[] = [];
  if (tfMatrix[primaryTf].dataQuality === 'MISSING' || tfMatrix[primaryTf].dataQuality === 'STALE') {
    dqIssues.push(`${primaryTf.toUpperCase()} data ${tfMatrix[primaryTf].dataQuality}`);
  }
  const htfMissingOrStale = (['1d', '4h', '1h'] as const).filter(
    (tf) => tfMatrix[tf].dataQuality === 'MISSING'
  );
  if (htfMissingOrStale.length === 3) {
    dqIssues.push('All HTF context timeframes (1D/4H/1H) missing data');
  }
  const criticalDataQualityError = dqIssues.length > 0 ? dqIssues.join('; ') : null;

  // Dominant weighted flow for alignedTimeframes summary
  let netFlow = 0;
  for (const tf of SUPPORTED_TIMEFRAMES) {
    const dir = tfMatrix[tf].direction;
    if (dir === 'BULLISH') netFlow += TF_LAYER_WEIGHTS[tf];
    else if (dir === 'BEARISH') netFlow -= TF_LAYER_WEIGHTS[tf];
  }
  const flowDir: Direction = netFlow > 0.5 ? 'BULLISH' : netFlow < -0.5 ? 'BEARISH' : 'NEUTRAL';
  const alignedTimeframes = SUPPORTED_TIMEFRAMES.filter((tf) => tfMatrix[tf].direction === flowDir);

  const execRaw = candlesByTf[primaryTf] || [];
  const execClosed = sanitizeClosedCandles(symbol, primaryTf, execRaw);
  const lastExecRaw = execRaw.length > 0 ? execRaw[execRaw.length - 1] : null;
  const latestClosedBarTime =
    execClosed.length > 0 ? execClosed[execClosed.length - 1].time : Date.now();
  const latestBarIsClosed =
    execClosed.length > 0 && (lastExecRaw === null || lastExecRaw.isClosed || execClosed.length >= 25);

  return {
    htfBias,
    mtfSetup,
    ltfTrigger,
    supplementary1m,
    tfBreakdown,
    tfMatrix,
    alignedTimeframes,
    hasTimeframeConflict,
    conflictDetails,
    criticalDataQualityError,
    latestClosedBarTime,
    latestBarIsClosed,
  };
}
