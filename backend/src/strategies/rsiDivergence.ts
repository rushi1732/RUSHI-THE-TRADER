import type { Candle, DataQualityStatus, Direction, StrategyOutput, Timeframe } from '../../../shared/types.js';
import { computeRsiSeries, detectConfirmedSwings, roundPrice, type SwingPoint } from './indicators.js';

const RSI_PERIOD = 14;
const RSI_OVERBOUGHT = 70;
const RSI_MIDPOINT = 50;
const RSI_OVERSOLD = 30;

interface DetectedDivergence {
  direction: 'BULLISH' | 'BEARISH';
  kind: 'REGULAR' | 'HIDDEN';
  typeCode: 'REGULAR_BULLISH' | 'HIDDEN_BULLISH' | 'REGULAR_BEARISH' | 'HIDDEN_BEARISH';
  p1: SwingPoint;
  p2: SwingPoint;
  r1: number;
  r2: number;
  r1Index: number;
  r2Index: number;
  confirmed: boolean;
  invalidated: boolean;
  invalidationReason: string | null;
  unconfirmedReasons: string[];
  ageBars: number;
}

/**
 * Finds confirmed non-repainting local RSI(14) swing highs/lows (`left=2, right=2`)
 * strictly inside closed bars so no future candle is ever used.
 */
function detectConfirmedRsiSwings(rsi: number[], left = 2, right = 2): {
  highIndices: number[];
  lowIndices: number[];
} {
  const highIndices: number[] = [];
  const lowIndices: number[] = [];
  for (let i = RSI_PERIOD + left; i < rsi.length - right; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (rsi[j] >= rsi[i]) isHigh = false;
      if (rsi[j] <= rsi[i]) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highIndices.push(i);
    if (isLow) lowIndices.push(i);
  }
  return { highIndices, lowIndices };
}

/**
 * Resolves the confirmed RSI swing value associated with a confirmed price swing pivot
 * (within +-2 closed bars and confirmed before/by the current closed bar).
 */
function pickRsiAtPivot(
  pivot: SwingPoint,
  rsi: number[],
  rsiSwingIndices: number[],
  isHigh: boolean
): { value: number; index: number; isSwingPivot: boolean } {
  let bestIdx: number | null = null;
  let bestVal = rsi[pivot.index];
  for (const idx of rsiSwingIndices) {
    if (Math.abs(idx - pivot.index) <= 2 && idx + 2 < rsi.length) {
      if (
        bestIdx === null ||
        (isHigh ? rsi[idx] > bestVal : rsi[idx] < bestVal)
      ) {
        bestIdx = idx;
        bestVal = rsi[idx];
      }
    }
  }
  if (bestIdx !== null) {
    return { value: bestVal, index: bestIdx, isSwingPivot: true };
  }
  return { value: rsi[pivot.index], index: pivot.index, isSwingPivot: false };
}

function classifyRsiZone(rsiVal: number): string {
  if (rsiVal >= RSI_OVERBOUGHT) return 'OVERBOUGHT (>=70)';
  if (rsiVal > RSI_MIDPOINT) return 'ABOVE MIDPOINT (>50)';
  if (rsiVal === RSI_MIDPOINT) return 'MIDPOINT (50)';
  if (rsiVal <= RSI_OVERSOLD) return 'OVERSOLD (<=30)';
  return 'BELOW MIDPOINT (<50)';
}

function evaluateCandidateDivergence(params: {
  candles: Candle[];
  rsi: number[];
  rsiHighs: number[];
  rsiLows: number[];
  priceSwings: { highs: SwingPoint[]; lows: SwingPoint[] };
}): { bull: DetectedDivergence | null; bear: DetectedDivergence | null } {
  const { candles, rsi, rsiHighs, rsiLows, priceSwings } = params;
  const lastCandle = candles[candles.length - 1];
  const barRange = Math.max(lastCandle.high - lastCandle.low, 1e-6);
  const closePos = (lastCandle.close - lastCandle.low) / barRange;
  const currentRsi = rsi[rsi.length - 1];

  let bull: DetectedDivergence | null = null;
  const lows = priceSwings.lows;
  // Scan recent confirmed low pairs (newest first) for Regular or Hidden Bullish Divergence
  for (let idx = lows.length - 1; idx >= 1 && idx >= lows.length - 3; idx--) {
    const p2 = lows[idx];
    const p1 = lows[idx - 1];
    if (p1.index < RSI_PERIOD || p2.index - p1.index < 3) continue;
    const ageBars = candles.length - 1 - p2.confirmedAtIndex;
    if (ageBars < 0 || ageBars > 18) continue;

    const rsi1 = pickRsiAtPivot(p1, rsi, rsiLows, false);
    const rsi2 = pickRsiAtPivot(p2, rsi, rsiLows, false);

    let kind: 'REGULAR' | 'HIDDEN' | null = null;
    if (p2.price < p1.price && rsi2.value > rsi1.value + 1.2 && rsi1.value <= 50) {
      kind = 'REGULAR';
    } else if (p2.price > p1.price && rsi2.value < rsi1.value - 1.2 && rsi2.value <= 55) {
      kind = 'HIDDEN';
    }
    if (!kind) continue;

    // Check closed-candle invalidation after swing p2 formed
    let invalidated = false;
    let invalidationReason: string | null = null;
    for (let k = p2.confirmedAtIndex + 1; k < candles.length; k++) {
      if (candles[k].close < p2.price) {
        invalidated = true;
        invalidationReason = `Closed candle (${roundPrice(candles[k].close)}) broke below bullish divergence low ${roundPrice(p2.price)}`;
        break;
      }
      if (kind === 'REGULAR' && rsi[k] < rsi2.value - 4) {
        invalidated = true;
        invalidationReason = `RSI momentum fell (${rsi[k].toFixed(1)}) below divergence pivot RSI (${rsi2.value.toFixed(1)})`;
        break;
      }
    }

    const bullCloseHold =
      lastCandle.close > p2.price &&
      (lastCandle.close > lastCandle.open || closePos >= 0.48) &&
      currentRsi >= rsi2.value - 1.5;

    const unconfirmedReasons: string[] = [];
    if (invalidated && invalidationReason) {
      unconfirmedReasons.push(invalidationReason);
    } else if (!bullCloseHold) {
      unconfirmedReasons.push('Awaiting bullish closed-candle bounce & RSI hold above pivot');
    }

    bull = {
      direction: 'BULLISH',
      kind,
      typeCode: kind === 'REGULAR' ? 'REGULAR_BULLISH' : 'HIDDEN_BULLISH',
      p1,
      p2,
      r1: rsi1.value,
      r2: rsi2.value,
      r1Index: rsi1.index,
      r2Index: rsi2.index,
      confirmed: !invalidated && bullCloseHold,
      invalidated,
      invalidationReason,
      unconfirmedReasons,
      ageBars,
    };
    break;
  }

  let bear: DetectedDivergence | null = null;
  const highs = priceSwings.highs;
  for (let idx = highs.length - 1; idx >= 1 && idx >= highs.length - 3; idx--) {
    const p2 = highs[idx];
    const p1 = highs[idx - 1];
    if (p1.index < RSI_PERIOD || p2.index - p1.index < 3) continue;
    const ageBars = candles.length - 1 - p2.confirmedAtIndex;
    if (ageBars < 0 || ageBars > 18) continue;

    const rsi1 = pickRsiAtPivot(p1, rsi, rsiHighs, true);
    const rsi2 = pickRsiAtPivot(p2, rsi, rsiHighs, true);

    let kind: 'REGULAR' | 'HIDDEN' | null = null;
    if (p2.price > p1.price && rsi2.value < rsi1.value - 1.2 && rsi1.value >= 50) {
      kind = 'REGULAR';
    } else if (p2.price < p1.price && rsi2.value > rsi1.value + 1.2 && rsi2.value >= 45) {
      kind = 'HIDDEN';
    }
    if (!kind) continue;

    let invalidated = false;
    let invalidationReason: string | null = null;
    for (let k = p2.confirmedAtIndex + 1; k < candles.length; k++) {
      if (candles[k].close > p2.price) {
        invalidated = true;
        invalidationReason = `Closed candle (${roundPrice(candles[k].close)}) broke above bearish divergence high ${roundPrice(p2.price)}`;
        break;
      }
      if (kind === 'REGULAR' && rsi[k] > rsi2.value + 4) {
        invalidated = true;
        invalidationReason = `RSI momentum rose (${rsi[k].toFixed(1)}) above divergence pivot RSI (${rsi2.value.toFixed(1)})`;
        break;
      }
    }

    const bearCloseHold =
      lastCandle.close < p2.price &&
      (lastCandle.close < lastCandle.open || closePos <= 0.52) &&
      currentRsi <= rsi2.value + 1.5;

    const unconfirmedReasons: string[] = [];
    if (invalidated && invalidationReason) {
      unconfirmedReasons.push(invalidationReason);
    } else if (!bearCloseHold) {
      unconfirmedReasons.push('Awaiting bearish closed-candle rejection & RSI hold below pivot');
    }

    bear = {
      direction: 'BEARISH',
      kind,
      typeCode: kind === 'REGULAR' ? 'REGULAR_BEARISH' : 'HIDDEN_BEARISH',
      p1,
      p2,
      r1: rsi1.value,
      r2: rsi2.value,
      r1Index: rsi1.index,
      r2Index: rsi2.index,
      confirmed: !invalidated && bearCloseHold,
      invalidated,
      invalidationReason,
      unconfirmedReasons,
      ageBars,
    };
    break;
  }

  return { bull, bear };
}

/**
 * Strategy 3: RSI(14) Divergence
 * - Period: 14, Source: Close, closed-candles only (zero repainting)
 * - Reference Levels: 70 (Overbought), 50 (Midpoint), 30 (Oversold) — never triggers trades on OB/OS alone
 * - Detects Regular Bullish, Regular Bearish, Hidden Bullish, and Hidden Bearish Divergences
 * - Confirmed price swing highs/lows & RSI swing highs/lows + divergence invalidation checks
 */
export function analyzeRsiDivergence(candlesInput: Candle[], timeframe: Timeframe): StrategyOutput {
  const candles = candlesInput.filter((c) => c.isClosed);
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 30;

  if (candles.length === 0) {
    return {
      id: 'rsi_divergence',
      name: 'RSI(14) DIVERGENCE',
      enabled: true,
      direction: 'NEUTRAL',
      finalDirection: 'NEUTRAL',
      confirmed: false,
      confirmedDirection: 'NONE',
      weight,
      scoreContribution: 0,
      evidence: ['No closed candles available for RSI(14) divergence calculation'],
      bullishEvidence: [],
      bearishEvidence: [],
      historicalEvidence: [],
      currentCandleEvidence: ['No closed candle available'],
      unconfirmedConditions: ['No closed candle data available'],
      dataQuality: 'MISSING',
      explanation: 'Waiting for closed candle data to compute RSI(14) close values and swing divergences.',
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        rsi14: null,
        rsiPeriod: RSI_PERIOD,
        rsiSource: 'CLOSE',
        overboughtRef: RSI_OVERBOUGHT,
        midpointRef: RSI_MIDPOINT,
        oversoldRef: RSI_OVERSOLD,
        rsiZone: 'NO DATA',
        divergenceKind: 'NONE',
        divergenceClass: 'NONE',
        divergenceType: 'NONE',
        divergenceStatus: 'NONE',
        invalidated: false,
        invalidationReason: null,
        priceSwings: 'N/A',
        rsiSwings: 'N/A',
        closedCandleConfirmed: false,
      },
    };
  }

  const dataQuality: DataQualityStatus = candles.length >= 30 ? 'GOOD' : 'LIMITED';

  if (candles.length < 25) {
    const partialRsi = computeRsiSeries(candles, RSI_PERIOD);
    const val = Number(partialRsi[partialRsi.length - 1].toFixed(2));
    return {
      id: 'rsi_divergence',
      name: 'RSI(14) DIVERGENCE',
      enabled: true,
      direction: 'NEUTRAL',
      finalDirection: 'NEUTRAL',
      confirmed: false,
      confirmedDirection: 'NONE',
      weight,
      scoreContribution: 0,
      evidence: [`Limited history (${candles.length}/25 closed candles) for RSI(14) divergence; RSI=${val.toFixed(1)}`],
      bullishEvidence: [],
      bearishEvidence: [],
      historicalEvidence: [`Only ${candles.length} closed bars available in history`],
      currentCandleEvidence: [`Latest RSI(14)=${val.toFixed(1)} (${classifyRsiZone(val)})`],
      unconfirmedConditions: [`Requires at least 25 closed candles (have ${candles.length})`],
      dataQuality: 'LIMITED',
      explanation: `Additional closed candles are required to detect confirmed price and RSI(14) swing divergences.`,
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        rsi14: val,
        rsiPeriod: RSI_PERIOD,
        rsiSource: 'CLOSE',
        overboughtRef: RSI_OVERBOUGHT,
        midpointRef: RSI_MIDPOINT,
        oversoldRef: RSI_OVERSOLD,
        rsiZone: classifyRsiZone(val),
        divergenceKind: 'NONE',
        divergenceClass: 'NONE',
        divergenceType: 'NONE',
        divergenceStatus: 'NONE',
        invalidated: false,
        invalidationReason: null,
        priceSwings: 'INSUFFICIENT_DATA',
        rsiSwings: 'INSUFFICIENT_DATA',
        closedCandleConfirmed: false,
      },
    };
  }

  const rsi = computeRsiSeries(candles, RSI_PERIOD);
  const currentRsi = Number(rsi[rsi.length - 1].toFixed(2));
  const rsiZone = classifyRsiZone(currentRsi);
  const priceSwings = detectConfirmedSwings(candles, 2, 2);
  const { highIndices: rsiHighs, lowIndices: rsiLows } = detectConfirmedRsiSwings(rsi, 2, 2);

  const { bull, bear } = evaluateCandidateDivergence({
    candles,
    rsi,
    rsiHighs,
    rsiLows,
    priceSwings,
  });

  const bullishEvidence: string[] = [];
  const bearishEvidence: string[] = [];
  const historicalEvidence: string[] = [];
  const currentCandleEvidence: string[] = [];
  const unconfirmedConditions: string[] = [];

  currentCandleEvidence.push(
    `Latest closed bar RSI(14)=${currentRsi.toFixed(1)} (${rsiZone}; refs 70/50/30)`
  );
  if (lastCandle.close > lastCandle.open) {
    currentCandleEvidence.push(`Latest bar closed bullish (${roundPrice(lastCandle.open)} -> ${roundPrice(lastCandle.close)})`);
  } else if (lastCandle.close < lastCandle.open) {
    currentCandleEvidence.push(`Latest bar closed bearish (${roundPrice(lastCandle.open)} -> ${roundPrice(lastCandle.close)})`);
  }

  if (bull) {
    const pCmp = bull.kind === 'REGULAR' ? 'LL' : 'HL';
    const rCmp = bull.kind === 'REGULAR' ? 'HL' : 'LL';
    historicalEvidence.push(
      `Historical Bullish Pivots: Price ${pCmp} (${roundPrice(bull.p1.price)} → ${roundPrice(bull.p2.price)}) vs RSI ${rCmp} (${bull.r1.toFixed(1)} → ${bull.r2.toFixed(1)})`
    );
    if (bull.invalidated && bull.invalidationReason) {
      historicalEvidence.push(`Invalidated Bullish Divergence: ${bull.invalidationReason}`);
    } else {
      bullishEvidence.push(
        `${bull.kind === 'REGULAR' ? 'Regular' : 'Hidden'} Bullish Divergence: Price ${pCmp} (${roundPrice(bull.p1.price)} → ${roundPrice(bull.p2.price)}) vs RSI ${rCmp} (${bull.r1.toFixed(1)} → ${bull.r2.toFixed(1)})`
      );
      if (bull.confirmed) {
        bullishEvidence.push('Closed-candle bullish reversal bounce & RSI hold confirmed');
      }
    }
  }

  if (bear) {
    const pCmp = bear.kind === 'REGULAR' ? 'HH' : 'LH';
    const rCmp = bear.kind === 'REGULAR' ? 'LH' : 'HH';
    historicalEvidence.push(
      `Historical Bearish Pivots: Price ${pCmp} (${roundPrice(bear.p1.price)} → ${roundPrice(bear.p2.price)}) vs RSI ${rCmp} (${bear.r1.toFixed(1)} → ${bear.r2.toFixed(1)})`
    );
    if (bear.invalidated && bear.invalidationReason) {
      historicalEvidence.push(`Invalidated Bearish Divergence: ${bear.invalidationReason}`);
    } else {
      bearishEvidence.push(
        `${bear.kind === 'REGULAR' ? 'Regular' : 'Hidden'} Bearish Divergence: Price ${pCmp} (${roundPrice(bear.p1.price)} → ${roundPrice(bear.p2.price)}) vs RSI ${rCmp} (${bear.r1.toFixed(1)} → ${bear.r2.toFixed(1)})`
      );
      if (bear.confirmed) {
        bearishEvidence.push('Closed-candle bearish rejection & RSI hold confirmed');
      }
    }
  }

  // Detect conflicting simultaneous active (non-invalidated) bullish & bearish divergences
  const activeConflict = Boolean(bull && !bull.invalidated && bear && !bear.invalidated);

  // Pick newest non-invalidated divergence (or fall back to reporting most recent invalidated setup)
  let selected: DetectedDivergence | null = null;
  if (bull && bear) {
    if (!bull.invalidated && bear.invalidated) selected = bull;
    else if (!bear.invalidated && bull.invalidated) selected = bear;
    else if (bull.p2.index >= bear.p2.index) selected = bull;
    else selected = bear;
  } else {
    selected = bull || bear;
  }

  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  let divergenceKind = 'NONE';
  let divergenceClass = 'NONE';
  let divergenceType = 'NONE';
  let divergenceStatus = 'NONE';
  let invalidated = false;
  let invalidationReason: string | null = null;
  let priceSwingStr = 'N/A';
  let rsiSwingStr = 'N/A';
  let explanation = '';

  const lastP2Low = priceSwings.lows.slice(-2);
  const lastP2High = priceSwings.highs.slice(-2);

  if (activeConflict && bull && bear) {
    direction = 'MIXED';
    confirmed = false;
    divergenceKind = 'MIXED';
    divergenceClass = 'CONFLICT';
    divergenceType = 'NONE';
    divergenceStatus = 'MIXED DIV CONFLICT';
    priceSwingStr = `${roundPrice(bull.p2.price)} (L) / ${roundPrice(bear.p2.price)} (H)`;
    rsiSwingStr = `${bull.r2.toFixed(1)} / ${bear.r2.toFixed(1)}`;
    unconfirmedConditions.push('Opposing active Bullish and Bearish RSI(14) divergences exist simultaneously');
    currentCandleEvidence.push('Conflicting divergences remain unresolved on current closed candle');
    explanation = `Conflicting Bullish and Bearish RSI(14) divergences are active simultaneously (RSI=${currentRsi.toFixed(1)}). Marked MIXED until closed candles resolve one direction.`;
  } else if (selected && !selected.invalidated) {
    direction = selected.direction;
    confirmed = selected.confirmed;
    divergenceKind = selected.direction;
    divergenceClass = selected.kind;
    divergenceType = selected.typeCode;

    const shortKind = selected.kind === 'REGULAR' ? 'REG' : 'HID';
    const shortDir = selected.direction === 'BULLISH' ? 'BULL' : 'BEAR';
    divergenceStatus = `${shortKind} ${shortDir} ${confirmed ? 'CONF' : 'PEND'}`;

    const pTag =
      selected.direction === 'BULLISH'
        ? selected.kind === 'REGULAR'
          ? 'LL'
          : 'HL'
        : selected.kind === 'REGULAR'
          ? 'HH'
          : 'LH';
    const rTag =
      selected.direction === 'BULLISH'
        ? selected.kind === 'REGULAR'
          ? 'HL'
          : 'LL'
        : selected.kind === 'REGULAR'
          ? 'LH'
          : 'HH';
    priceSwingStr = `${roundPrice(selected.p1.price)} → ${roundPrice(selected.p2.price)} (${pTag})`;
    rsiSwingStr = `${selected.r1.toFixed(1)} → ${selected.r2.toFixed(1)} (${rTag})`;

    if (!confirmed) {
      unconfirmedConditions.push(...selected.unconfirmedReasons);
      currentCandleEvidence.push(`Divergence pending closed-candle bounce/rejection hold`);
    } else {
      currentCandleEvidence.push(
        `Closed candle confirmed ${selected.kind.toLowerCase()} ${selected.direction.toLowerCase()} divergence hold`
      );
    }

    explanation = confirmed
      ? `Confirmed ${selected.kind === 'REGULAR' ? 'Regular' : 'Hidden'} ${selected.direction === 'BULLISH' ? 'Bullish' : 'Bearish'} RSI(14) Divergence (${priceSwingStr} vs RSI ${rsiSwingStr}; RSI=${currentRsi.toFixed(1)}).`
      : `${selected.kind === 'REGULAR' ? 'Regular' : 'Hidden'} ${selected.direction === 'BULLISH' ? 'Bullish' : 'Bearish'} RSI(14) Divergence detected (${priceSwingStr} vs RSI ${rsiSwingStr}), awaiting closed-candle hold (RSI=${currentRsi.toFixed(1)}).`;
  } else if (selected && selected.invalidated) {
    direction = 'NEUTRAL';
    confirmed = false;
    invalidated = true;
    invalidationReason = selected.invalidationReason;
    divergenceKind = 'NONE';
    divergenceClass = selected.kind;
    divergenceType = 'NONE';
    divergenceStatus = selected.direction === 'BULLISH' ? 'INVALIDATED BULL' : 'INVALIDATED BEAR';
    priceSwingStr = `${roundPrice(selected.p1.price)} → ${roundPrice(selected.p2.price)}`;
    rsiSwingStr = `${selected.r1.toFixed(1)} → ${selected.r2.toFixed(1)}`;
    unconfirmedConditions.push(invalidationReason || 'Recent divergence invalidated on closed candle');
    currentCandleEvidence.push(invalidationReason || 'Divergence invalidated by closed price/RSI action');
    explanation = `Prior ${selected.kind.toLowerCase()} ${selected.direction.toLowerCase()} RSI(14) divergence was invalidated: ${invalidationReason}. Current RSI(14)=${currentRsi.toFixed(1)} (${rsiZone}).`;
  } else {
    unconfirmedConditions.push('No confirmed Regular or Hidden RSI(14) divergence on closed swing pivots');
    if (lastP2High.length === 2) {
      const [h1, h2] = lastP2High;
      priceSwingStr = `${roundPrice(h1.price)} → ${roundPrice(h2.price)} (SH)`;
      rsiSwingStr = `${rsi[h1.index].toFixed(1)} → ${rsi[h2.index].toFixed(1)}`;
      historicalEvidence.push(`Historical swing highs: ${priceSwingStr} (RSI ${rsiSwingStr})`);
    } else if (lastP2Low.length === 2) {
      const [l1, l2] = lastP2Low;
      priceSwingStr = `${roundPrice(l1.price)} → ${roundPrice(l2.price)} (SL)`;
      rsiSwingStr = `${rsi[l1.index].toFixed(1)} → ${rsi[l2.index].toFixed(1)}`;
      historicalEvidence.push(`Historical swing lows: ${priceSwingStr} (RSI ${rsiSwingStr})`);
    }
    explanation = `RSI(14)=${currentRsi.toFixed(1)} (${rsiZone}; refs 70/50/30). No active Regular or Hidden divergence; OB/OS levels alone do not generate entry signals.`;
  }

  const confirmedDirection =
    confirmed && (direction === 'BULLISH' || direction === 'BEARISH') ? direction : 'NONE';

  const evidence: string[] = [];
  evidence.push(`RSI(14) Close: ${currentRsi.toFixed(1)} (${rsiZone}) · Refs: 70 OB / 50 Mid / 30 OS`);
  if (direction === 'BULLISH') evidence.push(...bullishEvidence);
  else if (direction === 'BEARISH') evidence.push(...bearishEvidence);
  else if (direction === 'MIXED') evidence.push(...bullishEvidence, ...bearishEvidence);
  else if (invalidationReason) evidence.push(`Invalidated: ${invalidationReason}`);
  else evidence.push('No confirmed RSI(14) Regular or Hidden swing divergence active');

  const scoreContribution = confirmed
    ? divergenceClass === 'REGULAR'
      ? weight
      : Math.round(weight * 0.85)
    : direction === 'BULLISH' || direction === 'BEARISH'
      ? Math.round(weight * 0.4)
      : 0;

  return {
    id: 'rsi_divergence',
    name: 'RSI(14) DIVERGENCE',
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
      rsi14: currentRsi,
      rsiPeriod: RSI_PERIOD,
      rsiSource: 'CLOSE',
      overboughtRef: RSI_OVERBOUGHT,
      midpointRef: RSI_MIDPOINT,
      oversoldRef: RSI_OVERSOLD,
      rsiZone,
      divergenceKind,
      divergenceClass,
      divergenceType,
      divergenceStatus,
      invalidated,
      invalidationReason,
      priceSwings: priceSwingStr,
      rsiSwings: rsiSwingStr,
      closedCandleConfirmed: confirmed,
    },
  };
}
