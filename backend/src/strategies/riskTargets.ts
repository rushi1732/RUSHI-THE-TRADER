import {
  FIXED_TRADE_PIPS,
  type AssetSymbol,
  type Candle,
  type Direction,
  type LiquidityCluster,
  type StrategyOutput,
  type Timeframe,
} from '../../../shared/types.js';
import { getInstrumentPipSpec } from '../config/env.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

export interface RiskTargetInput {
  symbol: AssetSymbol;
  candles: Candle[];
  ltfCandles?: Candle[];
  microCandles?: Candle[];
  timeframe: Timeframe;
  candidateDirection: Direction;
  accountBalanceUsd: number;
  maxRiskUsd: number;
  riskPerTradePct: number;
  maxRiskPct: number;
  spread: number;
  slippage?: number;
  pipSize?: number;
  invalidationHint: number | null;
  entryZoneHint: { low: number; high: number } | null;
  opposingClusters: LiquidityCluster[];
}

/**
 * Strategy 6: Max 150-Pip Structural SL & 2R/3R/4R Multi-Target Engine
 * Hard Invariants:
 * - Stop Loss: structural invalidation + buffer capped strictly at <= 150 pips (1R, NEVER > 150 pips)
 * - TP1: 2R (up to 300 pips)
 * - TP2: 3R (up to 450 pips)
 * - TP3: 4R (up to 600 pips)
 *
 * Strict Structural Compatibility Gate:
 * - Rejects the setup if required structural SL exceeds 150 pips max
 *   or is mismatched to current volatility / friction.
 */
export function analyzeRiskTargets(input: RiskTargetInput): StrategyOutput {
  const { symbol, candles, ltfCandles, microCandles, timeframe, candidateDirection, accountBalanceUsd } = input;
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 10;
  const pipSize =
    input.pipSize && input.pipSize > 0 ? input.pipSize : getInstrumentPipSpec(symbol).pipSize;
  const slippage =
    input.slippage !== undefined ? input.slippage : symbol === 'XAUUSD' ? 0.15 : 4.0;

  if (candles.length < 20 || candidateDirection === 'NEUTRAL') {
    return {
      id: 'risk_targets',
      name: 'Multi-Target Risk-to-Reward',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Awaiting clear directional setup before computing <=150p SL & 2R/3R/4R levels'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        pipSize,
        slPips: FIXED_TRADE_PIPS.SL,
        tp1Pips: FIXED_TRADE_PIPS.TP1,
        tp2Pips: FIXED_TRADE_PIPS.TP2,
        tp3Pips: FIXED_TRADE_PIPS.TP3,
        rrTp1: null,
        rrTp2: null,
        rrTp3: null,
        riskPct: 0,
        fixedSlCompatible: false,
      },
      zones: { entryPlan: null },
    };
  }

  const atrSeries = computeAtrSeries(candles, 14);
  const atr = Math.max(atrSeries[atrSeries.length - 1] || 1, 1e-6);
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);
  const ltfSwings =
    ltfCandles && ltfCandles.length >= 15
      ? detectConfirmedSwings(ltfCandles, 2, 2)
      : { highs: [], lows: [] };
  const microSwings =
    microCandles && microCandles.length >= 15
      ? detectConfirmedSwings(microCandles, 2, 2)
      : { highs: [], lows: [] };
  const close = lastCandle.close;
  const safeSpread = Number.isFinite(input.spread) && input.spread >= 0 ? input.spread : symbol === 'XAUUSD' ? 0.35 : 4.0;
  const safeSlippage = Number.isFinite(slippage) && slippage >= 0 ? slippage : symbol === 'XAUUSD' ? 0.15 : 4.0;
  const side: 'BUY' | 'SELL' = candidateDirection === 'BULLISH' ? 'BUY' : 'SELL';
  const entry = roundPrice(side === 'BUY' ? close + safeSpread * 0.5 : close - safeSpread * 0.5);

  const maxSlPips = FIXED_TRADE_PIPS.SL; // Hard ceiling: 150 pips MAX
  const minSlPips = symbol === 'XAUUSD' ? 60 : 50;
  const maxSlDist = maxSlPips * pipSize;
  const slBuffer = Math.max(safeSpread * 0.5 + safeSlippage * 0.5, 4 * pipSize);
  const dirSign = side === 'BUY' ? 1 : -1;

  // Determine structural technical invalidation level
  // Honor explicit invalidationHint only when it lies >= 10 pips on the protective side of entry;
  // otherwise discover true structural swing protection inside <= 150p cap.
  let structuralInvalidation: number | null = null;
  if (
    input.invalidationHint !== null &&
    ((side === 'BUY' && entry - input.invalidationHint >= 10 * pipSize) ||
      (side === 'SELL' && input.invalidationHint - entry >= 10 * pipSize))
  ) {
    structuralInvalidation = roundPrice(input.invalidationHint);
  }

  if (structuralInvalidation === null) {
    const rawCandidates: number[] = [];
    if (side === 'BUY') {
      for (const s of lows.slice(-8)) {
        if (s.price < entry) rawCandidates.push(s.price);
      }
      for (const s of ltfSwings.lows.slice(-6)) {
        if (s.price < entry) rawCandidates.push(s.price);
      }
      if (input.entryZoneHint && input.entryZoneHint.low < entry) {
        rawCandidates.push(input.entryZoneHint.low);
      }
      const localMin18 = Math.min(...candles.slice(-18).map((c) => c.low));
      if (localMin18 < entry) rawCandidates.push(localMin18);
      const localMin10 = Math.min(...candles.slice(-10).map((c) => c.low));
      if (localMin10 < entry) rawCandidates.push(localMin10);
      const localMin5 = Math.min(...candles.slice(-5).map((c) => c.low));
      if (localMin5 < entry) rawCandidates.push(localMin5);
      if (ltfCandles && ltfCandles.length >= 6) {
        const ltfMin24 = Math.min(...ltfCandles.slice(-24).map((c) => c.low));
        if (ltfMin24 < entry) rawCandidates.push(ltfMin24);
        const ltfMin12 = Math.min(...ltfCandles.slice(-12).map((c) => c.low));
        if (ltfMin12 < entry) rawCandidates.push(ltfMin12);
      }
      if (microCandles && microCandles.length >= 8 && rawCandidates.length === 0) {
        const microMin = Math.min(...microCandles.slice(-20).map((c) => c.low));
        if (microMin < entry) rawCandidates.push(microMin);
      }

      const meaningful = rawCandidates.filter((c) => entry - c >= Math.max(atr * 0.45, 20 * pipSize));
      const pool = meaningful.length > 0 ? meaningful : rawCandidates.filter((c) => entry - c >= 10 * pipSize);
      const finalPool = pool.length > 0 ? pool : rawCandidates;
      const withinCap = finalPool.filter((c) => entry - c + slBuffer <= maxSlDist);
      structuralInvalidation =
        withinCap.length > 0
          ? roundPrice(Math.min(...withinCap)) // widest structural protection inside <= 150p cap
          : finalPool.length > 0
            ? roundPrice(Math.max(...finalPool)) // closest structural invalidation for rejection reason
            : null;
    } else {
      for (const s of highs.slice(-8)) {
        if (s.price > entry) rawCandidates.push(s.price);
      }
      for (const s of ltfSwings.highs.slice(-6)) {
        if (s.price > entry) rawCandidates.push(s.price);
      }
      if (input.entryZoneHint && input.entryZoneHint.high > entry) {
        rawCandidates.push(input.entryZoneHint.high);
      }
      const localMax18 = Math.max(...candles.slice(-18).map((c) => c.high));
      if (localMax18 > entry) rawCandidates.push(localMax18);
      const localMax10 = Math.max(...candles.slice(-10).map((c) => c.high));
      if (localMax10 > entry) rawCandidates.push(localMax10);
      const localMax5 = Math.max(...candles.slice(-5).map((c) => c.high));
      if (localMax5 > entry) rawCandidates.push(localMax5);
      if (ltfCandles && ltfCandles.length >= 6) {
        const ltfMax24 = Math.max(...ltfCandles.slice(-24).map((c) => c.high));
        if (ltfMax24 > entry) rawCandidates.push(ltfMax24);
        const ltfMax12 = Math.max(...ltfCandles.slice(-12).map((c) => c.high));
        if (ltfMax12 > entry) rawCandidates.push(ltfMax12);
      }
      if (microCandles && microCandles.length >= 8 && rawCandidates.length === 0) {
        const microMax = Math.max(...microCandles.slice(-20).map((c) => c.high));
        if (microMax > entry) rawCandidates.push(microMax);
      }

      const meaningful = rawCandidates.filter((c) => c - entry >= Math.max(atr * 0.45, 20 * pipSize));
      const pool = meaningful.length > 0 ? meaningful : rawCandidates.filter((c) => c - entry >= 10 * pipSize);
      const finalPool = pool.length > 0 ? pool : rawCandidates;
      const withinCap = finalPool.filter((c) => c - entry + slBuffer <= maxSlDist);
      structuralInvalidation =
        withinCap.length > 0
          ? roundPrice(Math.max(...withinCap)) // widest structural protection inside <= 150p cap
          : finalPool.length > 0
            ? roundPrice(Math.min(...finalPool))
            : null;
    }
  }

  const friction = safeSpread + safeSlippage;
  let slCoversInvalidation = false;
  let incompatibilityReason = '';
  let slPips: number = maxSlPips;

  if (structuralInvalidation === null) {
    incompatibilityReason = 'No valid structural invalidation level found on opposing side of entry';
  } else {
    const invDist = Math.abs(entry - structuralInvalidation);
    const neededPips = Math.ceil((invDist + slBuffer) / pipSize);
    const minAtrPips = Math.ceil((atr * 0.85) / pipSize);
    if (neededPips > maxSlPips) {
      incompatibilityReason = `Structural invalidation (${structuralInvalidation}) needs ${neededPips}p > ${maxSlPips}p max SL cap; setup rejected`;
    } else if (minAtrPips > maxSlPips) {
      incompatibilityReason = `Minimum ATR stop (${minAtrPips}p) exceeds ${maxSlPips}p max SL cap; setup rejected`;
    } else if (invDist < 10 * pipSize) {
      incompatibilityReason = `Structural invalidation (${structuralInvalidation}) too tight (< 10 pips)`;
    } else {
      slPips = Math.min(maxSlPips, Math.max(minSlPips, minAtrPips, neededPips));
      const candidateSlDist = slPips * pipSize;
      const volatilityCompatible = candidateSlDist >= atr * 0.5 && candidateSlDist <= atr * 6.5;
      const frictionAcceptable = friction <= candidateSlDist * 0.22;

      const blockingCluster = (input.opposingClusters || []).find((c) => {
        if (!c.isMagnet || c.strength < 65) return false;
        const ahead = side === 'BUY' ? c.price - entry : entry - c.price;
        return ahead > 0 && ahead < candidateSlDist * 0.75;
      });

      if (!volatilityCompatible) {
        incompatibilityReason = `SL ${slPips}p (${roundPrice(candidateSlDist)}) incompatible with ATR (${roundPrice(atr)})`;
      } else if (!frictionAcceptable) {
        incompatibilityReason = `Spread + slippage (${roundPrice(friction)}) exceeds 22% of ${slPips}p SL`;
      } else if (blockingCluster) {
        incompatibilityReason = `Heavy opposing ${blockingCluster.side} liquidity cluster (${roundPrice(blockingCluster.price)}) blocks <0.75R path`;
      } else {
        slCoversInvalidation = true;
      }
    }
  }

  const slDist = slPips * pipSize;
  const tp1Pips = slPips * 2;
  const tp2Pips = slPips * 3;
  const tp3Pips = slPips * 4;
  const stopLoss = roundPrice(entry - dirSign * slDist);
  const tp1 = roundPrice(entry + dirSign * tp1Pips * pipSize);
  const tp2 = roundPrice(entry + dirSign * tp2Pips * pipSize);
  const tp3 = roundPrice(entry + dirSign * tp3Pips * pipSize);

  // Position sizing bounded strictly by max dollar risk and equity percentage (never increases after loss)
  const riskPctInput = Number.isFinite(input.riskPerTradePct) ? input.riskPerTradePct : 1;
  const maxRiskPctInput = Number.isFinite(input.maxRiskPct) ? input.maxRiskPct : 2;
  const maxRiskUsdInput = Number.isFinite(input.maxRiskUsd) ? input.maxRiskUsd : 100;
  const effectiveRiskPct = Math.min(riskPctInput, maxRiskPctInput);
  const pctRiskUsd = Math.max(0, accountBalanceUsd) * (effectiveRiskPct / 100);
  const riskAmountUsd = roundPrice(Math.min(maxRiskUsdInput, pctRiskUsd));
  const stopWithFriction = slDist;
  const positionUnits =
    stopWithFriction > 0 && riskAmountUsd > 0
      ? Number((riskAmountUsd / stopWithFriction).toFixed(symbol === 'BTCUSD' ? 4 : 2))
      : 0;

  const entryZoneLow = input.entryZoneHint
    ? roundPrice(Math.min(input.entryZoneHint.low, entry))
    : roundPrice(entry - slDist * 0.2);
  const entryZoneHigh = input.entryZoneHint
    ? roundPrice(Math.max(input.entryZoneHint.high, entry))
    : roundPrice(entry + slDist * 0.2);

  const confirmed = slCoversInvalidation && positionUnits > 0;

  const evidence = confirmed
    ? [
        `SL ${slPips}p (<=150p cap) @ ${stopLoss} covers invalidation (${structuralInvalidation}) | Pip=$${pipSize.toFixed(2)}`,
        `Targets: TP1 ${tp1} (+${tp1Pips}p / 2R) | TP2 ${tp2} (+${tp2Pips}p / 3R) | TP3 ${tp3} (+${tp3Pips}p / 4R)`,
        `Max-risk capped sizing: $${riskAmountUsd.toFixed(2)} (${positionUnits} units, spread+slippage $${friction.toFixed(2)})`,
      ]
    : [incompatibilityReason || 'Structural SL exceeds 150-pip max cap or volatility/risk bounds'];

  return {
    id: 'risk_targets',
    name: 'Multi-Target Risk-to-Reward',
    direction: candidateDirection,
    confirmed,
    weight,
    scoreContribution: confirmed ? weight : 0,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      pipSize,
      slPips,
      tp1Pips,
      tp2Pips,
      tp3Pips,
      entry: confirmed ? entry : null,
      stopLoss: confirmed ? stopLoss : null,
      tp1: confirmed ? tp1 : null,
      tp2: confirmed ? tp2 : null,
      tp3: confirmed ? tp3 : null,
      structuralInvalidation,
      fixedSlCompatible: slCoversInvalidation,
      rrTp1: 2.0,
      rrTp2: 3.0,
      rrTp3: 4.0,
      riskAmountUsd,
      riskPct: effectiveRiskPct,
      positionUnits,
    },
    zones: {
      entryPlan: confirmed
        ? {
            direction: side,
            entry,
            entryZoneLow,
            entryZoneHigh,
            stopLoss,
            tp1,
            tp2,
            tp3,
            pipSize,
            slPips,
            tp1Pips,
            tp2Pips,
            tp3Pips,
            structuralInvalidation: structuralInvalidation!,
            riskRewardTp1: 2.0,
            riskRewardTp2: 3.0,
            riskRewardTp3: 4.0,
            positionUnits,
            riskAmountUsd,
            riskPct: effectiveRiskPct,
          }
        : null,
    },
  };
}
