import type { Candle, Direction, StrategyOutput, Timeframe } from '../../../shared/types.js';
import { computeRsiSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

/**
 * Strategy 7: RSI(14) Divergence + Multi-Timeframe RSI Confirmation
 * - Regular Bullish Divergence (Price LL, RSI HL)
 * - Regular Bearish Divergence (Price HH, RSI LH)
 * - Hidden Bullish Divergence (Price HL, RSI LL)
 * - Hidden Bearish Divergence (Price LH, RSI HH)
 * - MTF RSI alignment from higher timeframe (1h / 4h)
 */
export function analyzeRsiDivergence(
  candles: Candle[],
  timeframe: Timeframe,
  htfCandles: Candle[]
): StrategyOutput {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 8;

  if (candles.length < 30) {
    return {
      id: 'rsi_divergence',
      name: 'RSI(14) Divergence',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Insufficient candles for RSI(14) swing divergence'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { rsi14: 50, htfRsi14: 50, divergenceType: 'NONE' },
    };
  }

  const rsi = computeRsiSeries(candles, 14);
  const currentRsi = rsi[rsi.length - 1];
  const htfRsiSeries = htfCandles.length >= 20 ? computeRsiSeries(htfCandles, 14) : [];
  const htfRsi = htfRsiSeries.length > 0 ? htfRsiSeries[htfRsiSeries.length - 1] : 50;

  const { highs, lows } = detectConfirmedSwings(candles, 2, 2);
  let divergenceType = 'NONE';
  let direction: Direction = 'NEUTRAL';
  let divStrength = 0;
  const evidence: string[] = [];

  if (lows.length >= 2) {
    const l2 = lows[lows.length - 1];
    const l1 = lows[lows.length - 2];
    const isFresh = candles.length - 1 - l2.confirmedAtIndex <= 14;
    if (isFresh) {
      const r1 = rsi[l1.index];
      const r2 = rsi[l2.index];
      // Regular Bullish: Price LL, RSI HL
      if (l2.price < l1.price && r2 > r1 + 2 && r1 < 46) {
        direction = 'BULLISH';
        divergenceType = 'REGULAR_BULLISH';
        divStrength = 2;
        evidence.push(
          `Regular Bullish RSI divergence: price LL (${roundPrice(l2.price)} < ${roundPrice(
            l1.price
          )}) vs RSI HL (${r2.toFixed(1)} > ${r1.toFixed(1)})`
        );
      } else if (l2.price > l1.price && r2 < r1 - 2) {
        // Hidden Bullish: Price HL, RSI LL
        direction = 'BULLISH';
        divergenceType = 'HIDDEN_BULLISH';
        divStrength = 1;
        evidence.push(
          `Hidden Bullish RSI divergence: price HL (${roundPrice(l2.price)} > ${roundPrice(
            l1.price
          )}) vs RSI LL (${r2.toFixed(1)} < ${r1.toFixed(1)})`
        );
      }
    }
  }

  if (highs.length >= 2 && divStrength === 0) {
    const h2 = highs[highs.length - 1];
    const h1 = highs[highs.length - 2];
    const isFresh = candles.length - 1 - h2.confirmedAtIndex <= 14;
    if (isFresh) {
      const r1 = rsi[h1.index];
      const r2 = rsi[h2.index];
      // Regular Bearish: Price HH, RSI LH
      if (h2.price > h1.price && r2 < r1 - 2 && r1 > 54) {
        direction = 'BEARISH';
        divergenceType = 'REGULAR_BEARISH';
        divStrength = 2;
        evidence.push(
          `Regular Bearish RSI divergence: price HH (${roundPrice(h2.price)} > ${roundPrice(
            h1.price
          )}) vs RSI LH (${r2.toFixed(1)} < ${r1.toFixed(1)})`
        );
      } else if (h2.price < h1.price && r2 > r1 + 2) {
        // Hidden Bearish: Price LH, RSI HH
        direction = 'BEARISH';
        divergenceType = 'HIDDEN_BEARISH';
        divStrength = 1;
        evidence.push(
          `Hidden Bearish RSI divergence: price LH (${roundPrice(h2.price)} < ${roundPrice(
            h1.price
          )}) vs RSI HH (${r2.toFixed(1)} > ${r1.toFixed(1)})`
        );
      }
    }
  }

  // MTF RSI momentum check
  const htfBullishAligned = htfRsi >= 50 || (htfRsi <= 35 && currentRsi > htfRsi);
  const htfBearishAligned = htfRsi <= 50 || (htfRsi >= 65 && currentRsi < htfRsi);

  if (direction === 'NEUTRAL') {
    if (currentRsi > 52 && htfRsi > 52) {
      direction = 'BULLISH';
    } else if (currentRsi < 48 && htfRsi < 48) {
      direction = 'BEARISH';
    }
    evidence.push(`No active divergence; RSI(14)=${currentRsi.toFixed(1)}, HTF RSI=${htfRsi.toFixed(1)}`);
  } else {
    evidence.push(`Current RSI(14): ${currentRsi.toFixed(1)} | HTF RSI(14): ${htfRsi.toFixed(1)}`);
  }

  const mtfConfirmed =
    (direction === 'BULLISH' && htfBullishAligned) ||
    (direction === 'BEARISH' && htfBearishAligned);

  const confirmed = divStrength > 0 && mtfConfirmed;
  const scoreContribution = confirmed
    ? weight
    : divStrength > 0
      ? Math.round(weight * 0.6)
      : direction !== 'NEUTRAL'
        ? Math.round(weight * 0.35)
        : 0;

  return {
    id: 'rsi_divergence',
    name: 'RSI(14) Divergence',
    direction,
    confirmed,
    weight,
    scoreContribution,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      rsi14: Number(currentRsi.toFixed(2)),
      htfRsi14: Number(htfRsi.toFixed(2)),
      divergenceType,
      mtfAligned: mtfConfirmed,
    },
  };
}
