import type { Candle, Direction, StrategyOutput, Timeframe } from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

interface PoolLevel {
  side: 'BSL' | 'SSL';
  price: number;
  isEqualCluster: boolean;
  confirmedAtIndex: number;
}

/**
 * Strategy 5: Liquidity Sweeps & Turtle Soup
 * - Buy-Side Liquidity (BSL) & Sell-Side Liquidity (SSL)
 * - Equal Highs (EQH) & Equal Lows (EQL)
 * - Sweep detection + rejection candle + Turtle Soup reversal confirmation
 * - Sweep validity check (invalidated if price closes beyond sweep extreme)
 */
export function analyzeLiquiditySweeps(candles: Candle[], timeframe: Timeframe): StrategyOutput {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 16;

  if (candles.length < 25) {
    return {
      id: 'liquidity_sweeps',
      name: 'Liquidity Sweeps & Turtle Soup',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Insufficient candles for BSL/SSL sweep detection'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { sweepType: 'NONE', eqhCount: 0, eqlCount: 0 },
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const eqTol = currentAtr * 0.18;
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);

  const bslPools: PoolLevel[] = [];
  const sslPools: PoolLevel[] = [];
  let eqhCount = 0;
  let eqlCount = 0;

  for (let i = 0; i < highs.length; i++) {
    const isEq = highs.some((h, idx) => idx !== i && Math.abs(h.price - highs[i].price) <= eqTol);
    if (isEq) eqhCount += 1;
    bslPools.push({
      side: 'BSL',
      price: highs[i].price,
      isEqualCluster: isEq,
      confirmedAtIndex: highs[i].confirmedAtIndex,
    });
  }

  for (let i = 0; i < lows.length; i++) {
    const isEq = lows.some((l, idx) => idx !== i && Math.abs(l.price - lows[i].price) <= eqTol);
    if (isEq) eqlCount += 1;
    sslPools.push({
      side: 'SSL',
      price: lows[i].price,
      isEqualCluster: isEq,
      confirmedAtIndex: lows[i].confirmedAtIndex,
    });
  }

  // Scan recent 6 closed bars for valid, uninvalidated Turtle Soup sweep
  const scanStart = Math.max(2, candles.length - 6);
  let bullSweep: { poolPrice: number; sweepLow: number; barIndex: number; eqCluster: boolean; rejected: boolean } | null = null;
  let bearSweep: { poolPrice: number; sweepHigh: number; barIndex: number; eqCluster: boolean; rejected: boolean } | null = null;

  for (let i = scanStart; i < candles.length; i++) {
    const bar = candles[i];
    const barRange = Math.max(bar.high - bar.low, 1e-6);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);

    // Check SSL sweeps (bullish reversal / Turtle Soup)
    for (const pool of sslPools) {
      if (pool.confirmedAtIndex >= i) continue;
      if (bar.low < pool.price && bar.close > pool.price) {
        // Validity check: no later candle closed below the sweep wick low
        const invalidated = candles.slice(i + 1).some((later) => later.close < bar.low);
        if (!invalidated) {
          const closePos = (bar.close - bar.low) / barRange;
          const strongWick = lowerWick / barRange >= 0.38 && closePos >= 0.5;
          const strongReclaim = bar.close > bar.open && bar.close > pool.price + currentAtr * 0.12 && closePos >= 0.55;
          const rejected = strongWick || strongReclaim;
          bullSweep = {
            poolPrice: pool.price,
            sweepLow: bar.low,
            barIndex: i,
            eqCluster: pool.isEqualCluster,
            rejected,
          };
        }
      }
    }

    // Check BSL sweeps (bearish reversal / Turtle Soup)
    for (const pool of bslPools) {
      if (pool.confirmedAtIndex >= i) continue;
      if (bar.high > pool.price && bar.close < pool.price) {
        const invalidated = candles.slice(i + 1).some((later) => later.close > bar.high);
        if (!invalidated) {
          const closePos = (bar.close - bar.low) / barRange;
          const strongWick = upperWick / barRange >= 0.38 && closePos <= 0.5;
          const strongReclaim = bar.close < bar.open && bar.close < pool.price - currentAtr * 0.12 && closePos <= 0.45;
          const rejected = strongWick || strongReclaim;
          bearSweep = {
            poolPrice: pool.price,
            sweepHigh: bar.high,
            barIndex: i,
            eqCluster: pool.isEqualCluster,
            rejected,
          };
        }
      }
    }
  }

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  let sweepType = 'NONE';
  let invalidationLevel: number | null = null;
  const evidence: string[] = [];

  const bullAge = bullSweep ? candles.length - 1 - bullSweep.barIndex : Infinity;
  const bearAge = bearSweep ? candles.length - 1 - bearSweep.barIndex : Infinity;
  const lastRange = Math.max(lastCandle.high - lastCandle.low, 1e-6);
  const lastBullHold =
    lastCandle.close >= lastCandle.open || (lastCandle.close - lastCandle.low) / lastRange >= 0.48;
  const lastBearHold =
    lastCandle.close <= lastCandle.open || (lastCandle.high - lastCandle.close) / lastRange >= 0.48;

  if (bullSweep && (!bearSweep || bullAge <= bearAge)) {
    direction = 'BULLISH';
    confirmed =
      bullSweep.rejected &&
      bullAge <= 4 &&
      lastCandle.close > bullSweep.poolPrice &&
      lastCandle.close > bullSweep.sweepLow &&
      lastBullHold;
    sweepType = bullSweep.eqCluster ? 'SSL_EQ_TURTLE_SOUP' : 'SSL_TURTLE_SOUP';
    invalidationLevel = roundPrice(bullSweep.sweepLow);
    evidence.push(
      `Bullish SSL sweep below ${roundPrice(bullSweep.poolPrice)} (wick low ${roundPrice(
        bullSweep.sweepLow
      )}) reclaimed on close`
    );
    evidence.push(
      confirmed
        ? 'Turtle Soup rejection wick & bullish close hold confirmed'
        : 'Sweep detected; awaiting stronger closed bullish hold'
    );
  } else if (bearSweep) {
    direction = 'BEARISH';
    confirmed =
      bearSweep.rejected &&
      bearAge <= 4 &&
      lastCandle.close < bearSweep.poolPrice &&
      lastCandle.close < bearSweep.sweepHigh &&
      lastBearHold;
    sweepType = bearSweep.eqCluster ? 'BSL_EQ_TURTLE_SOUP' : 'BSL_TURTLE_SOUP';
    invalidationLevel = roundPrice(bearSweep.sweepHigh);
    evidence.push(
      `Bearish BSL sweep above ${roundPrice(bearSweep.poolPrice)} (wick high ${roundPrice(
        bearSweep.sweepHigh
      )}) rejected below pool`
    );
    evidence.push(
      confirmed
        ? 'Turtle Soup upper rejection & post-sweep cap confirmed'
        : 'Sweep detected; awaiting stronger bearish rejection candle'
    );
  } else {
    const nearestBsl = bslPools
      .filter((p) => p.price > lastCandle.close)
      .sort((a, b) => a.price - b.price)[0];
    const nearestSsl = sslPools
      .filter((p) => p.price < lastCandle.close)
      .sort((a, b) => b.price - a.price)[0];
    if (nearestBsl) evidence.push(`Resting BSL pool above: ${roundPrice(nearestBsl.price)}`);
    if (nearestSsl) evidence.push(`Resting SSL pool below: ${roundPrice(nearestSsl.price)}`);
    if (!nearestBsl && !nearestSsl) evidence.push('No valid Turtle Soup liquidity sweep in recent window');
  }

  const scoreContribution = confirmed ? weight : direction !== 'NEUTRAL' ? Math.round(weight * 0.5) : 0;

  const sweepAgeBars =
    bullSweep && (!bearSweep || bullAge <= bearAge)
      ? bullAge
      : bearSweep
        ? bearAge
        : null;

  return {
    id: 'liquidity_sweeps',
    name: 'Liquidity Sweeps & Turtle Soup',
    direction,
    confirmed,
    weight,
    scoreContribution,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      sweepType,
      invalidationLevel,
      sweepAgeBars,
      eqhPools: eqhCount,
      eqlPools: eqlCount,
    },
  };
}
