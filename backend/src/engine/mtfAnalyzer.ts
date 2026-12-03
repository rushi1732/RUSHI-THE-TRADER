import type { AssetSymbol, Candle, Direction, Timeframe } from '../../../shared/types.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';
import { computeRsiSeries } from '../strategies/indicators.js';

export interface MtfSummary {
  htfBias: Direction;
  mtfSetup: Direction;
  ltfTrigger: Direction;
  tfBreakdown: Record<Timeframe, Direction>;
  executionTimeframe: Timeframe;
  latestClosedBarTime: number;
}

function deriveTfDirection(candles: Candle[], tf: Timeframe): Direction {
  if (candles.length < 25) return 'NEUTRAL';
  const smc = analyzeSmcStructure(candles, tf);
  if (smc.output.direction !== 'NEUTRAL') return smc.output.direction;

  const rsi = computeRsiSeries(candles, 14);
  const lastRsi = rsi[rsi.length - 1] ?? 50;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 4] ?? candles[0];
  if (last.close > prev.close && lastRsi > 54) return 'BULLISH';
  if (last.close < prev.close && lastRsi < 46) return 'BEARISH';
  return 'NEUTRAL';
}

/**
 * Multi-Timeframe Analyzer across all 7 required timeframes:
 * - HTF Directional Bias: 1d, 4h, 1h
 * - MTF Structural Setup: 30m, 15m
 * - LTF Execution Trigger: 5m, 1m (closed candles only!)
 */
export function analyzeMultiTimeframe(
  _symbol: AssetSymbol,
  closedCandlesByTf: Record<Timeframe, Candle[]>,
  primaryTimeframe: Timeframe = '15m'
): MtfSummary {
  const tfBreakdown: Record<Timeframe, Direction> = {
    '1d': deriveTfDirection(closedCandlesByTf['1d'], '1d'),
    '4h': deriveTfDirection(closedCandlesByTf['4h'], '4h'),
    '1h': deriveTfDirection(closedCandlesByTf['1h'], '1h'),
    '30m': deriveTfDirection(closedCandlesByTf['30m'], '30m'),
    '15m': deriveTfDirection(closedCandlesByTf['15m'], '15m'),
    '5m': deriveTfDirection(closedCandlesByTf['5m'], '5m'),
    '1m': deriveTfDirection(closedCandlesByTf['1m'], '1m'),
  };

  // Weighted HTF directional vote (1D=2, 4H=2, 1H=1.5)
  const scoreDir = (items: Array<[Timeframe, number]>): Direction => {
    let bull = 0;
    let bear = 0;
    for (const [tf, w] of items) {
      if (tfBreakdown[tf] === 'BULLISH') bull += w;
      else if (tfBreakdown[tf] === 'BEARISH') bear += w;
    }
    if (bull >= 2.0 && bull > bear + 0.5) return 'BULLISH';
    if (bear >= 2.0 && bear > bull + 0.5) return 'BEARISH';
    return 'NEUTRAL';
  };

  const htfBias = scoreDir([
    ['1d', 1.5],
    ['4h', 2.0],
    ['1h', 1.5],
  ]);

  const mtfSetup = scoreDir([
    ['30m', 1.5],
    ['15m', 2.0],
  ]);

  // LTF closed-candle trigger confirmation (5m primary trigger or 1m micro-CHoCH/engulfing)
  const m5 = closedCandlesByTf['5m'];
  const m1 = closedCandlesByTf['1m'];
  let ltfTrigger: Direction = 'NEUTRAL';

  if (m5.length >= 3) {
    const last5 = m5[m5.length - 1];
    const prev5 = m5[m5.length - 2];
    const smc5 = tfBreakdown['5m'];
    const bullBar = last5.close > last5.open && last5.close > prev5.high;
    const bearBar = last5.close < last5.open && last5.close < prev5.low;
    if (smc5 === 'BULLISH' || (bullBar && tfBreakdown['1m'] === 'BULLISH')) {
      ltfTrigger = 'BULLISH';
    } else if (smc5 === 'BEARISH' || (bearBar && tfBreakdown['1m'] === 'BEARISH')) {
      ltfTrigger = 'BEARISH';
    } else if (m1.length >= 3) {
      const last1 = m1[m1.length - 1];
      const prev1 = m1[m1.length - 2];
      if (last1.close > prev1.high && tfBreakdown['1m'] === 'BULLISH') ltfTrigger = 'BULLISH';
      if (last1.close < prev1.low && tfBreakdown['1m'] === 'BEARISH') ltfTrigger = 'BEARISH';
    }
  }

  const execBars = closedCandlesByTf[primaryTimeframe];
  const latestClosedBarTime =
    execBars.length > 0 ? execBars[execBars.length - 1].time : Date.now();

  return {
    htfBias,
    mtfSetup,
    ltfTrigger,
    tfBreakdown,
    executionTimeframe: primaryTimeframe,
    latestClosedBarTime,
  };
}
