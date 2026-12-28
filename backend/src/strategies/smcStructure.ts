import type {
  Candle,
  DataQualityStatus,
  Direction,
  MarketStructureRegime,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, computeEmaSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

export interface SmcAnalysisResult {
  output: StrategyOutput;
  regime: MarketStructureRegime;
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
  bosDirection: Direction;
  chochDirection: Direction;
  bosChochLabel: string;
  swingSequence: string;
}

/**
 * Strategy 1: SMC Market Structure
 * - BOS (Break of Structure) & CHoCH (Change of Character)
 * - Higher High (HH), Higher Low (HL), Lower High (LH), Lower Low (LL)
 * - Bullish / Bearish trend vs Consolidation detection
 * - Swing High & Swing Low detection
 * Strictly uses closed candles & confirmed fractals (no repainting).
 */
export function analyzeSmcStructure(
  candlesInput: Candle[],
  timeframe: Timeframe
): SmcAnalysisResult {
  // Strictly evaluate closed candles only to prevent repainting
  const candles = candlesInput.filter((c) => c.isClosed);
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 36;

  if (candles.length === 0) {
    return {
      output: {
        id: 'smc_structure',
        name: 'SMC Market Structure',
        enabled: true,
        direction: 'NEUTRAL',
        finalDirection: 'NEUTRAL',
        confirmed: false,
        confirmedDirection: 'NONE',
        weight,
        scoreContribution: 0,
        evidence: ['No closed candles available for SMC Market Structure analysis'],
        bullishEvidence: [],
        bearishEvidence: [],
        historicalEvidence: [],
        currentCandleEvidence: ['No closed candle available'],
        unconfirmedConditions: ['No closed candle data available'],
        dataQuality: 'MISSING',
        explanation: 'Waiting for closed candle history before evaluating swing structure, BOS, and CHoCH.',
        timeframe,
        signalTimestamp: nowTs,
        metrics: {
          regime: 'CONSOLIDATION',
          bosStatus: 'NONE',
          chochStatus: 'NONE',
          swingSequence: 'N/A',
          lastHighLabel: null,
          lastLowLabel: null,
          lastSwingHigh: null,
          lastSwingLow: null,
          closedCandleConfirmed: false,
        },
      },
      regime: 'CONSOLIDATION',
      lastSwingHigh: null,
      lastSwingLow: null,
      bosDirection: 'NEUTRAL',
      chochDirection: 'NEUTRAL',
      bosChochLabel: 'NONE',
      swingSequence: 'N/A',
    };
  }

  const dataQuality: DataQualityStatus = candles.length >= 30 ? 'GOOD' : 'LIMITED';

  if (candles.length < 25) {
    return {
      output: {
        id: 'smc_structure',
        name: 'SMC Market Structure',
        enabled: true,
        direction: 'NEUTRAL',
        finalDirection: 'NEUTRAL',
        confirmed: false,
        confirmedDirection: 'NONE',
        weight,
        scoreContribution: 0,
        evidence: [`Limited history (${candles.length}/25 closed candles) for swing structure confirmation`],
        bullishEvidence: [],
        bearishEvidence: [],
        historicalEvidence: [`Only ${candles.length} closed bars available in history`],
        currentCandleEvidence: [`Latest closed bar close=${roundPrice(lastCandle.close)}`],
        unconfirmedConditions: [`Requires at least 25 closed candles (have ${candles.length})`],
        dataQuality: 'LIMITED',
        explanation: 'Additional closed candles are required to confirm HH/HL/LH/LL swings without repainting.',
        timeframe,
        signalTimestamp: nowTs,
        metrics: {
          regime: 'CONSOLIDATION',
          bosStatus: 'NONE',
          chochStatus: 'NONE',
          swingSequence: 'INSUFFICIENT_DATA',
          lastHighLabel: null,
          lastLowLabel: null,
          lastSwingHigh: null,
          lastSwingLow: null,
          closedCandleConfirmed: false,
        },
      },
      regime: 'CONSOLIDATION',
      lastSwingHigh: null,
      lastSwingLow: null,
      bosDirection: 'NEUTRAL',
      chochDirection: 'NEUTRAL',
      bosChochLabel: 'NONE',
      swingSequence: 'INSUFFICIENT_DATA',
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const ema20 = computeEmaSeries(candles, 20);
  const ema50 = computeEmaSeries(candles, Math.min(50, candles.length));
  const lastIdx = candles.length - 1;
  const e20 = ema20[lastIdx];
  const e50 = ema50[lastIdx];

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
  const eqTol = currentAtr * 0.1;

  let lastHighLabel: 'HH' | 'LH' | 'EQH' | null = null;
  let lastLowLabel: 'HL' | 'LL' | 'EQL' | null = null;

  if (lastSH && prevSH) {
    if (Math.abs(lastSH.price - prevSH.price) <= eqTol) {
      lastHighLabel = 'EQH';
    } else if (lastSH.price > prevSH.price) {
      hh = true;
      lastHighLabel = 'HH';
    } else {
      lh = true;
      lastHighLabel = 'LH';
    }
  }
  if (lastSL && prevSL) {
    if (Math.abs(lastSL.price - prevSL.price) <= eqTol) {
      lastLowLabel = 'EQL';
    } else if (lastSL.price > prevSL.price) {
      hl = true;
      lastLowLabel = 'HL';
    } else {
      ll = true;
      lastLowLabel = 'LL';
    }
  }

  // Build chronological HH/HL/LH/LL tag sequence from last 4 swings
  const taggedSwings: Array<{ index: number; label: string }> = [];
  for (let i = 1; i < recentHighs.length; i++) {
    const diff = recentHighs[i].price - recentHighs[i - 1].price;
    taggedSwings.push({
      index: recentHighs[i].index,
      label: Math.abs(diff) <= eqTol ? 'EQH' : diff > 0 ? 'HH' : 'LH',
    });
  }
  for (let i = 1; i < recentLows.length; i++) {
    const diff = recentLows[i].price - recentLows[i - 1].price;
    taggedSwings.push({
      index: recentLows[i].index,
      label: Math.abs(diff) <= eqTol ? 'EQL' : diff > 0 ? 'HL' : 'LL',
    });
  }
  taggedSwings.sort((a, b) => a.index - b.index);
  const swingSequence =
    taggedSwings.length > 0 ? taggedSwings.slice(-4).map((s) => s.label).join(' → ') : 'FORMING';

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
    (rangeCompression < 3.0 || isMixedSwings) &&
    bosDirection === 'NEUTRAL' &&
    chochDirection === 'NEUTRAL';

  const bullishEvidence: string[] = [];
  const bearishEvidence: string[] = [];
  const historicalEvidence: string[] = [];
  const currentCandleEvidence: string[] = [];
  const unconfirmedConditions: string[] = [];

  if (lastSH) {
    historicalEvidence.push(`Historical Swing High ${roundPrice(lastSH.price)} (${lastHighLabel ?? 'SH'})`);
  }
  if (lastSL) {
    historicalEvidence.push(`Historical Swing Low ${roundPrice(lastSL.price)} (${lastLowLabel ?? 'SL'})`);
  }
  if (e20 > e50) {
    historicalEvidence.push(`Historical EMA20 (${roundPrice(e20)}) > EMA50 (${roundPrice(e50)}) baseline`);
  } else if (e20 < e50) {
    historicalEvidence.push(`Historical EMA20 (${roundPrice(e20)}) < EMA50 (${roundPrice(e50)}) baseline`);
  }

  const lastIsBullBar = lastCandle.close > lastCandle.open;
  const lastIsBearBar = lastCandle.close < lastCandle.open;
  currentCandleEvidence.push(
    `Latest closed bar (${roundPrice(lastCandle.open)} -> ${roundPrice(lastCandle.close)}, ${
      lastIsBullBar ? 'Bullish close' : lastIsBearBar ? 'Bearish close' : 'Doji close'
    })`
  );

  let direction: Direction = 'NEUTRAL';
  let regime: MarketStructureRegime = 'CONSOLIDATION';
  let confirmed = false;
  let bosChochLabel = 'NONE';
  let explanation = '';

  const opposingBosChoch =
    (bosDirection === 'BULLISH' && chochDirection === 'BEARISH') ||
    (bosDirection === 'BEARISH' && chochDirection === 'BULLISH');

  if (opposingBosChoch) {
    direction = 'MIXED';
    regime = 'CONSOLIDATION';
    confirmed = false;
    bosChochLabel = 'CONFLICTING BOS/CHoCH';
    bullishEvidence.push('Closed-candle bullish structure break detected');
    bearishEvidence.push('Closed-candle bearish structure break also detected in lookback window');
    currentCandleEvidence.push('Opposing structural breaks remain unresolved on current close');
    unconfirmedConditions.push('Conflicting bullish and bearish structure breaks — resolve cleanly before entry');
    explanation = `Conflicting bullish and bearish structure breaks exist (${swingSequence}). Showing MIXED until closed-candle structure resolves one side.`;
  } else if (chochDirection === 'BULLISH' && bosDirection !== 'BEARISH') {
    direction = 'BULLISH';
    regime = 'BULLISH_CHOCH';
    confirmed = true;
    bosChochLabel = `BULL CHoCH @ ${roundPrice(chochPrice!)}`;
    bullishEvidence.push(`Closed-candle Bullish CHoCH above ${roundPrice(chochPrice!)}`);
    currentCandleEvidence.push(`Current close (${roundPrice(lastCandle.close)}) confirms Bullish CHoCH reversal above prior LH`);
    explanation = `Closed candle broke above prior swing high ${roundPrice(chochPrice!)} following bearish structure (${swingSequence}), confirming a Bullish Change of Character.`;
  } else if (chochDirection === 'BEARISH' && bosDirection !== 'BULLISH') {
    direction = 'BEARISH';
    regime = 'BEARISH_CHOCH';
    confirmed = true;
    bosChochLabel = `BEAR CHoCH @ ${roundPrice(chochPrice!)}`;
    bearishEvidence.push(`Closed-candle Bearish CHoCH below ${roundPrice(chochPrice!)}`);
    currentCandleEvidence.push(`Current close (${roundPrice(lastCandle.close)}) confirms Bearish CHoCH reversal below prior HL`);
    explanation = `Closed candle broke below prior swing low ${roundPrice(chochPrice!)} following bullish structure (${swingSequence}), confirming a Bearish Change of Character.`;
  } else if (bosDirection === 'BULLISH' && !isConsolidating) {
    direction = 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = true;
    bosChochLabel = `BULL BOS @ ${roundPrice(bosPrice!)}`;
    bullishEvidence.push(`Closed-candle Bullish BOS above ${roundPrice(bosPrice!)}`);
    if (hh) bullishEvidence.push(`Higher High sequence intact (${swingSequence})`);
    currentCandleEvidence.push(`Current close (${roundPrice(lastCandle.close)}) holds Bullish BOS expansion above ${roundPrice(bosPrice!)}`);
    explanation = `Bullish Break of Structure confirmed on closed candle above ${roundPrice(bosPrice!)} with upward trend alignment (${swingSequence}).`;
  } else if (bosDirection === 'BEARISH' && !isConsolidating) {
    direction = 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = true;
    bosChochLabel = `BEAR BOS @ ${roundPrice(bosPrice!)}`;
    bearishEvidence.push(`Closed-candle Bearish BOS below ${roundPrice(bosPrice!)}`);
    if (ll) bearishEvidence.push(`Lower Low sequence intact (${swingSequence})`);
    currentCandleEvidence.push(`Current close (${roundPrice(lastCandle.close)}) holds Bearish BOS expansion below ${roundPrice(bosPrice!)}`);
    explanation = `Bearish Break of Structure confirmed on closed candle below ${roundPrice(bosPrice!)} with downward trend alignment (${swingSequence}).`;
  } else if (hh && hl && !isConsolidating) {
    const conflictsWithEmaOrClose = e20 < e50 || lastIsBearBar;
    direction = conflictsWithEmaOrClose ? 'MIXED' : 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = !conflictsWithEmaOrClose && lastCandle.close > (lastSL?.price ?? 0);
    bosChochLabel = 'TREND HH/HL';
    if (conflictsWithEmaOrClose) {
      bullishEvidence.push(`Prior HH + HL swing sequence (${swingSequence})`);
      if (e20 < e50) bearishEvidence.push(`EMA20 (${roundPrice(e20)}) remains below EMA50 (${roundPrice(e50)})`);
      if (lastIsBearBar) bearishEvidence.push(`Current closed bar printed bearish (${roundPrice(lastCandle.close)})`);
      currentCandleEvidence.push('Historical HH/HL swings conflict with bearish close/EMA without fresh BOS');
      unconfirmedConditions.push('Unresolved conflict between historical HH/HL swings and current bearish pressure');
      explanation = `Historical swings show HH/HL (${swingSequence}), but current close/EMA conflicts without a fresh Bullish BOS — marked MIXED.`;
    } else {
      bullishEvidence.push(`Higher High + Higher Low uptrend intact (${swingSequence})`);
      currentCandleEvidence.push(`Holding above HL ${lastSL ? roundPrice(lastSL.price) : ''}; awaiting fresh Bullish BOS`);
      unconfirmedConditions.push('No fresh BOS candle break in the last 16 closed bars');
      explanation = `Higher High + Higher Low uptrend intact (${swingSequence}). Awaiting fresh BOS above ${lastSH ? roundPrice(lastSH.price) : 'swing high'} for expansion confirmation.`;
    }
  } else if (lh && ll && !isConsolidating) {
    const conflictsWithEmaOrClose = e20 > e50 || lastIsBullBar;
    direction = conflictsWithEmaOrClose ? 'MIXED' : 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = !conflictsWithEmaOrClose && lastCandle.close < (lastSH?.price ?? Infinity);
    bosChochLabel = 'TREND LH/LL';
    if (conflictsWithEmaOrClose) {
      bearishEvidence.push(`Prior LH + LL swing sequence (${swingSequence})`);
      if (e20 > e50) bullishEvidence.push(`EMA20 (${roundPrice(e20)}) remains above EMA50 (${roundPrice(e50)})`);
      if (lastIsBullBar) bullishEvidence.push(`Current closed bar printed bullish (${roundPrice(lastCandle.close)})`);
      currentCandleEvidence.push('Historical LH/LL swings conflict with bullish close/EMA without fresh BOS');
      unconfirmedConditions.push('Unresolved conflict between historical LH/LL swings and current bullish pressure');
      explanation = `Historical swings show LH/LL (${swingSequence}), but current close/EMA conflicts without a fresh Bearish BOS — marked MIXED.`;
    } else {
      bearishEvidence.push(`Lower High + Lower Low downtrend intact (${swingSequence})`);
      currentCandleEvidence.push(`Holding below LH ${lastSH ? roundPrice(lastSH.price) : ''}; awaiting fresh Bearish BOS`);
      unconfirmedConditions.push('No fresh BOS candle break in the last 16 closed bars');
      explanation = `Lower High + Lower Low downtrend intact (${swingSequence}). Awaiting fresh BOS below ${lastSL ? roundPrice(lastSL.price) : 'swing low'} for expansion confirmation.`;
    }
  } else {
    direction = isMixedSwings ? 'MIXED' : 'NEUTRAL';
    regime = 'CONSOLIDATION';
    confirmed = false;
    bosChochLabel = isMixedSwings ? 'MIXED SWINGS' : 'RANGE / NONE';
    if (hh || hl) bullishEvidence.push(`Mixed swing leg contains bullish pivot (${lastHighLabel ?? lastLowLabel})`);
    if (lh || ll) bearishEvidence.push(`Mixed swing leg contains bearish pivot (${lastHighLabel ?? lastLowLabel})`);
    unconfirmedConditions.push('No confirmed closed-candle BOS or CHoCH break');
    if (isMixedSwings) unconfirmedConditions.push(`Conflicting swing sequence (${swingSequence})`);
    if (rangeCompression < 3.0) {
      unconfirmedConditions.push(`Tight 20-bar range compression (${rangeCompression.toFixed(1)}x ATR < 3.0x)`);
    }
    currentCandleEvidence.push('Current closed candle remains inside consolidation/mixed range without structural break');
    explanation = `Market is ${isMixedSwings ? 'showing mixed opposing swings' : 'consolidating'} (${swingSequence}, 20-bar range ${rangeCompression.toFixed(1)}x ATR). Waiting for a decisive closed-candle BOS or CHoCH.`;
  }

  const confirmedDirection =
    confirmed && (direction === 'BULLISH' || direction === 'BEARISH') ? direction : 'NONE';

  const evidence: string[] = [];
  if (direction === 'BULLISH') evidence.push(...bullishEvidence);
  else if (direction === 'BEARISH') evidence.push(...bearishEvidence);
  else if (direction === 'MIXED') evidence.push(...bullishEvidence, ...bearishEvidence);
  else evidence.push(`Consolidation / neutral structure (${swingSequence}, ${rangeCompression.toFixed(1)}x ATR)`);

  const scoreContribution = confirmed
    ? bosDirection !== 'NEUTRAL' || chochDirection !== 'NEUTRAL'
      ? weight
      : Math.round(weight * 0.75)
    : direction === 'BULLISH' || direction === 'BEARISH'
      ? Math.round(weight * 0.35)
      : 0;

  return {
    output: {
      id: 'smc_structure',
      name: 'SMC Market Structure',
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
        regime,
        bosStatus:
          bosDirection === 'NEUTRAL' ? 'NONE' : `${bosDirection}_BOS${bosPrice ? `_${roundPrice(bosPrice)}` : ''}`,
        chochStatus:
          chochDirection === 'NEUTRAL'
            ? 'NONE'
            : `${chochDirection}_CHOCH${chochPrice ? `_${roundPrice(chochPrice)}` : ''}`,
        bosChochLabel,
        swingSequence,
        lastHighLabel,
        lastLowLabel,
        lastSwingHigh: lastSH ? roundPrice(lastSH.price) : null,
        lastSwingLow: lastSL ? roundPrice(lastSL.price) : null,
        bosDirection,
        chochDirection,
        rangeAtrRatio: Number(rangeCompression.toFixed(2)),
        closedCandleConfirmed: confirmed,
      },
    },
    regime,
    lastSwingHigh: lastSH?.price ?? null,
    lastSwingLow: lastSL?.price ?? null,
    bosDirection,
    chochDirection,
    bosChochLabel,
    swingSequence,
  };
}
