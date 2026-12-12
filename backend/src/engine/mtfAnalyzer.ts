import {
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  type AssetSymbol,
  type Candle,
  type Direction,
  type MarketStructureRegime,
  type StrategyId,
  type Timeframe,
  type TimeframeMatrixCell,
} from '../../../shared/types.js';
import { analyzeFibonacciOte } from '../strategies/fibonacciOte.js';
import { computeAtrSeries, computeEmaSeries, computeRsiSeries } from '../strategies/indicators.js';
import { analyzeKillzones } from '../strategies/killzones.js';
import { analyzeLiquidityHeatmap } from '../strategies/liquidityHeatmap.js';
import { analyzeLiquiditySweeps } from '../strategies/liquiditySweeps.js';
import { analyzeObAndFvg } from '../strategies/obFvg.js';
import { analyzeRsiDivergence } from '../strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';

export interface MtfSummary {
  macroBias: Direction;
  htfBias: Direction;
  mtfSetup: Direction;
  ltfTrigger: Direction;
  tfBreakdown: Record<Timeframe, Direction>;
  tfMatrix: Record<Timeframe, TimeframeMatrixCell>;
  alignedTimeframes: Timeframe[];
  isOverextendedBuy: boolean;
  isOverextendedSell: boolean;
  execEmaTrend: Direction;
  latestClosedBarTime: number;
}

const TF_LAYER_WEIGHTS: Record<Timeframe, number> = {
  '1d': 2.0,
  '4h': 2.4,
  '1h': 1.9,
  '30m': 1.6,
  '15m': 1.8,
  '5m': 1.2,
  '1m': 0.8,
};

function computeEmaTrendDirection(candles: Candle[]): {
  direction: Direction;
  closeAboveEma20: boolean;
  distAtrFromEma20: number;
} {
  if (candles.length < 22) {
    return { direction: 'NEUTRAL', closeAboveEma20: false, distAtrFromEma20: 0 };
  }
  const ema20 = computeEmaSeries(candles, 20);
  const ema50 = computeEmaSeries(candles, Math.min(50, candles.length));
  const atr = computeAtrSeries(candles, 14);

  const lastIdx = candles.length - 1;
  const lastClose = candles[lastIdx].close;
  const e20 = ema20[lastIdx];
  const e20Prev = ema20[Math.max(0, lastIdx - 3)];
  const e50 = ema50[lastIdx];
  const curAtr = Math.max(atr[lastIdx] || 1, 1e-6);
  const slope = (e20 - e20Prev) / curAtr;
  const distAtrFromEma20 = (lastClose - e20) / curAtr;

  let direction: Direction = 'NEUTRAL';
  if (e20 > e50 && lastClose > e50 && slope > -0.15) {
    direction = 'BULLISH';
  } else if (e20 < e50 && lastClose < e50 && slope < 0.15) {
    direction = 'BEARISH';
  } else if (lastClose > e20 && slope >= 0.2) {
    direction = 'BULLISH';
  } else if (lastClose < e20 && slope <= -0.2) {
    direction = 'BEARISH';
  }

  return {
    direction,
    closeAboveEma20: lastClose >= e20,
    distAtrFromEma20,
  };
}

/**
 * Evaluates all institutional strategy pillars on a single closed-candle timeframe.
 * Runs cleanly on all 7 timeframes (1d, 4h, 1h, 30m, 15m, 5m, 1m) without future leakage.
 */
function analyzeTimeframeCell(
  candles: Candle[],
  tf: Timeframe,
  higherTfCandles?: Candle[]
): TimeframeMatrixCell {
  if (candles.length < 25) {
    return {
      timeframe: tf,
      direction: 'NEUTRAL',
      bullishCount: 0,
      bearishCount: 0,
      confirmedCount: 0,
      score: 0,
      regime: 'CONSOLIDATION',
      trendEmaAlignment: 'NEUTRAL',
      barCount: candles.length,
      strategiesSummary: {},
    };
  }

  const smc = analyzeSmcStructure(candles, tf);
  const ob = analyzeObAndFvg(candles, tf);
  const kz = analyzeKillzones(candles, tf);
  const fib = analyzeFibonacciOte(candles, tf);
  const sweep = analyzeLiquiditySweeps(candles, tf);
  const rsi = analyzeRsiDivergence(candles, tf, higherTfCandles ?? []);
  const hm = analyzeLiquidityHeatmap(candles, tf);
  const emaInfo = computeEmaTrendDirection(candles);

  // Enhance RSI signal on HTF momentum when divergence isn't firing
  const rsiSeries = computeRsiSeries(candles, 14);
  const lastRsi = rsiSeries[rsiSeries.length - 1] ?? 50;
  let effectiveRsiDir = rsi.direction;
  let effectiveRsiConfirmed = rsi.confirmed;
  if (effectiveRsiDir === 'NEUTRAL') {
    if (lastRsi >= 56 && emaInfo.direction === 'BULLISH') {
      effectiveRsiDir = 'BULLISH';
    } else if (lastRsi <= 44 && emaInfo.direction === 'BEARISH') {
      effectiveRsiDir = 'BEARISH';
    }
  }

  // Risk structural direction votes alongside confirmed EMA + SMC structure
  const riskDir: Direction =
    smc.output.confirmed && smc.output.direction !== 'NEUTRAL'
      ? smc.output.direction
      : emaInfo.direction;

  const pillars: Array<{ id: StrategyId; direction: Direction; confirmed: boolean; weight: number }> = [
    { id: 'smc_structure', direction: smc.output.direction, confirmed: smc.output.confirmed, weight: 2.6 },
    { id: 'ob_fvg', direction: ob.direction, confirmed: ob.confirmed, weight: 1.8 },
    { id: 'ict_killzones', direction: tf === '1d' ? emaInfo.direction : kz.direction, confirmed: tf === '1d' ? false : kz.confirmed, weight: 1.0 },
    { id: 'fibonacci_ote', direction: fib.direction, confirmed: fib.confirmed, weight: 1.4 },
    { id: 'liquidity_sweeps', direction: sweep.direction, confirmed: sweep.confirmed, weight: 1.6 },
    { id: 'risk_targets', direction: riskDir, confirmed: smc.output.confirmed && emaInfo.direction === riskDir, weight: 1.2 },
    { id: 'rsi_divergence', direction: effectiveRsiDir, confirmed: effectiveRsiConfirmed, weight: 1.2 },
    { id: 'liquidity_heatmap', direction: hm.output.direction, confirmed: hm.output.confirmed, weight: 1.0 },
  ];

  let bullScore = emaInfo.direction === 'BULLISH' ? 2.4 : 0;
  let bearScore = emaInfo.direction === 'BEARISH' ? 2.4 : 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let confirmedCount = 0;
  const maxPossibleWeight = 2.4 + pillars.reduce((acc, p) => acc + p.weight, 0);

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

  // Require both weighted lead and EMA/SMC coherence on HTF/MTF
  let direction: Direction = 'NEUTRAL';
  if (bullScore >= 3.2 && bullScore > bearScore + 1.4) {
    direction = 'BULLISH';
  } else if (bearScore >= 3.2 && bearScore > bullScore + 1.4) {
    direction = 'BEARISH';
  } else if (emaInfo.direction !== 'NEUTRAL' && smc.output.direction === emaInfo.direction) {
    direction = emaInfo.direction;
  }

  const netSigned = Math.round(((bullScore - bearScore) / maxPossibleWeight) * 100);

  return {
    timeframe: tf,
    direction,
    bullishCount,
    bearishCount,
    confirmedCount,
    score: Math.max(-100, Math.min(100, netSigned)),
    regime: smc.regime,
    trendEmaAlignment: emaInfo.direction,
    barCount: candles.length,
    strategiesSummary,
  };
}

/**
 * Multi-Timeframe Analysis Engine across all 7 supported timeframes:
 * 1d -> 4h -> 1h -> 30m -> 15m -> 5m -> 1m
 * Zero look-ahead bias: consumes strictly closed candles on each timeframe.
 */
function _symbolFilterNeeded(symbol: AssetSymbol, tf: Timeframe): boolean {
  return symbol === 'XAUUSD' && tf === '1d';
}

export function analyzeMultiTimeframe(
  symbol: AssetSymbol,
  candlesByTf: Record<Timeframe, Candle[]>,
  primaryTf: Timeframe,
  cellCache?: Map<string, TimeframeMatrixCell>
): MtfSummary {
  // Filter flat weekend placeholder bars on XAUUSD 1D feeds so ATR/EMA/swings remain accurate
  const sanitizeTf = (tf: Timeframe, raw: Candle[]): Candle[] => {
    if (_symbolFilterNeeded(symbol, tf)) {
      return raw.filter((c) => {
        if (c.high === c.low && c.open === c.close) {
          const dow = new Date(c.time).getUTCDay();
          return dow !== 0 && dow !== 6;
        }
        return true;
      });
    }
    return raw;
  };
  const d1Clean = sanitizeTf('1d', candlesByTf['1d'] || []);

  const getCell = (tf: Timeframe, higher?: Candle[], overrideArr?: Candle[]): TimeframeMatrixCell => {
    const arr = overrideArr ?? candlesByTf[tf] ?? [];
    if (!cellCache || arr.length === 0) {
      return analyzeTimeframeCell(arr, tf, higher);
    }
    const last = arr[arr.length - 1];
    const hLast = higher && higher.length > 0 ? higher[higher.length - 1] : null;
    const key = `${symbol}|${tf}|${arr.length}|${last.time}|${last.close}|${higher?.length ?? 0}|${hLast?.time ?? 0}`;
    const hit = cellCache.get(key);
    if (hit) return hit;
    const computed = analyzeTimeframeCell(arr, tf, higher);
    cellCache.set(key, computed);
    return computed;
  };

  const tfMatrix = {
    '1m': getCell('1m', candlesByTf['15m']),
    '5m': getCell('5m', candlesByTf['1h']),
    '15m': getCell('15m', candlesByTf['1h']),
    '30m': getCell('30m', candlesByTf['4h']),
    '1h': getCell('1h', candlesByTf['4h']),
    '4h': getCell('4h', d1Clean),
    '1d': getCell('1d', undefined, d1Clean),
  } as Record<Timeframe, TimeframeMatrixCell>;

  const tfBreakdown = {} as Record<Timeframe, Direction>;
  for (const tf of SUPPORTED_TIMEFRAMES) {
    tfBreakdown[tf] = tfMatrix[tf].direction;
  }

  const scoreGroup = (items: Array<[Timeframe, number]>, minPass = 2.0): Direction => {
    let bull = 0;
    let bear = 0;
    for (const [tf, w] of items) {
      const cell = tfMatrix[tf];
      if (cell.direction === 'BULLISH') bull += w;
      else if (cell.direction === 'BEARISH') bear += w;
      // Add subtle EMA trend continuity weight if cell itself is NEUTRAL
      else if (cell.trendEmaAlignment === 'BULLISH') bull += w * 0.45;
      else if (cell.trendEmaAlignment === 'BEARISH') bear += w * 0.45;
    }
    if (bull >= minPass && bull > bear + 0.65) return 'BULLISH';
    if (bear >= minPass && bear > bull + 0.65) return 'BEARISH';
    return 'NEUTRAL';
  };

  // Macro = 1d + 4h
  const macroBias = scoreGroup(
    [
      ['1d', 1.8],
      ['4h', 2.4],
    ],
    2.1
  );

  // HTF = 1d + 4h + 1h
  const htfBias = scoreGroup(
    [
      ['1d', 1.6],
      ['4h', 2.3],
      ['1h', 1.8],
    ],
    2.4
  );

  // MTF = 30m + 15m
  const mtfSetup = scoreGroup(
    [
      ['30m', 1.5],
      ['15m', 2.1],
    ],
    1.9
  );

  // LTF Precision Trigger (5m / 1m closed-candle momentum & rejection check)
  let ltfTrigger: Direction = 'NEUTRAL';
  const c5 = candlesByTf['5m'] || [];
  const c1 = candlesByTf['1m'] || [];
  const c15 = candlesByTf['15m'] || [];
  const evalCandle = c5.length >= 2 ? c5 : c15;

  const cell5 = tfMatrix['5m'];
  const cell1 = tfMatrix['1m'];
  const cell15 = tfMatrix['15m'];

  let ltfBull = 0;
  let ltfBear = 0;
  if (cell5.direction === 'BULLISH') ltfBull += 1.4;
  else if (cell5.direction === 'BEARISH') ltfBear += 1.4;
  if (cell1.direction === 'BULLISH') ltfBull += 1.0;
  else if (cell1.direction === 'BEARISH') ltfBear += 1.0;

  if (evalCandle.length >= 3) {
    const last = evalCandle[evalCandle.length - 1];
    const prev = evalCandle[evalCandle.length - 2];
    const barRange = Math.max(last.high - last.low, 1e-6);
    const closePos = (last.close - last.low) / barRange;
    const isBullBar = last.close > last.open && (last.close > prev.close || closePos >= 0.55);
    const isBearBar = last.close < last.open && (last.close < prev.close || closePos <= 0.45);

    if (isBullBar && (ltfBull > ltfBear || cell15.direction === 'BULLISH')) {
      ltfTrigger = 'BULLISH';
    } else if (isBearBar && (ltfBear > ltfBull || cell15.direction === 'BEARISH')) {
      ltfTrigger = 'BEARISH';
    }
  }

  // Fallback check on 1m if 5m bar didn't isolate trigger yet
  if (ltfTrigger === 'NEUTRAL' && c1.length >= 3) {
    const l1 = c1[c1.length - 1];
    const p1 = c1[c1.length - 2];
    if (l1.close > p1.high && cell1.direction === 'BULLISH' && cell5.direction !== 'BEARISH') {
      ltfTrigger = 'BULLISH';
    } else if (l1.close < p1.low && cell1.direction === 'BEARISH' && cell5.direction !== 'BULLISH') {
      ltfTrigger = 'BEARISH';
    }
  }

  // Overextension check on primary execution TF (prevent chasing tops/bottoms > 1.7 ATR from EMA20)
  const execCandles = candlesByTf[primaryTf] || candlesByTf['15m'] || [];
  const execEma = computeEmaTrendDirection(execCandles);
  const isOverextendedBuy = execEma.distAtrFromEma20 > 1.7;
  const isOverextendedSell = execEma.distAtrFromEma20 < -1.7;

  // Determine overall aligned TFs count relative to dominant weighted flow
  let netFlow = 0;
  for (const tf of SUPPORTED_TIMEFRAMES) {
    const dir = tfMatrix[tf].direction;
    if (dir === 'BULLISH') netFlow += TF_LAYER_WEIGHTS[tf];
    else if (dir === 'BEARISH') netFlow -= TF_LAYER_WEIGHTS[tf];
  }
  const flowDir: Direction = netFlow > 0.5 ? 'BULLISH' : netFlow < -0.5 ? 'BEARISH' : 'NEUTRAL';
  const alignedTimeframes = SUPPORTED_TIMEFRAMES.filter((tf) => tfMatrix[tf].direction === flowDir);

  const execLatest = execCandles[execCandles.length - 1]?.time ?? Date.now();

  return {
    macroBias,
    htfBias,
    mtfSetup,
    ltfTrigger,
    tfBreakdown,
    tfMatrix,
    alignedTimeframes,
    isOverextendedBuy,
    isOverextendedSell,
    execEmaTrend: execEma.direction,
    latestClosedBarTime: execLatest,
  };
}

export function isFreshClosedCandleSet(
  candlesByTf: Record<Timeframe, Candle[]>,
  primaryTf: Timeframe,
  nowMs = Date.now()
): boolean {
  const exec = candlesByTf[primaryTf];
  if (!exec || exec.length === 0) return false;
  const last = exec[exec.length - 1];
  return last.isClosed && last.time + TIMEFRAME_MS[primaryTf] <= nowMs + 1000;
}
