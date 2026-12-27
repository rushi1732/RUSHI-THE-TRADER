import type {
  Candle,
  DataQualityStatus,
  Direction,
  FairValueGap,
  OrderBlockZone,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

function zonesOverlapOrTouch(
  aLow: number,
  aHigh: number,
  bLow: number,
  bHigh: number,
  tol: number
): boolean {
  return aLow <= bHigh + tol && bLow <= aHigh + tol;
}

/**
 * Strategy 2: Order Blocks & Fair Value Gaps
 * - Bullish & Bearish Order Block detection + Fresh / Mitigated status + Mitigation %
 * - Bullish & Bearish Fair Value Gap (3-candle imbalance) + FVG Fill %
 * - OB and FVG confluence analysis
 * - Confirmed candle-close validation (rejection/reclaim close required)
 */
export function analyzeObAndFvg(candlesInput: Candle[], timeframe: Timeframe): StrategyOutput {
  const candles = candlesInput.filter((c) => c.isClosed);
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 34;

  if (candles.length === 0) {
    return {
      id: 'ob_fvg',
      name: 'Order Blocks & FVG',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['No closed candles available for Order Block / FVG detection'],
      bullishEvidence: [],
      bearishEvidence: [],
      unconfirmedConditions: ['No closed candle data available'],
      dataQuality: 'MISSING',
      explanation: 'Waiting for closed candle history before scanning Order Blocks and Fair Value Gaps.',
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        obStatus: 'NONE',
        fvgStatus: 'NONE',
        fvgFillPct: 0,
        obMitigationPct: 0,
        hasObFvgConfluence: false,
        zonePosition: 'EQUILIBRIUM',
        freshObs: 0,
        mitigatedObs: 0,
        freshFvgs: 0,
        closedCandleConfirmed: false,
      },
    };
  }

  const dataQuality: DataQualityStatus = candles.length >= 25 ? 'GOOD' : 'LIMITED';

  if (candles.length < 20) {
    return {
      id: 'ob_fvg',
      name: 'Order Blocks & FVG',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: [`Limited history (${candles.length}/20 closed candles) for OB/FVG detection`],
      bullishEvidence: [],
      bearishEvidence: [],
      unconfirmedConditions: [`Requires at least 20 closed candles (have ${candles.length})`],
      dataQuality: 'LIMITED',
      explanation: 'Insufficient closed candles to reliably detect displacement-backed Order Blocks and Fair Value Gaps.',
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        obStatus: 'NONE',
        fvgStatus: 'NONE',
        fvgFillPct: 0,
        obMitigationPct: 0,
        hasObFvgConfluence: false,
        zonePosition: 'EQUILIBRIUM',
        freshObs: 0,
        mitigatedObs: 0,
        freshFvgs: 0,
        closedCandleConfirmed: false,
      },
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

    // 1. Fair Value Gaps (3-candle imbalance) with exact Fill %
    const bullGap = c2.low - c0.high;
    if (bullGap > localAtr * 0.12) {
      let maxPenetration = 0;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low < c2.low) {
          maxPenetration = Math.max(maxPenetration, c2.low - candles[j].low);
        }
        if (candles[j].close < c0.high) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        const fillPct = Math.min(100, Math.max(0, Math.round((maxPenetration / bullGap) * 100)));
        const mitigated = fillPct >= 5;
        fvgs.push({
          type: 'BULLISH_FVG',
          low: roundPrice(c0.high),
          high: roundPrice(c2.low),
          barTime: c1.time,
          fillPct,
          mitigated,
          fresh: !mitigated,
          invalidated: false,
        });
      }
    }

    const bearGap = c0.low - c2.high;
    if (bearGap > localAtr * 0.12) {
      let maxPenetration = 0;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high > c2.high) {
          maxPenetration = Math.max(maxPenetration, candles[j].high - c2.high);
        }
        if (candles[j].close > c0.low) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        const fillPct = Math.min(100, Math.max(0, Math.round((maxPenetration / bearGap) * 100)));
        const mitigated = fillPct >= 5;
        fvgs.push({
          type: 'BEARISH_FVG',
          low: roundPrice(c2.high),
          high: roundPrice(c0.low),
          barTime: c1.time,
          fillPct,
          mitigated,
          fresh: !mitigated,
          invalidated: false,
        });
      }
    }

    // 2. Order Blocks (last opposing candle prior to impulsive displacement >= 1.1x ATR)
    const impulseBody = Math.abs(c2.close - c2.open);
    const obRange = Math.max(c1.high - c1.low, 1e-6);

    if (c1.close < c1.open && c2.close > c2.open && impulseBody >= localAtr * 1.1 && c2.close > c1.high) {
      let maxPen = 0;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c1.high) {
          maxPen = Math.max(maxPen, c1.high - candles[j].low);
        }
        if (candles[j].close < c1.low) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        const mitigationPct = Math.min(100, Math.max(0, Math.round((maxPen / obRange) * 100)));
        const mitigated = mitigationPct >= 5;
        orderBlocks.push({
          type: 'BULLISH_OB',
          low: roundPrice(c1.low),
          high: roundPrice(c1.high),
          barTime: c1.time,
          mitigated,
          fresh: !mitigated,
          mitigationPct,
          invalidated: false,
        });
      }
    }

    if (c1.close > c1.open && c2.close < c2.open && impulseBody >= localAtr * 1.1 && c2.close < c1.low) {
      let maxPen = 0;
      let invalidated = false;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c1.low) {
          maxPen = Math.max(maxPen, candles[j].high - c1.low);
        }
        if (candles[j].close > c1.high) {
          invalidated = true;
          break;
        }
      }
      if (!invalidated) {
        const mitigationPct = Math.min(100, Math.max(0, Math.round((maxPen / obRange) * 100)));
        const mitigated = mitigationPct >= 5;
        orderBlocks.push({
          type: 'BEARISH_OB',
          low: roundPrice(c1.low),
          high: roundPrice(c1.high),
          barTime: c1.time,
          mitigated,
          fresh: !mitigated,
          mitigationPct,
          invalidated: false,
        });
      }
    }
  }

  // Premium / Discount equilibrium from confirmed swings (fallback to 40-bar range)
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);
  const rangeHigh =
    highs.length > 0 ? highs[highs.length - 1].price : Math.max(...candles.slice(-40).map((c) => c.high));
  const rangeLow =
    lows.length > 0 ? lows[lows.length - 1].price : Math.min(...candles.slice(-40).map((c) => c.low));
  const eq = (rangeHigh + rangeLow) / 2;
  const price = lastCandle.close;
  const zonePosition = price < eq ? 'DISCOUNT' : price > eq ? 'PREMIUM' : 'EQUILIBRIUM';

  const tolerance = currentAtr * 0.35;
  const bullObs = orderBlocks.filter((o) => o.type === 'BULLISH_OB').slice(-3);
  const bearObs = orderBlocks.filter((o) => o.type === 'BEARISH_OB').slice(-3);
  const bullFvgs = fvgs.filter((f) => f.type === 'BULLISH_FVG').slice(-3);
  const bearFvgs = fvgs.filter((f) => f.type === 'BEARISH_FVG').slice(-3);

  // OB + FVG Confluence check (aligned OB & FVG overlapping or within 0.5x ATR)
  const confTol = currentAtr * 0.5;
  const bullConfluence = bullObs.some((ob) =>
    bullFvgs.some((fvg) => zonesOverlapOrTouch(ob.low, ob.high, fvg.low, fvg.high, confTol))
  );
  const bearConfluence = bearObs.some((ob) =>
    bearFvgs.some((fvg) => zonesOverlapOrTouch(ob.low, ob.high, fvg.low, fvg.high, confTol))
  );

  // Closed-candle rejection/reaction confirmation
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

  const latestBullOb = bullObs[bullObs.length - 1] || null;
  const latestBearOb = bearObs[bearObs.length - 1] || null;
  const latestBullFvg = bullFvgs[bullFvgs.length - 1] || null;
  const latestBearFvg = bearFvgs[bearFvgs.length - 1] || null;

  const bullishEvidence: string[] = [];
  const bearishEvidence: string[] = [];
  const unconfirmedConditions: string[] = [];

  if (latestBullOb) {
    bullishEvidence.push(
      `${latestBullOb.fresh ? 'Fresh' : 'Mitigated'} Bullish OB ${latestBullOb.low}–${latestBullOb.high} (${latestBullOb.mitigationPct}% mit.)`
    );
  }
  if (latestBullFvg) {
    bullishEvidence.push(
      `${latestBullFvg.fresh ? 'Fresh' : 'Partially filled'} Bullish FVG ${latestBullFvg.low}–${latestBullFvg.high} (${latestBullFvg.fillPct}% fill)`
    );
  }
  if (bullConfluence) {
    bullishEvidence.push('Bullish OB + FVG overlap confluence active');
  }
  if (zonePosition === 'DISCOUNT') {
    bullishEvidence.push(`Price ${roundPrice(price)} in Discount (< EQ ${roundPrice(eq)})`);
  }

  if (latestBearOb) {
    bearishEvidence.push(
      `${latestBearOb.fresh ? 'Fresh' : 'Mitigated'} Bearish OB ${latestBearOb.low}–${latestBearOb.high} (${latestBearOb.mitigationPct}% mit.)`
    );
  }
  if (latestBearFvg) {
    bearishEvidence.push(
      `${latestBearFvg.fresh ? 'Fresh' : 'Partially filled'} Bearish FVG ${latestBearFvg.low}–${latestBearFvg.high} (${latestBearFvg.fillPct}% fill)`
    );
  }
  if (bearConfluence) {
    bearishEvidence.push('Bearish OB + FVG overlap confluence active');
  }
  if (zonePosition === 'PREMIUM') {
    bearishEvidence.push(`Price ${roundPrice(price)} in Premium (> EQ ${roundPrice(eq)})`);
  }

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  let explanation = '';

  if (touchingBullZone && !touchingBearZone && zonePosition === 'DISCOUNT' && bullReaction) {
    direction = 'BULLISH';
    confirmed = true;
    explanation = `Closed bullish rejection confirmed inside active Bullish ${
      bullConfluence ? 'OB + FVG confluence' : latestBullOb ? 'Order Block' : 'Fair Value Gap'
    } in Discount (${roundPrice(price)} < EQ ${roundPrice(eq)}).`;
  } else if (touchingBearZone && !touchingBullZone && zonePosition === 'PREMIUM' && bearReaction) {
    direction = 'BEARISH';
    confirmed = true;
    explanation = `Closed bearish rejection confirmed inside active Bearish ${
      bearConfluence ? 'OB + FVG confluence' : latestBearOb ? 'Order Block' : 'Fair Value Gap'
    } in Premium (${roundPrice(price)} > EQ ${roundPrice(eq)}).`;
  } else if (touchingBullZone && !touchingBearZone) {
    direction = 'BULLISH';
    confirmed = false;
    if (zonePosition !== 'DISCOUNT') unconfirmedConditions.push('Price testing Bullish zone outside Discount (<50% EQ)');
    if (!bullReaction) unconfirmedConditions.push('Awaiting closed bullish reaction candle from zone');
    explanation = `Price is testing a Bullish OB/FVG zone, but confirmation is pending (${unconfirmedConditions.join('; ')}).`;
  } else if (touchingBearZone && !touchingBullZone) {
    direction = 'BEARISH';
    confirmed = false;
    if (zonePosition !== 'PREMIUM') unconfirmedConditions.push('Price testing Bearish zone outside Premium (>50% EQ)');
    if (!bearReaction) unconfirmedConditions.push('Awaiting closed bearish rejection candle from zone');
    explanation = `Price is testing a Bearish OB/FVG zone, but confirmation is pending (${unconfirmedConditions.join('; ')}).`;
  } else if (bullObs.length + bullFvgs.length > bearObs.length + bearFvgs.length && zonePosition === 'DISCOUNT') {
    direction = 'BULLISH';
    confirmed = false;
    unconfirmedConditions.push('Price has not yet tapped/mitigated the nearest Bullish OB/FVG zone');
    explanation = `Bullish Discount bias with ${bullObs.length} OB and ${bullFvgs.length} FVG zones active; awaiting price pullback and closed reaction.`;
  } else if (bearObs.length + bearFvgs.length > bullObs.length + bullFvgs.length && zonePosition === 'PREMIUM') {
    direction = 'BEARISH';
    confirmed = false;
    unconfirmedConditions.push('Price has not yet tapped/mitigated the nearest Bearish OB/FVG zone');
    explanation = `Bearish Premium bias with ${bearObs.length} OB and ${bearFvgs.length} FVG zones active; awaiting price pullback and closed reaction.`;
  } else {
    unconfirmedConditions.push('No active OB/FVG retest with equilibrium alignment on current closed bar');
    explanation = `Price (${roundPrice(price)}) sits in ${zonePosition} (EQ ${roundPrice(eq)}) with no confirmed OB/FVG candle-close reaction.`;
  }

  const primaryOb =
    direction === 'BULLISH'
      ? latestBullOb || latestBearOb
      : direction === 'BEARISH'
        ? latestBearOb || latestBullOb
        : latestBullOb || latestBearOb;
  const primaryFvg =
    direction === 'BULLISH'
      ? latestBullFvg || latestBearFvg
      : direction === 'BEARISH'
        ? latestBearFvg || latestBullFvg
        : latestBullFvg || latestBearFvg;

  const obStatus = primaryOb
    ? `${primaryOb.fresh ? 'FRESH' : 'MITIGATED'} ${primaryOb.type === 'BULLISH_OB' ? 'BULL OB' : 'BEAR OB'} (${primaryOb.mitigationPct}%)`
    : 'NONE';

  const fvgStatus = primaryFvg
    ? `${primaryFvg.fresh ? 'FRESH' : 'FILL'} ${primaryFvg.type === 'BULLISH_FVG' ? 'BULL FVG' : 'BEAR FVG'} (${primaryFvg.fillPct}%)`
    : 'NONE';

  const evidence: string[] = [];
  if (direction === 'BULLISH') evidence.push(...bullishEvidence);
  else if (direction === 'BEARISH') evidence.push(...bearishEvidence);
  else {
    evidence.push(`OB: ${obStatus} | FVG: ${fvgStatus} (${zonePosition}, EQ ${roundPrice(eq)})`);
  }

  const allActiveObs = [...bullObs, ...bearObs];
  const allActiveFvgs = [...bullFvgs, ...bearFvgs];
  const hasConfluence =
    direction === 'BULLISH' ? bullConfluence : direction === 'BEARISH' ? bearConfluence : bullConfluence || bearConfluence;

  const scoreContribution = confirmed
    ? hasConfluence
      ? weight
      : Math.round(weight * 0.88)
    : direction !== 'NEUTRAL'
      ? Math.round(weight * 0.45)
      : 0;

  return {
    id: 'ob_fvg',
    name: 'Order Blocks & FVG',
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
      obStatus,
      fvgStatus,
      fvgFillPct: primaryFvg ? primaryFvg.fillPct : 0,
      obMitigationPct: primaryOb ? primaryOb.mitigationPct : 0,
      hasObFvgConfluence: hasConfluence,
      bullConfluence,
      bearConfluence,
      zonePosition,
      equilibrium: roundPrice(eq),
      activeBullObs: bullObs.length,
      activeBearObs: bearObs.length,
      activeBullFvgs: bullFvgs.length,
      activeBearFvgs: bearFvgs.length,
      freshObs: allActiveObs.filter((o) => o.fresh).length,
      mitigatedObs: allActiveObs.filter((o) => o.mitigated).length,
      freshFvgs: allActiveFvgs.filter((f) => f.fresh).length,
      closedCandleConfirmed: confirmed,
    },
    zones: {
      orderBlocks: allActiveObs,
      fvgs: allActiveFvgs,
    },
  };
}
