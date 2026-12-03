import type {
  AssetSymbol,
  Candle,
  Direction,
  LiquidityCluster,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

export interface RiskTargetInput {
  symbol: AssetSymbol;
  candles: Candle[];
  timeframe: Timeframe;
  candidateDirection: Direction;
  accountBalanceUsd: number;
  riskPerTradePct: number;
  maxRiskPct: number;
  spread: number;
  invalidationHint: number | null;
  entryZoneHint: { low: number; high: number } | null;
  opposingClusters: LiquidityCluster[];
}

/**
 * Strategy 6: Multi-Target Risk-to-Reward
 * - Automatic Entry calculation (valid zone + spread-aware price)
 * - Automatic structural Stop Loss (strict invalidation level)
 * - TP1, TP2, TP3 with minimum R:R gates
 * - Position sizing & max risk protection
 * NEVER generates targets without a valid entry and structural SL invalidation.
 */
export function analyzeRiskTargets(input: RiskTargetInput): StrategyOutput {
  const { candles, timeframe, candidateDirection, accountBalanceUsd } = input;
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 10;

  if (candles.length < 20 || candidateDirection === 'NEUTRAL') {
    return {
      id: 'risk_targets',
      name: 'Multi-Target Risk-to-Reward',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Awaiting clear directional setup before computing SL and TP1/TP2/TP3'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { rrTp1: null, rrTp2: null, rrTp3: null, riskPct: 0 },
      zones: { entryPlan: null },
    };
  }

  const atrSeries = computeAtrSeries(candles, 14);
  const atr = Math.max(atrSeries[atrSeries.length - 1] || 1, 1e-6);
  const { highs, lows } = detectConfirmedSwings(candles, 3, 3);
  const close = lastCandle.close;
  const side: 'BUY' | 'SELL' = candidateDirection === 'BULLISH' ? 'BUY' : 'SELL';
  const entry = roundPrice(side === 'BUY' ? close + input.spread * 0.5 : close - input.spread * 0.5);
  const slBuffer = atr * 0.35 + input.spread;

  // Determine structural invalidation SL
  let stopLoss: number | null = null;
  if (side === 'BUY') {
    const candidates: number[] = [];
    if (input.invalidationHint !== null && input.invalidationHint < entry) {
      candidates.push(input.invalidationHint - slBuffer * 0.5);
    }
    const recentLow = lows[lows.length - 1]?.price;
    if (recentLow !== undefined && recentLow < entry) {
      candidates.push(recentLow - slBuffer);
    }
    const localMin = Math.min(...candles.slice(-8).map((c) => c.low));
    if (localMin < entry) {
      candidates.push(localMin - slBuffer * 0.6);
    }
    // Choose nearest valid structural invalidation that provides meaningful breathing room (>= 0.6*ATR)
    const valid = candidates.filter((c) => entry - c >= atr * 0.55 && entry - c <= atr * 4.5);
    stopLoss = valid.length > 0 ? roundPrice(Math.max(...valid)) : null;
  } else {
    const candidates: number[] = [];
    if (input.invalidationHint !== null && input.invalidationHint > entry) {
      candidates.push(input.invalidationHint + slBuffer * 0.5);
    }
    const recentHigh = highs[highs.length - 1]?.price;
    if (recentHigh !== undefined && recentHigh > entry) {
      candidates.push(recentHigh + slBuffer);
    }
    const localMax = Math.max(...candles.slice(-8).map((c) => c.high));
    if (localMax > entry) {
      candidates.push(localMax + slBuffer * 0.6);
    }
    const valid = candidates.filter((c) => c - entry >= atr * 0.55 && c - entry <= atr * 4.5);
    stopLoss = valid.length > 0 ? roundPrice(Math.min(...valid)) : null;
  }

  if (stopLoss === null) {
    return {
      id: 'risk_targets',
      name: 'Multi-Target Risk-to-Reward',
      direction: candidateDirection,
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['No valid structural invalidation Stop Loss within safe ATR envelope (0.55x–4.5x ATR)'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { rrTp1: null, rrTp2: null, rrTp3: null, riskPct: 0 },
      zones: { entryPlan: null },
    };
  }

  const riskDist = Math.abs(entry - stopLoss);
  if (riskDist <= 0) {
    return {
      id: 'risk_targets',
      name: 'Multi-Target Risk-to-Reward',
      direction: candidateDirection,
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: ['Invalid zero risk distance'],
      timeframe,
      signalTimestamp: nowTs,
      metrics: { rrTp1: null, rrTp2: null, rrTp3: null, riskPct: 0 },
      zones: { entryPlan: null },
    };
  }

  // Entry zone validation
  const entryZoneLow = input.entryZoneHint
    ? roundPrice(Math.min(input.entryZoneHint.low, entry))
    : roundPrice(entry - riskDist * 0.2);
  const entryZoneHigh = input.entryZoneHint
    ? roundPrice(Math.max(input.entryZoneHint.high, entry))
    : roundPrice(entry + riskDist * 0.2);

  // Align TP1 / TP2 / TP3 to R multiples anchored with opposing liquidity magnets
  const opposingPrices = input.opposingClusters
    .filter((c) => (side === 'BUY' ? c.price > entry : c.price < entry))
    .map((c) => c.price)
    .sort((a, b) => (side === 'BUY' ? a - b : b - a));

  const dirSign = side === 'BUY' ? 1 : -1;
  const rawTp1 = entry + dirSign * riskDist * 1.5;
  const rawTp2 = entry + dirSign * riskDist * 2.5;
  const rawTp3 = entry + dirSign * riskDist * 4.0;

  // Snap TP1/TP2/TP3 conservatively toward nearby opposing liquidity if it satisfies min R:R
  const pickTarget = (minR: number, fallback: number, prevTarget: number): number => {
    const match = opposingPrices.find((p) => {
      const r = Math.abs(p - entry) / riskDist;
      const ahead = side === 'BUY' ? p > prevTarget : p < prevTarget;
      return ahead && r >= minR && r <= minR + 1.2;
    });
    return roundPrice(match ?? fallback);
  };

  const tp1 = pickTarget(1.5, rawTp1, entry);
  const tp2 = pickTarget(2.3, rawTp2, tp1);
  const tp3 = pickTarget(3.5, rawTp3, tp2);

  const rr1 = Math.abs(tp1 - entry) / riskDist;
  const rr2 = Math.abs(tp2 - entry) / riskDist;
  const rr3 = Math.abs(tp3 - entry) / riskDist;

  // Enforce strict minimum Risk/Reward & maximum risk cap
  const effectiveRiskPct = Math.min(input.riskPerTradePct, input.maxRiskPct);
  const riskAmountUsd = roundPrice(accountBalanceUsd * (effectiveRiskPct / 100));
  const positionUnits = Number((riskAmountUsd / riskDist).toFixed(input.symbol === 'BTCUSD' ? 4 : 2));

  const rrValid = rr1 >= 1.45 && rr2 >= 2.2 && rr3 >= 3.2 && positionUnits > 0;

  const evidence = [
    `Entry ${entry} | Structural SL ${stopLoss} (Risk dist ${roundPrice(riskDist)})`,
    `Targets: TP1 ${tp1} (${rr1.toFixed(2)}R) | TP2 ${tp2} (${rr2.toFixed(2)}R) | TP3 ${tp3} (${rr3.toFixed(2)}R)`,
    `Paper Risk: ${effectiveRiskPct.toFixed(2)}% ($${riskAmountUsd.toFixed(2)}, ${positionUnits} units)`,
  ];

  return {
    id: 'risk_targets',
    name: 'Multi-Target Risk-to-Reward',
    direction: candidateDirection,
    confirmed: rrValid,
    weight,
    scoreContribution: rrValid ? weight : 0,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      entry,
      stopLoss,
      tp1,
      tp2,
      tp3,
      rrTp1: Number(rr1.toFixed(2)),
      rrTp2: Number(rr2.toFixed(2)),
      rrTp3: Number(rr3.toFixed(2)),
      riskAmountUsd,
      riskPct: effectiveRiskPct,
      positionUnits,
    },
    zones: {
      entryPlan: rrValid
        ? {
            direction: side,
            entry,
            entryZoneLow,
            entryZoneHigh,
            stopLoss,
            tp1,
            tp2,
            tp3,
            riskRewardTp1: Number(rr1.toFixed(2)),
            riskRewardTp2: Number(rr2.toFixed(2)),
            riskRewardTp3: Number(rr3.toFixed(2)),
            positionUnits,
            riskAmountUsd,
            riskPct: effectiveRiskPct,
          }
        : null,
    },
  };
}
