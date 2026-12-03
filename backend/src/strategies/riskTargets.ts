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
 * Strategy 6: Fixed-Pip Multi-Target Risk-to-Reward Engine
 * Mandatory Parameters:
 * - Fixed Stop Loss: 150 pips (1R)
 * - Fixed TP1: 300 pips (2R)
 * - Fixed TP2: 450 pips (3R)
 * - Fixed TP3: 600 pips (4R)
 *
 * Strict Structural Compatibility Gate:
 * - Rejects the setup if the fixed 150-pip SL fails to cover technical invalidation
 *   or is mismatched to current volatility / friction.
 */
export function analyzeRiskTargets(input: RiskTargetInput): StrategyOutput {
  const { symbol, candles, timeframe, candidateDirection, accountBalanceUsd } = input;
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
      evidence: ['Awaiting clear directional setup before computing fixed 150/300/450/600-pip levels'],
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
  const close = lastCandle.close;
  const side: 'BUY' | 'SELL' = candidateDirection === 'BULLISH' ? 'BUY' : 'SELL';
  const entry = roundPrice(side === 'BUY' ? close + input.spread * 0.5 : close - input.spread * 0.5);

  // Fixed pip distances -> exact price levels
  const slDist = FIXED_TRADE_PIPS.SL * pipSize;
  const tp1Dist = FIXED_TRADE_PIPS.TP1 * pipSize;
  const tp2Dist = FIXED_TRADE_PIPS.TP2 * pipSize;
  const tp3Dist = FIXED_TRADE_PIPS.TP3 * pipSize;
  const dirSign = side === 'BUY' ? 1 : -1;

  const stopLoss = roundPrice(entry - dirSign * slDist);
  const tp1 = roundPrice(entry + dirSign * tp1Dist);
  const tp2 = roundPrice(entry + dirSign * tp2Dist);
  const tp3 = roundPrice(entry + dirSign * tp3Dist);

  // Determine structural technical invalidation level
  let structuralInvalidation: number | null = null;
  if (side === 'BUY') {
    const candidates: number[] = [];
    if (input.invalidationHint !== null && input.invalidationHint < entry) {
      candidates.push(input.invalidationHint);
    }
    const recentLow = lows[lows.length - 1]?.price;
    if (recentLow !== undefined && recentLow < entry) {
      candidates.push(recentLow);
    }
    const localMin = Math.min(...candles.slice(-8).map((c) => c.low));
    if (localMin < entry) {
      candidates.push(localMin);
    }
    // Nearest coherent structural invalidation below entry
    const meaningful = candidates.filter((c) => entry - c >= atr * 0.2);
    structuralInvalidation =
      meaningful.length > 0 ? roundPrice(Math.max(...meaningful)) : candidates[0] ?? null;
  } else {
    const candidates: number[] = [];
    if (input.invalidationHint !== null && input.invalidationHint > entry) {
      candidates.push(input.invalidationHint);
    }
    const recentHigh = highs[highs.length - 1]?.price;
    if (recentHigh !== undefined && recentHigh > entry) {
      candidates.push(recentHigh);
    }
    const localMax = Math.max(...candles.slice(-8).map((c) => c.high));
    if (localMax > entry) {
      candidates.push(localMax);
    }
    const meaningful = candidates.filter((c) => c - entry >= atr * 0.2);
    structuralInvalidation =
      meaningful.length > 0 ? roundPrice(Math.min(...meaningful)) : candidates[0] ?? null;
  }

  // Compatibility checks for fixed 150-pip SL against structural invalidation, ATR volatility, and friction
  const friction = input.spread + slippage;
  const frictionAcceptable = friction <= slDist * 0.25;
  const volatilityCompatible = slDist >= atr * 0.35 && slDist <= atr * 5.5;

  let slCoversInvalidation = false;
  let incompatibilityReason = '';

  if (structuralInvalidation === null) {
    incompatibilityReason = 'No valid structural invalidation level found on opposing side of entry';
  } else if (side === 'BUY') {
    const invDist = entry - structuralInvalidation;
    if (stopLoss > structuralInvalidation + input.spread * 0.5) {
      incompatibilityReason = `Fixed 150-pip SL (${stopLoss}) sits inside structural invalidation (${structuralInvalidation}); setup rejected`;
    } else if (invDist < slDist * 0.15) {
      incompatibilityReason = `Structural invalidation (${structuralInvalidation}) too tight relative to fixed 150-pip SL`;
    } else if (!volatilityCompatible) {
      incompatibilityReason = `Fixed 150-pip SL (${roundPrice(slDist)}) incompatible with current ATR (${roundPrice(atr)})`;
    } else if (!frictionAcceptable) {
      incompatibilityReason = `Spread + slippage (${roundPrice(friction)}) exceeds 25% of fixed 150-pip SL`;
    } else {
      slCoversInvalidation = true;
    }
  } else {
    const invDist = structuralInvalidation - entry;
    if (stopLoss < structuralInvalidation - input.spread * 0.5) {
      incompatibilityReason = `Fixed 150-pip SL (${stopLoss}) sits inside structural invalidation (${structuralInvalidation}); setup rejected`;
    } else if (invDist < slDist * 0.15) {
      incompatibilityReason = `Structural invalidation (${structuralInvalidation}) too tight relative to fixed 150-pip SL`;
    } else if (!volatilityCompatible) {
      incompatibilityReason = `Fixed 150-pip SL (${roundPrice(slDist)}) incompatible with current ATR (${roundPrice(atr)})`;
    } else if (!frictionAcceptable) {
      incompatibilityReason = `Spread + slippage (${roundPrice(friction)}) exceeds 25% of fixed 150-pip SL`;
    } else {
      slCoversInvalidation = true;
    }
  }

  // Position sizing bounded strictly by max dollar risk and equity percentage (never increases after loss)
  const riskPctInput = Number.isFinite(input.riskPerTradePct) ? input.riskPerTradePct : 1;
  const maxRiskPctInput = Number.isFinite(input.maxRiskPct) ? input.maxRiskPct : 2;
  const maxRiskUsdInput = Number.isFinite(input.maxRiskUsd) ? input.maxRiskUsd : 100;
  const effectiveRiskPct = Math.min(riskPctInput, maxRiskPctInput);
  const pctRiskUsd = Math.max(0, accountBalanceUsd) * (effectiveRiskPct / 100);
  const riskAmountUsd = roundPrice(Math.min(maxRiskUsdInput, pctRiskUsd));
  const stopWithFriction = slDist + slippage;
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
        `Fixed 150p SL @ ${stopLoss} covers structural invalidation (${structuralInvalidation}) | Pip=$${pipSize.toFixed(2)}`,
        `Targets: TP1 ${tp1} (+300p / 2R) | TP2 ${tp2} (+450p / 3R) | TP3 ${tp3} (+600p / 4R)`,
        `Max-risk capped sizing: $${riskAmountUsd.toFixed(2)} (${positionUnits} units, spread+slippage $${friction.toFixed(2)})`,
      ]
    : [incompatibilityReason || 'Fixed 150-pip SL incompatible with market structure / risk bounds'];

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
      slPips: FIXED_TRADE_PIPS.SL,
      tp1Pips: FIXED_TRADE_PIPS.TP1,
      tp2Pips: FIXED_TRADE_PIPS.TP2,
      tp3Pips: FIXED_TRADE_PIPS.TP3,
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
            slPips: FIXED_TRADE_PIPS.SL,
            tp1Pips: FIXED_TRADE_PIPS.TP1,
            tp2Pips: FIXED_TRADE_PIPS.TP2,
            tp3Pips: FIXED_TRADE_PIPS.TP3,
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
