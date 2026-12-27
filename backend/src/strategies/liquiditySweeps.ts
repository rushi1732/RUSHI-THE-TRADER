import type { Candle, DataQualityStatus, Direction, StrategyOutput, Timeframe } from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

interface PoolLevel {
  side: 'BSL' | 'SSL';
  price: number;
  isEqualCluster: boolean;
  confirmedAtIndex: number;
}

/**
 * Strategy 3: Liquidity Sweeps & Turtle Soup
 * - Buy-Side Liquidity (BSL) & Sell-Side Liquidity (SSL) swing pools
 * - Equal Highs (EQH) & Equal Lows (EQL)
 * - Sweep detection & Failed Breakout identification
 * - Turtle Soup reversal setup identification
 * - Rejection candle confirmation strictly after candle close
 */
export function analyzeLiquiditySweeps(candlesInput: Candle[], timeframe: Timeframe): StrategyOutput {
  const candles = candlesInput.filter((c) => c.isClosed);
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 30;

  if (candles.length === 0) {
    return {
      id: 'liquidity_sweeps',
      name: 'Liquidity Sweeps & Turtle Soup',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['No closed candles available for BSL/SSL sweep detection'],
      bullishEvidence: [],
      bearishEvidence: [],
      unconfirmedConditions: ['No closed candle data available'],
      dataQuality: 'MISSING',
      explanation: 'Waiting for closed candle history before identifying BSL/SSL liquidity pools and Turtle Soup reversals.',
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        sweepType: 'NONE',
        sweepStatus: 'NONE',
        failedBreakout: false,
        invalidationLevel: null,
        sweepAgeBars: null,
        eqhPools: 0,
        eqlPools: 0,
        nearestBsl: null,
        nearestSsl: null,
        closedCandleConfirmed: false,
      },
    };
  }

  const dataQuality: DataQualityStatus = candles.length >= 28 ? 'GOOD' : 'LIMITED';

  if (candles.length < 25) {
    return {
      id: 'liquidity_sweeps',
      name: 'Liquidity Sweeps & Turtle Soup',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: [`Limited history (${candles.length}/25 closed candles) for BSL/SSL sweep detection`],
      bullishEvidence: [],
      bearishEvidence: [],
      unconfirmedConditions: [`Requires at least 25 closed candles (have ${candles.length})`],
      dataQuality: 'LIMITED',
      explanation: 'Additional closed candles are needed to confirm established swing high/low liquidity pools.',
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        sweepType: 'NONE',
        sweepStatus: 'NONE',
        failedBreakout: false,
        invalidationLevel: null,
        sweepAgeBars: null,
        eqhPools: 0,
        eqlPools: 0,
        nearestBsl: null,
        nearestSsl: null,
        closedCandleConfirmed: false,
      },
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

  const scanStart = Math.max(2, candles.length - 6);
  let bullSweep: {
    poolPrice: number;
    sweepLow: number;
    barIndex: number;
    eqCluster: boolean;
    rejected: boolean;
    failedBreakout: boolean;
  } | null = null;
  let bearSweep: {
    poolPrice: number;
    sweepHigh: number;
    barIndex: number;
    eqCluster: boolean;
    rejected: boolean;
    failedBreakout: boolean;
  } | null = null;

  for (let i = scanStart; i < candles.length; i++) {
    const bar = candles[i];
    const barRange = Math.max(bar.high - bar.low, 1e-6);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    const closePos = (bar.close - bar.low) / barRange;

    // SSL sweeps (failed breakdown -> bullish Turtle Soup)
    for (const pool of sslPools) {
      if (pool.confirmedAtIndex >= i) continue;
      if (bar.low < pool.price && bar.close > pool.price) {
        const invalidated = candles.slice(i + 1).some((later) => later.close < bar.low);
        if (!invalidated) {
          const strongWick = lowerWick / barRange >= 0.38 && closePos >= 0.5;
          const strongReclaim =
            bar.close > bar.open && bar.close > pool.price + currentAtr * 0.12 && closePos >= 0.55;
          bullSweep = {
            poolPrice: pool.price,
            sweepLow: bar.low,
            barIndex: i,
            eqCluster: pool.isEqualCluster,
            rejected: strongWick || strongReclaim,
            failedBreakout: true,
          };
        }
      }
    }

    // BSL sweeps (failed breakout -> bearish Turtle Soup)
    for (const pool of bslPools) {
      if (pool.confirmedAtIndex >= i) continue;
      if (bar.high > pool.price && bar.close < pool.price) {
        const invalidated = candles.slice(i + 1).some((later) => later.close > bar.high);
        if (!invalidated) {
          const strongWick = upperWick / barRange >= 0.38 && closePos <= 0.5;
          const strongReclaim =
            bar.close < bar.open && bar.close < pool.price - currentAtr * 0.12 && closePos <= 0.45;
          bearSweep = {
            poolPrice: pool.price,
            sweepHigh: bar.high,
            barIndex: i,
            eqCluster: pool.isEqualCluster,
            rejected: strongWick || strongReclaim,
            failedBreakout: true,
          };
        }
      }
    }
  }

  const nearestBsl = bslPools
    .filter((p) => p.price > lastCandle.close)
    .sort((a, b) => a.price - b.price)[0];
  const nearestSsl = sslPools
    .filter((p) => p.price < lastCandle.close)
    .sort((a, b) => b.price - a.price)[0];

  const bullishEvidence: string[] = [];
  const bearishEvidence: string[] = [];
  const unconfirmedConditions: string[] = [];

  if (bullSweep) {
    bullishEvidence.push(
      `Failed breakdown / SSL sweep below ${roundPrice(bullSweep.poolPrice)} (wick ${roundPrice(bullSweep.sweepLow)})`
    );
    if (bullSweep.rejected) bullishEvidence.push('Rejection candle & reclaim above SSL pool confirmed');
    if (bullSweep.eqCluster) bullishEvidence.push('Equal Lows (EQL) liquidity pool raided');
  } else if (nearestSsl) {
    bullishEvidence.push(`Resting SSL pool below at ${roundPrice(nearestSsl.price)}`);
  }

  if (bearSweep) {
    bearishEvidence.push(
      `Failed breakout / BSL sweep above ${roundPrice(bearSweep.poolPrice)} (wick ${roundPrice(bearSweep.sweepHigh)})`
    );
    if (bearSweep.rejected) bearishEvidence.push('Upper rejection wick & close back inside BSL pool confirmed');
    if (bearSweep.eqCluster) bearishEvidence.push('Equal Highs (EQH) liquidity pool raided');
  } else if (nearestBsl) {
    bearishEvidence.push(`Resting BSL pool above at ${roundPrice(nearestBsl.price)}`);
  }

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  let sweepType = 'NONE';
  let sweepStatus = 'NONE';
  let failedBreakout = false;
  let invalidationLevel: number | null = null;
  let explanation = '';

  const bullAge = bullSweep ? candles.length - 1 - bullSweep.barIndex : Infinity;
  const bearAge = bearSweep ? candles.length - 1 - bearSweep.barIndex : Infinity;
  const lastRange = Math.max(lastCandle.high - lastCandle.low, 1e-6);
  const lastBullHold =
    lastCandle.close >= lastCandle.open || (lastCandle.close - lastCandle.low) / lastRange >= 0.48;
  const lastBearHold =
    lastCandle.close <= lastCandle.open || (lastCandle.high - lastCandle.close) / lastRange >= 0.48;

  if (bullSweep && (!bearSweep || bullAge <= bearAge)) {
    direction = 'BULLISH';
    failedBreakout = true;
    confirmed =
      bullSweep.rejected &&
      bullAge <= 4 &&
      lastCandle.close > bullSweep.poolPrice &&
      lastCandle.close > bullSweep.sweepLow &&
      lastBullHold;
    sweepType = bullSweep.eqCluster ? 'SSL_EQ_TURTLE_SOUP' : 'SSL_TURTLE_SOUP';
    sweepStatus = confirmed ? 'SSL SWEEP CONF' : 'SSL SWEEP PEND';
    invalidationLevel = roundPrice(bullSweep.sweepLow);
    if (confirmed) {
      explanation = `Confirmed Bullish Turtle Soup: failed breakdown below ${roundPrice(
        bullSweep.poolPrice
      )} (sweep low ${roundPrice(bullSweep.sweepLow)}) closed back inside with bullish hold (${bullAge} bar${
        bullAge === 1 ? '' : 's'
      } ago).`;
    } else {
      if (!bullSweep.rejected) unconfirmedConditions.push('Sweep wick lacks strong bullish rejection close');
      if (bullAge > 4) unconfirmedConditions.push(`Sweep is stale (${bullAge} bars old > 4-bar window)`);
      if (!lastBullHold) unconfirmedConditions.push('Latest closed bar not holding bullish recovery');
      explanation = `SSL sweep detected below ${roundPrice(bullSweep.poolPrice)}, pending stronger closed-candle confirmation.`;
    }
  } else if (bearSweep) {
    direction = 'BEARISH';
    failedBreakout = true;
    confirmed =
      bearSweep.rejected &&
      bearAge <= 4 &&
      lastCandle.close < bearSweep.poolPrice &&
      lastCandle.close < bearSweep.sweepHigh &&
      lastBearHold;
    sweepType = bearSweep.eqCluster ? 'BSL_EQ_TURTLE_SOUP' : 'BSL_TURTLE_SOUP';
    sweepStatus = confirmed ? 'BSL SWEEP CONF' : 'BSL SWEEP PEND';
    invalidationLevel = roundPrice(bearSweep.sweepHigh);
    if (confirmed) {
      explanation = `Confirmed Bearish Turtle Soup: failed breakout above ${roundPrice(
        bearSweep.poolPrice
      )} (sweep high ${roundPrice(bearSweep.sweepHigh)}) closed back inside with bearish hold (${bearAge} bar${
        bearAge === 1 ? '' : 's'
      } ago).`;
    } else {
      if (!bearSweep.rejected) unconfirmedConditions.push('Sweep wick lacks strong bearish rejection close');
      if (bearAge > 4) unconfirmedConditions.push(`Sweep is stale (${bearAge} bars old > 4-bar window)`);
      if (!lastBearHold) unconfirmedConditions.push('Latest closed bar not holding bearish rejection');
      explanation = `BSL sweep detected above ${roundPrice(bearSweep.poolPrice)}, pending stronger closed-candle confirmation.`;
    }
  } else {
    unconfirmedConditions.push('No uninvalidated BSL/SSL sweep or failed breakout in recent 6 closed bars');
    explanation = `No confirmed Turtle Soup sweep active. Watching BSL pool ${
      nearestBsl ? roundPrice(nearestBsl.price) : 'N/A'
    } above and SSL pool ${nearestSsl ? roundPrice(nearestSsl.price) : 'N/A'} below.`;
  }

  const evidence: string[] = [];
  if (direction === 'BULLISH') evidence.push(...bullishEvidence);
  else if (direction === 'BEARISH') evidence.push(...bearishEvidence);
  else {
    if (nearestBsl) evidence.push(`Resting BSL pool above: ${roundPrice(nearestBsl.price)}`);
    if (nearestSsl) evidence.push(`Resting SSL pool below: ${roundPrice(nearestSsl.price)}`);
    if (!nearestBsl && !nearestSsl) evidence.push('No confirmed liquidity pools in recent window');
  }

  const scoreContribution = confirmed ? weight : direction !== 'NEUTRAL' ? Math.round(weight * 0.45) : 0;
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
    bullishEvidence,
    bearishEvidence,
    unconfirmedConditions,
    dataQuality,
    explanation,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      sweepType,
      sweepStatus,
      failedBreakout,
      invalidationLevel,
      sweepAgeBars,
      eqhPools: eqhCount,
      eqlPools: eqlCount,
      nearestBsl: nearestBsl ? roundPrice(nearestBsl.price) : null,
      nearestSsl: nearestSsl ? roundPrice(nearestSsl.price) : null,
      closedCandleConfirmed: confirmed,
    },
  };
}
