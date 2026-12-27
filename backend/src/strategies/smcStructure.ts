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
        direction: 'NEUTRAL',
        confirmed: false,
        weight,
        scoreContribution: 0,
        evidence: ['No closed candles available for SMC Market Structure analysis'],
        bullishEvidence: [],
        bearishEvidence: [],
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
        direction: 'NEUTRAL',
        confirmed: false,
        weight,
        scoreContribution: 0,
        evidence: [`Limited history (${candles.length}/25 closed candles) for swing structure confirmation`],
        bullishEvidence: [],
        bearishEvidence: [],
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
  const unconfirmedConditions: string[] = [];

  if (hh) bullishEvidence.push(`Higher High (HH) confirmed at ${roundPrice(lastSH!.price)}`);
  if (hl) bullishEvidence.push(`Higher Low (HL) confirmed at ${roundPrice(lastSL!.price)}`);
  if (bosDirection === 'BULLISH' && bosPrice !== null) {
    bullishEvidence.push(`Closed-candle Bullish BOS above ${roundPrice(bosPrice)}`);
  }
  if (chochDirection === 'BULLISH' && chochPrice !== null) {
    bullishEvidence.push(`Closed-candle Bullish CHoCH above ${roundPrice(chochPrice)}`);
  }
  if (e20 > e50 && lastCandle.close > e50) {
    bullishEvidence.push(`Trend context bullish (close ${roundPrice(lastCandle.close)} > EMA50 ${roundPrice(e50)})`);
  }

  if (lh) bearishEvidence.push(`Lower High (LH) confirmed at ${roundPrice(lastSH!.price)}`);
  if (ll) bearishEvidence.push(`Lower Low (LL) confirmed at ${roundPrice(lastSL!.price)}`);
  if (bosDirection === 'BEARISH' && bosPrice !== null) {
    bearishEvidence.push(`Closed-candle Bearish BOS below ${roundPrice(bosPrice)}`);
  }
  if (chochDirection === 'BEARISH' && chochPrice !== null) {
    bearishEvidence.push(`Closed-candle Bearish CHoCH below ${roundPrice(chochPrice)}`);
  }
  if (e20 < e50 && lastCandle.close < e50) {
    bearishEvidence.push(`Trend context bearish (close ${roundPrice(lastCandle.close)} < EMA50 ${roundPrice(e50)})`);
  }

  let direction: Direction = 'NEUTRAL';
  let regime: MarketStructureRegime = 'CONSOLIDATION';
  let confirmed = false;
  let bosChochLabel = 'NONE';
  let explanation = '';

  if (chochDirection === 'BULLISH' && bosDirection !== 'BEARISH') {
    direction = 'BULLISH';
    regime = 'BULLISH_CHOCH';
    confirmed = true;
    bosChochLabel = `BULL CHoCH @ ${roundPrice(chochPrice!)}`;
    explanation = `Closed candle broke above prior swing high ${roundPrice(chochPrice!)} following bearish structure, signalling a potential Bullish Change of Character (${swingSequence}).`;
  } else if (chochDirection === 'BEARISH' && bosDirection !== 'BULLISH') {
    direction = 'BEARISH';
    regime = 'BEARISH_CHOCH';
    confirmed = true;
    bosChochLabel = `BEAR CHoCH @ ${roundPrice(chochPrice!)}`;
    explanation = `Closed candle broke below prior swing low ${roundPrice(chochPrice!)} following bullish structure, signalling a potential Bearish Change of Character (${swingSequence}).`;
  } else if (bosDirection === 'BULLISH' && !isConsolidating) {
    direction = 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = true;
    bosChochLabel = `BULL BOS @ ${roundPrice(bosPrice!)}`;
    explanation = `Bullish Break of Structure confirmed on closed candle above ${roundPrice(bosPrice!)} with upward trend alignment (${swingSequence}).`;
  } else if (bosDirection === 'BEARISH' && !isConsolidating) {
    direction = 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = true;
    bosChochLabel = `BEAR BOS @ ${roundPrice(bosPrice!)}`;
    explanation = `Bearish Break of Structure confirmed on closed candle below ${roundPrice(bosPrice!)} with downward trend alignment (${swingSequence}).`;
  } else if (hh && hl && !isConsolidating) {
    direction = 'BULLISH';
    regime = 'BULLISH_TREND';
    confirmed = lastCandle.close > (lastSL?.price ?? 0);
    bosChochLabel = 'TREND HH/HL';
    explanation = `Higher High + Higher Low uptrend intact (${swingSequence}). Awaiting fresh BOS above ${lastSH ? roundPrice(lastSH.price) : 'swing high'} for expansion confirmation.`;
    if (!confirmed) unconfirmedConditions.push('Price below confirmed Higher Low swing');
    else unconfirmedConditions.push('No fresh BOS candle break in the last 16 closed bars');
  } else if (lh && ll && !isConsolidating) {
    direction = 'BEARISH';
    regime = 'BEARISH_TREND';
    confirmed = lastCandle.close < (lastSH?.price ?? Infinity);
    bosChochLabel = 'TREND LH/LL';
    explanation = `Lower High + Lower Low downtrend intact (${swingSequence}). Awaiting fresh BOS below ${lastSL ? roundPrice(lastSL.price) : 'swing low'} for expansion confirmation.`;
    if (!confirmed) unconfirmedConditions.push('Price above confirmed Lower High swing');
    else unconfirmedConditions.push('No fresh BOS candle break in the last 16 closed bars');
  } else {
    direction = 'NEUTRAL';
    regime = 'CONSOLIDATION';
    confirmed = false;
    bosChochLabel = isMixedSwings ? 'MIXED SWINGS' : 'RANGE / NONE';
    unconfirmedConditions.push('No confirmed closed-candle BOS or CHoCH break');
    if (isMixedSwings) unconfirmedConditions.push(`Conflicting swing sequence (${swingSequence})`);
    if (rangeCompression < 3.0) {
      unconfirmedConditions.push(`Tight 20-bar range compression (${rangeCompression.toFixed(1)}x ATR < 3.0x)`);
    }
    explanation = `Market is consolidating or displaying mixed swings (${swingSequence}, 20-bar range ${rangeCompression.toFixed(1)}x ATR). Waiting for a decisive closed-candle BOS or CHoCH.`;
  }

  const evidence: string[] = [];
  if (direction === 'BULLISH') evidence.push(...bullishEvidence);
  else if (direction === 'BEARISH') evidence.push(...bearishEvidence);
  else evidence.push(`Consolidation / neutral structure (${swingSequence}, ${rangeCompression.toFixed(1)}x ATR)`);

  if (lastSH) evidence.push(`Swing High: ${roundPrice(lastSH.price)} (${lastHighLabel ?? 'SH'})`);
  if (lastSL) evidence.push(`Swing Low: ${roundPrice(lastSL.price)} (${lastLowLabel ?? 'SL'})`);

  const scoreContribution = confirmed
    ? bosDirection !== 'NEUTRAL' || chochDirection !== 'NEUTRAL'
      ? weight
      : Math.round(weight * 0.75)
    : direction !== 'NEUTRAL'
      ? Math.round(weight * 0.35)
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
      bullishEvidence,
      bearishEvidence,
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
