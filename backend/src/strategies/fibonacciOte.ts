import type { Candle, Direction, StrategyOutput, Timeframe } from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

/**
 * Strategy 4: Fibonacci Retracement & ICT Optimal Trade Entry (OTE)
 * - Fib 0.618, 0.705, 0.786
 * - Premium (>0.50) & Discount (<0.50) validation
 * - Confirmed Swing High / Swing Low dealing range
 */
export function analyzeFibonacciOte(candles: Candle[], timeframe: Timeframe): StrategyOutput {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 14;

  if (candles.length < 25) {
    return {
      id: 'fibonacci_ote',
      name: 'Fibonacci & ICT OTE',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Insufficient candles for swing Fibonacci OTE range'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { inOtePocket: false, zone: 'NEUTRAL' },
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);

  const sh = highs[highs.length - 1];
  const sl = lows[lows.length - 1];

  if (!sh || !sl || sh.price <= sl.price) {
    return {
      id: 'fibonacci_ote',
      name: 'Fibonacci & ICT OTE',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['No valid confirmed swing high/low dealing range'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { inOtePocket: false, zone: 'NEUTRAL' },
    };
  }

  const range = sh.price - sl.price;
  const eq = sl.price + range * 0.5;
  const price = lastCandle.close;

  // Determine impulse leg direction by most recent confirmed swing
  const impulseIsBullish = sh.index > sl.index;
  // For a bullish impulse (Low -> High), retracements measure down from High:
  // 0.618 retracement = High - 0.618 * range
  // For a bearish impulse (High -> Low), retracements measure up from Low:
  // 0.618 retracement = Low + 0.618 * range
  const level618 = impulseIsBullish ? sh.price - range * 0.618 : sl.price + range * 0.618;
  const level705 = impulseIsBullish ? sh.price - range * 0.705 : sl.price + range * 0.705;
  const level786 = impulseIsBullish ? sh.price - range * 0.786 : sl.price + range * 0.786;

  const oteLow = Math.min(level618, level786);
  const oteHigh = Math.max(level618, level786);
  const buffer = currentAtr * 0.25;

  const inDiscount = price < eq;
  const inPremium = price > eq;
  const inOtePocket =
    (lastCandle.close >= oteLow - buffer && lastCandle.close <= oteHigh + buffer) ||
    (impulseIsBullish && lastCandle.low <= oteHigh && lastCandle.close >= oteLow - buffer) ||
    (!impulseIsBullish && lastCandle.high >= oteLow && lastCandle.close <= oteHigh + buffer);

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  const evidence: string[] = [];

  if (impulseIsBullish && inDiscount && price > sl.price) {
    direction = 'BULLISH';
    confirmed = inOtePocket;
    evidence.push(
      confirmed
        ? `Price inside Bullish ICT OTE pocket (${roundPrice(oteLow)} – ${roundPrice(oteHigh)}, 0.705 @ ${roundPrice(
            level705
          )}) in Discount`
        : `Bullish Discount zone active; OTE pocket sits at ${roundPrice(oteLow)} – ${roundPrice(oteHigh)}`
    );
  } else if (!impulseIsBullish && inPremium && price < sh.price) {
    direction = 'BEARISH';
    confirmed = inOtePocket;
    evidence.push(
      confirmed
        ? `Price inside Bearish ICT OTE pocket (${roundPrice(oteLow)} – ${roundPrice(oteHigh)}, 0.705 @ ${roundPrice(
            level705
          )}) in Premium`
        : `Bearish Premium zone active; OTE pocket sits at ${roundPrice(oteLow)} – ${roundPrice(oteHigh)}`
    );
  } else {
    evidence.push(
      `Price (${roundPrice(price)}) outside optimal retracement alignment (EQ ${roundPrice(eq)})`
    );
  }

  evidence.push(
    `Fib 0.618: ${roundPrice(level618)} | 0.705: ${roundPrice(level705)} | 0.786: ${roundPrice(level786)}`
  );

  const scoreContribution = confirmed ? weight : direction !== 'NEUTRAL' ? Math.round(weight * 0.45) : 0;

  return {
    id: 'fibonacci_ote',
    name: 'Fibonacci & ICT OTE',
    direction,
    confirmed,
    weight,
    scoreContribution,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      impulseDirection: impulseIsBullish ? 'BULLISH' : 'BEARISH',
      swingHigh: roundPrice(sh.price),
      swingLow: roundPrice(sl.price),
      equilibrium: roundPrice(eq),
      fib618: roundPrice(level618),
      fib705: roundPrice(level705),
      fib786: roundPrice(level786),
      inOtePocket,
      premiumOrDiscount: inDiscount ? 'DISCOUNT' : 'PREMIUM',
    },
    zones: {
      oteZone: {
        low: roundPrice(oteLow),
        high: roundPrice(oteHigh),
        level618: roundPrice(level618),
        level705: roundPrice(level705),
        level786: roundPrice(level786),
      },
    },
  };
}
