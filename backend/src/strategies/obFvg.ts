import type {
  Candle,
  Direction,
  FairValueGap,
  OrderBlockZone,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

/**
 * Strategy 2: Order Blocks & Fair Value Gaps
 * - Bullish / Bearish Order Blocks (last opposing candle prior to impulsive displacement)
 * - Bullish / Bearish Fair Value Gaps (3-candle imbalance)
 * - Mitigation & invalidation tracking
 * - Premium & Discount equilibrium zones
 */
export function analyzeObAndFvg(candles: Candle[], timeframe: Timeframe): StrategyOutput {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 16;

  if (candles.length < 20) {
    return {
      id: 'ob_fvg',
      name: 'Order Blocks & FVG',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Insufficient closed candles for OB/FVG detection'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { activeObs: 0, activeFvgs: 0, zonePosition: 'EQUILIBRIUM' },
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const startIdx = Math.max(2, candles.length - 80);

  const orderBlocks: OrderBlockZone[] = [];
  const fvgs: FairValueGap[] = [];

  for (let i = startIdx; i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c1 = candles[i - 1];
    const c2 = candles[i];
    const localAtr = Math.max(atr[i] || currentAtr, 1e-6);

    // 1. Fair Value Gaps (3-candle imbalance)
    const bullGap = c2.low - c0.high;
    if (bullGap > localAtr * 0.12) {
      let mitigated = false;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c2.low) mitigated = true;
        if (candles[j].close < c0.high) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        fvgs.push({
          type: 'BULLISH_FVG',
          low: roundPrice(c0.high),
          high: roundPrice(c2.low),
          barTime: c1.time,
          mitigated,
          invalidated: false,
        });
      }
    }

    const bearGap = c0.low - c2.high;
    if (bearGap > localAtr * 0.12) {
      let mitigated = false;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c2.high) mitigated = true;
        if (candles[j].close > c0.low) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        fvgs.push({
          type: 'BEARISH_FVG',
          low: roundPrice(c2.high),
          high: roundPrice(c0.low),
          barTime: c1.time,
          mitigated,
          invalidated: false,
        });
      }
    }

    // 2. Order Blocks (opposing candle before displacement impulse >= 1.15x ATR)
    const impulseBody = Math.abs(c2.close - c2.open);
    if (c1.close < c1.open && c2.close > c2.open && impulseBody >= localAtr * 1.1 && c2.close > c1.high) {
      let mitigated = false;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c1.high) mitigated = true;
        if (candles[j].close < c1.low) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        orderBlocks.push({
          type: 'BULLISH_OB',
          low: roundPrice(c1.low),
          high: roundPrice(c1.high),
          barTime: c1.time,
          mitigated,
          invalidated: false,
        });
      }
    }

    if (c1.close > c1.open && c2.close < c2.open && impulseBody >= localAtr * 1.1 && c2.close < c1.low) {
      let mitigated = false;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c1.low) mitigated = true;
        if (candles[j].close > c1.high) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        orderBlocks.push({
          type: 'BEARISH_OB',
          low: roundPrice(c1.low),
          high: roundPrice(c1.high),
          barTime: c1.time,
          mitigated,
          invalidated: false,
        });
      }
    }
  }

  // Premium / Discount equilibrium from confirmed swings (fallback to 50-bar range)
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);
  const rangeHigh =
    highs.length > 0 ? highs[highs.length - 1].price : Math.max(...candles.slice(-40).map((c) => c.high));
  const rangeLow =
    lows.length > 0 ? lows[lows.length - 1].price : Math.min(...candles.slice(-40).map((c) => c.low));
  const eq = (rangeHigh + rangeLow) / 2;
  const price = lastCandle.close;
  const zonePosition = price < eq ? 'DISCOUNT' : price > eq ? 'PREMIUM' : 'EQUILIBRIUM';

  // Check if current closed candle (or its wick) is mitigating/retesting an active zone
  const tolerance = currentAtr * 0.35;
  const bullObs = orderBlocks.filter((o) => o.type === 'BULLISH_OB').slice(-3);
  const bearObs = orderBlocks.filter((o) => o.type === 'BEARISH_OB').slice(-3);
  const bullFvgs = fvgs.filter((f) => f.type === 'BULLISH_FVG').slice(-3);
  const bearFvgs = fvgs.filter((f) => f.type === 'BEARISH_FVG').slice(-3);

  const barRange = Math.max(lastCandle.high - lastCandle.low, 1e-6);
  const lowerWick = Math.min(lastCandle.open, lastCandle.close) - lastCandle.low;
  const upperWick = lastCandle.high - Math.max(lastCandle.open, lastCandle.close);
  const closePos = (lastCandle.close - lastCandle.low) / barRange;
  const bullReaction =
    lastCandle.close > lastCandle.open || (lowerWick / barRange >= 0.35 && closePos >= 0.45);
  const bearReaction =
    lastCandle.close < lastCandle.open || (upperWick / barRange >= 0.35 && closePos <= 0.55);

  const touchingBullZone =
    bullObs.some((z) => lastCandle.low <= z.high + tolerance && lastCandle.close >= z.low - tolerance * 0.25) ||
    bullFvgs.some((z) => lastCandle.low <= z.high + tolerance && lastCandle.close >= z.low - tolerance * 0.25);

  const touchingBearZone =
    bearObs.some((z) => lastCandle.high >= z.low - tolerance && lastCandle.close <= z.high + tolerance * 0.25) ||
    bearFvgs.some((z) => lastCandle.high >= z.low - tolerance && lastCandle.close <= z.high + tolerance * 0.25);

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  const evidence: string[] = [];

  if (touchingBullZone && !touchingBearZone && zonePosition === 'DISCOUNT' && bullReaction) {
    direction = 'BULLISH';
    confirmed = true;
    evidence.push('Closed bullish rejection inside valid Bullish OB/FVG in Discount zone');
  } else if (touchingBearZone && !touchingBullZone && zonePosition === 'PREMIUM' && bearReaction) {
    direction = 'BEARISH';
    confirmed = true;
    evidence.push('Closed bearish rejection inside valid Bearish OB/FVG in Premium zone');
  } else if (touchingBullZone && !touchingBearZone) {
    direction = 'BULLISH';
    confirmed = false;
    evidence.push(
      zonePosition === 'DISCOUNT'
        ? 'Price testing Bullish OB/FVG in Discount; awaiting closed bullish reaction candle'
        : 'Bullish OB/FVG test detected, but price is outside Discount (<50% equilibrium)'
    );
  } else if (touchingBearZone && !touchingBullZone) {
    direction = 'BEARISH';
    confirmed = false;
    evidence.push(
      zonePosition === 'PREMIUM'
        ? 'Price testing Bearish OB/FVG in Premium; awaiting closed bearish rejection candle'
        : 'Bearish OB/FVG test detected, but price is outside Premium (>50% equilibrium)'
    );
  } else if (bullObs.length + bullFvgs.length > bearObs.length + bearFvgs.length && zonePosition === 'DISCOUNT') {
    direction = 'BULLISH';
    confirmed = false;
    evidence.push(`Price in Discount (${roundPrice(price)} < EQ ${roundPrice(eq)}) with unmitigated bullish zones below`);
  } else if (bearObs.length + bearFvgs.length > bullObs.length + bullFvgs.length && zonePosition === 'PREMIUM') {
    direction = 'BEARISH';
    confirmed = false;
    evidence.push(`Price in Premium (${roundPrice(price)} > EQ ${roundPrice(eq)}) with unmitigated bearish zones above`);
  } else {
    evidence.push(`No active OB/FVG retest at ${roundPrice(price)} (${zonePosition}, EQ ${roundPrice(eq)})`);
  }

  const latestBull = bullObs[bullObs.length - 1] || bullFvgs[bullFvgs.length - 1];
  const latestBear = bearObs[bearObs.length - 1] || bearFvgs[bearFvgs.length - 1];
  if (latestBull) evidence.push(`Nearest Bullish Zone: ${latestBull.low} – ${latestBull.high}`);
  if (latestBear) evidence.push(`Nearest Bearish Zone: ${latestBear.low} – ${latestBear.high}`);

  const scoreContribution = confirmed ? weight : direction !== 'NEUTRAL' ? Math.round(weight * 0.45) : 0;

  return {
    id: 'ob_fvg',
    name: 'Order Blocks & FVG',
    direction,
    confirmed,
    weight,
    scoreContribution,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      zonePosition,
      equilibrium: roundPrice(eq),
      activeBullObs: bullObs.length,
      activeBearObs: bearObs.length,
      activeBullFvgs: bullFvgs.length,
      activeBearFvgs: bearFvgs.length,
    },
    zones: {
      orderBlocks: [...bullObs, ...bearObs],
      fvgs: [...bullFvgs, ...bearFvgs],
    },
  };
}
