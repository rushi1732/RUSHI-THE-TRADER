import type {
  Candle,
  Direction,
  MarketStructureRegime,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

export interface SmcAnalysisResult {
  output: StrategyOutput;
  regime: MarketStructureRegime;
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
  bosDirection: Direction;
  chochDirection: Direction;
}

/**
 * Strategy 1: SMC Market Structure
 * - BOS (Break of Structure)
 * - CHoCH (Change of Character)
 * - HH / HL / LH / LL sequence
 * - Trend vs Consolidation detection
 * Strictly uses closed candles & confirmed swings (no repainting).
 */
export function analyzeSmcStructure(
  candles: Candle[],
  timeframe: Timeframe
): SmcAnalysisResult {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 18;

  if (candles.length < 25) {
    return {
      output: {
        id: 'smc_structure',
        name: 'SMC Market Structure',
        direction: 'NEUTRAL',
        confirmed: false,
        weight,
        scoreContribution: 0,
        evidence: ['Insufficient closed candles for swing structure analysis'],
        timeframe,
        signalTimestamp: nowTs,
        metrics: { regime: 'CONSOLIDATION', hhHlCount: 0, lhLlCount: 0 },
      },
      regime: 'CONSOLIDATION',
      lastSwingHigh: null,
      lastSwingLow: null,
      bosDirection: 'NEUTRAL',
      chochDirection: 'NEUTRAL',
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);

  const recentHighs = highs.slice(-4);
  const recentLows = lows.slice(-4);
  const lastSH = recentHighs[recentHighs.length - 1] || null;
  const prevSH = recentHighs[recentHighs.length - 2] || null;
  const lastSL = recentLows[recentLows.length - 1] || null;
  const prevSL = recentLows[recentLows.length - 2] || null;

  let hh = false;
  let lh = false;
  let hl = false;
  let ll = false;

  if (lastSH && prevSH) {
    hh = lastSH.price > prevSH.price;
    lh = lastSH.price < prevSH.price;
  }
  if (lastSL && prevSL) {
    hl = lastSL.price > prevSL.price;
    ll = lastSL.price < prevSL.price;
  }

  // Evaluate BOS / CHoCH strictly on closed candle closes AFTER swing confirmation bar
  let bosDirection: Direction = 'NEUTRAL';
  let chochDirection: Direction = 'NEUTRAL';
  let bosPrice: number | null = null;
  let chochPrice: number | null = null;

  const lookbackStart = Math.max(0, candles.length - 16);
  const bullTrendPrior = hh && hl;
  const bearTrendPrior = lh && ll;

  if (lastSH) {
    for (let i = Math.max(lookbackStart, lastSH.confirmedAtIndex); i < candles.length; i++) {
      if (candles[i].close > lastSH.price) {
        if (bearTrendPrior) {
          chochDirection = 'BULLISH';
          chochPrice = lastSH.price;
        } else {
          bosDirection = 'BULLISH';
          bosPrice = lastSH.price;
        }
      }
    }
  }

  if (lastSL) {
    for (let i = Math.max(lookbackStart, lastSL.confirmedAtIndex); i < candles.length; i++) {
      if (candles[i].close < lastSL.price) {
        if (bullTrendPrior) {
          chochDirection = 'BEARISH';
          chochPrice = lastSL.price;
        } else {
          bosDirection = 'BEARISH';
          bosPrice = lastSL.price;
        }
      }
    }
  }

  // Consolidation check: narrow 20-bar range relative to ATR & mixed swing sequence
  const slice20 = candles.slice(-20);
  const rangeHigh = Math.max(...slice20.map((c) => c.high));
  const rangeLow = Math.min(...slice20.map((c) => c.low));
  const rangeCompression = (rangeHigh - rangeLow) / currentAtr;
  const isMixedSwings = (hh && ll) || (lh && hl);
  const isConsolidating =
    (rangeCompression < 3.2 || isMixedSwings) &&
    bosDirection === 'NEUTRAL' &&
    chochDirection === 'NEUTRAL';

  let direction: Direction = 'NEUTRAL';
  let regime: MarketStructureRegime = 'CONSOLIDATION';
  let confirmed = false;
  const evidence: string[] = [];

  if (chochDirection === 'BULLISH' && bosDirection !== 'BEARISH') {
    direction = 'BULLISH';
    regime = 'BULLISH_CHOCH';
    confirmed = true;
    evidence.push(`Bullish CHoCH closed above ${roundPrice(chochPrice!)}`);
  } else if (chochDirection === 'BEARISH' && bosDirection !== 'BULLISH') {
    direction = 'BEARISH';
    regime = 'BEARISH_CHOCH';
    confirmed = true;
    evidence.push(`Bearish CHoCH closed below ${roundPrice(chochPrice!)}`);
  } else if (bosDirection === 'BULLISH' && !isConsolidating) {
    direction = 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = true;
    evidence.push(`Bullish BOS closed above ${roundPrice(bosPrice!)}`);
  } else if (bosDirection === 'BEARISH' && !isConsolidating) {
    direction = 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = true;
    evidence.push(`Bearish BOS closed below ${roundPrice(bosPrice!)}`);
  } else if (hh && hl && !isConsolidating) {
    direction = 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = lastCandle.close > (lastSL?.price ?? 0);
    evidence.push('Confirmed Higher High + Higher Low trend sequence');
  } else if (lh && ll && !isConsolidating) {
    direction = 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = lastCandle.close < (lastSH?.price ?? Infinity);
    evidence.push('Confirmed Lower High + Lower Low trend sequence');
  } else {
    direction = 'NEUTRAL';
    regime = 'CONSOLIDATION';
    confirmed = false;
    evidence.push(
      `Consolidation / non-directional swing structure (20-bar range ${rangeCompression.toFixed(1)}x ATR)`
    );
  }

  if (lastSH) evidence.push(`Last Swing High: ${roundPrice(lastSH.price)} (${hh ? 'HH' : lh ? 'LH' : 'EQ'})`);
  if (lastSL) evidence.push(`Last Swing Low: ${roundPrice(lastSL.price)} (${hl ? 'HL' : ll ? 'LL' : 'EQ'})`);

  const scoreContribution = confirmed
    ? bosDirection !== 'NEUTRAL' || chochDirection !== 'NEUTRAL'
      ? weight
      : Math.round(weight * 0.72)
    : 0;

  return {
    output: {
      id: 'smc_structure',
      name: 'SMC Market Structure',
      direction,
      confirmed,
      weight,
      scoreContribution,
      evidence,
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        regime,
        lastSwingHigh: lastSH ? roundPrice(lastSH.price) : null,
        lastSwingLow: lastSL ? roundPrice(lastSL.price) : null,
        bosDirection,
        chochDirection,
        rangeAtrRatio: Number(rangeCompression.toFixed(2)),
      },
    },
    regime,
    lastSwingHigh: lastSH?.price ?? null,
    lastSwingLow: lastSL?.price ?? null,
    bosDirection,
    chochDirection,
  };
}
