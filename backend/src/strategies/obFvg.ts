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
      enabled: true,
      direction: 'NEUTRAL',
      finalDirection: 'NEUTRAL',
      confirmed: false,
      confirmedDirection: 'NONE',
      weight,
      scoreContribution: 0,
      evidence: ['No closed candles available for Order Block / FVG detection'],
      bullishEvidence: [],
      bearishEvidence: [],
      historicalEvidence: [],
      currentCandleEvidence: ['No closed candle available'],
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
      enabled: true,
      direction: 'NEUTRAL',
      finalDirection: 'NEUTRAL',
      confirmed: false,
      confirmedDirection: 'NONE',
      weight,
      scoreContribution: 0,
      evidence: [`Limited history (${candles.length}/20 closed candles) for OB/FVG detection`],
      bullishEvidence: [],
      bearishEvidence: [],
      historicalEvidence: [`Only ${candles.length} closed bars available in history`],
      currentCandleEvidence: [`Latest closed bar close=${roundPrice(lastCandle.close)}`],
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
  const historicalEvidence: string[] = [];
  const currentCandleEvidence: string[] = [];
  const unconfirmedConditions: string[] = [];

  if (latestBullOb) {
    historicalEvidence.push(
      `Historical ${latestBullOb.fresh ? 'Fresh' : 'Mitigated'} Bullish OB ${latestBullOb.low}–${latestBullOb.high} (${latestBullOb.mitigationPct}% mit.)`
    );
  }
  if (latestBullFvg) {
    historicalEvidence.push(
      `Historical ${latestBullFvg.fresh ? 'Fresh' : 'Partially filled'} Bullish FVG ${latestBullFvg.low}–${latestBullFvg.high} (${latestBullFvg.fillPct}% fill)`
    );
  }
  if (latestBearOb) {
    historicalEvidence.push(
      `Historical ${latestBearOb.fresh ? 'Fresh' : 'Mitigated'} Bearish OB ${latestBearOb.low}–${latestBearOb.high} (${latestBearOb.mitigationPct}% mit.)`
    );
  }
  if (latestBearFvg) {
    historicalEvidence.push(
      `Historical ${latestBearFvg.fresh ? 'Fresh' : 'Partially filled'} Bearish FVG ${latestBearFvg.low}–${latestBearFvg.high} (${latestBearFvg.fillPct}% fill)`
    );
  }

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  let explanation = '';

  const hasBullZones = bullObs.length + bullFvgs.length > 0;
  const hasBearZones = bearObs.length + bearFvgs.length > 0;
  const bullBarClose = lastCandle.close > lastCandle.open;
  const bearBarClose = lastCandle.close < lastCandle.open;

  if (touchingBullZone && !touchingBearZone && zonePosition === 'DISCOUNT' && bullReaction) {
    direction = 'BULLISH';
    confirmed = true;
    bullishEvidence.push(
      `Closed bullish reaction inside Discount Bullish ${bullConfluence ? 'OB + FVG overlap' : latestBullOb ? 'Order Block' : 'Fair Value Gap'}`
    );
    if (bullConfluence) bullishEvidence.push('Bullish OB + FVG overlap confluence active');
    currentCandleEvidence.push(
      `Closed candle (${roundPrice(lastCandle.close)}) rejected Discount Bullish zone upward`
    );
    explanation = `Closed bullish rejection confirmed inside active Bullish ${
      bullConfluence ? 'OB + FVG confluence' : latestBullOb ? 'Order Block' : 'Fair Value Gap'
    } in Discount (${roundPrice(price)} < EQ ${roundPrice(eq)}).`;
  } else if (touchingBearZone && !touchingBullZone && zonePosition === 'PREMIUM' && bearReaction) {
    direction = 'BEARISH';
    confirmed = true;
    bearishEvidence.push(
      `Closed bearish rejection inside Premium Bearish ${bearConfluence ? 'OB + FVG overlap' : latestBearOb ? 'Order Block' : 'Fair Value Gap'}`
    );
    if (bearConfluence) bearishEvidence.push('Bearish OB + FVG overlap confluence active');
    currentCandleEvidence.push(
      `Closed candle (${roundPrice(lastCandle.close)}) rejected Premium Bearish zone downward`
    );
    explanation = `Closed bearish rejection confirmed inside active Bearish ${
      bearConfluence ? 'OB + FVG confluence' : latestBearOb ? 'Order Block' : 'Fair Value Gap'
    } in Premium (${roundPrice(price)} > EQ ${roundPrice(eq)}).`;
  } else if (touchingBullZone && touchingBearZone) {
    direction = 'MIXED';
    confirmed = false;
    bullishEvidence.push('Price overlapping active Bullish OB/FVG zone');
    bearishEvidence.push('Price simultaneously overlapping opposing Bearish OB/FVG zone');
    currentCandleEvidence.push(
      `Current close (${roundPrice(lastCandle.close)}) sits inside opposing Bullish and Bearish zones`
    );
    unconfirmedConditions.push('Opposing Bullish and Bearish OB/FVG zones overlap at current price');
    explanation = `Price is inside overlapping Bullish and Bearish OB/FVG zones in ${zonePosition} — direction is MIXED until closed candles resolve cleanly.`;
  } else if (touchingBullZone && (hasBearZones || !bullReaction || zonePosition !== 'DISCOUNT')) {
    const hasConflict = hasBearZones || bearBarClose;
    direction = hasConflict ? 'MIXED' : 'BULLISH';
    confirmed = false;
    bullishEvidence.push(`Price testing Bullish OB/FVG (${zonePosition}, EQ ${roundPrice(eq)})`);
    if (bearBarClose) bearishEvidence.push(`Current closed bar printed bearish (${roundPrice(lastCandle.close)})`);
    if (hasBearZones && latestBearOb) bearishEvidence.push(`Opposing Bearish OB overhead (${latestBearOb.low}–${latestBearOb.high})`);
    else if (hasBearZones && latestBearFvg) bearishEvidence.push(`Opposing Bearish FVG overhead (${latestBearFvg.low}–${latestBearFvg.high})`);
    if (zonePosition !== 'DISCOUNT') unconfirmedConditions.push('Price testing Bullish zone outside Discount (<50% EQ)');
    if (!bullReaction) unconfirmedConditions.push('Awaiting closed bullish reaction candle from zone');
    if (hasBearZones) unconfirmedConditions.push('Opposing Bearish OB/FVG supply remains unmitigated nearby');
    currentCandleEvidence.push(
      `Latest close (${roundPrice(lastCandle.close)}) is testing Bullish zone without confirmed bullish reaction`
    );
    explanation = hasConflict
      ? `Price is testing a historical Bullish OB/FVG zone, but bearish close/opposing Bearish OB-FVG supply creates MIXED evidence without confirmation.`
      : `Price is testing a Bullish OB/FVG zone, but confirmation is pending (${unconfirmedConditions.join('; ')}).`;
  } else if (touchingBearZone && (hasBullZones || !bearReaction || zonePosition !== 'PREMIUM')) {
    const hasConflict = hasBullZones || bullBarClose;
    direction = hasConflict ? 'MIXED' : 'BEARISH';
    confirmed = false;
    bearishEvidence.push(`Price testing Bearish OB/FVG (${zonePosition}, EQ ${roundPrice(eq)})`);
    if (bullBarClose) bullishEvidence.push(`Current closed bar printed bullish (${roundPrice(lastCandle.close)})`);
    if (hasBullZones && latestBullOb) bullishEvidence.push(`Opposing Bullish OB below (${latestBullOb.low}–${latestBullOb.high})`);
    else if (hasBullZones && latestBullFvg) bullishEvidence.push(`Opposing Bullish FVG below (${latestBullFvg.low}–${latestBullFvg.high})`);
    if (zonePosition !== 'PREMIUM') unconfirmedConditions.push('Price testing Bearish zone outside Premium (>50% EQ)');
    if (!bearReaction) unconfirmedConditions.push('Awaiting closed bearish rejection candle from zone');
    if (hasBullZones) unconfirmedConditions.push('Opposing Bullish OB/FVG demand remains unmitigated nearby');
    currentCandleEvidence.push(
      `Latest close (${roundPrice(lastCandle.close)}) is testing Bearish zone without confirmed bearish rejection`
    );
    explanation = hasConflict
      ? `Price is testing a historical Bearish OB/FVG zone, but bullish close/opposing Bullish OB-FVG demand creates MIXED evidence without confirmation.`
      : `Price is testing a Bearish OB/FVG zone, but confirmation is pending (${unconfirmedConditions.join('; ')}).`;
  } else if (hasBullZones && hasBearZones) {
    direction = 'MIXED';
    confirmed = false;
    bullishEvidence.push(`${bullObs.length} Bullish OB & ${bullFvgs.length} Bullish FVG active in history`);
    bearishEvidence.push(`${bearObs.length} Bearish OB & ${bearFvgs.length} Bearish FVG active in history`);
    currentCandleEvidence.push(`Current close (${roundPrice(price)}) in ${zonePosition} with no active zone reaction`);
    unconfirmedConditions.push('Historical Bullish and Bearish OB/FVG zones coexist without current candle tap');
    explanation = `Historical Bullish and Bearish OB/FVG zones both exist (${zonePosition}, EQ ${roundPrice(eq)}). Showing MIXED until price confirms a closed reaction.`;
  } else {
    direction = 'NEUTRAL';
    confirmed = false;
    currentCandleEvidence.push(`Current close (${roundPrice(price)}) in ${zonePosition} — no active OB/FVG tap`);
    unconfirmedConditions.push('No active OB/FVG retest with equilibrium alignment on current closed bar');
    explanation = `Price (${roundPrice(price)}) sits in ${zonePosition} (EQ ${roundPrice(eq)}) with no confirmed OB/FVG candle-close reaction.`;
  }

  const confirmedDirection =
    confirmed && (direction === 'BULLISH' || direction === 'BEARISH') ? direction : 'NONE';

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
    : direction === 'BULLISH' || direction === 'BEARISH'
      ? Math.round(weight * 0.45)
      : 0;

  return {
    id: 'ob_fvg',
    name: 'Order Blocks & FVG',
    enabled: true,
    direction,
    finalDirection: direction,
    confirmed,
    confirmedDirection,
    weight,
    scoreContribution,
    evidence,
    bullishEvidence,
    bearishEvidence,
    historicalEvidence,
    currentCandleEvidence,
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
