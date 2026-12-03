import type {
  AssetSymbol,
  Candle,
  ConfluenceSignal,
  Direction,
  ProviderStatus,
  RiskProtectionState,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { config } from '../config/env.js';
import { analyzeFibonacciOte } from '../strategies/fibonacciOte.js';
import { analyzeKillzones } from '../strategies/killzones.js';
import { analyzeLiquidityHeatmap } from '../strategies/liquidityHeatmap.js';
import { analyzeLiquiditySweeps } from '../strategies/liquiditySweeps.js';
import { analyzeObAndFvg } from '../strategies/obFvg.js';
import { analyzeRiskTargets } from '../strategies/riskTargets.js';
import { analyzeRsiDivergence } from '../strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';
import { analyzeMultiTimeframe } from './mtfAnalyzer.js';
import { validateSignalGates } from './signalValidator.js';

export interface EvaluateConfluenceParams {
  symbol: AssetSymbol;
  closedCandlesByTf: Record<Timeframe, Candle[]>;
  primaryTimeframe?: Timeframe;
  providerStatus: ProviderStatus;
  accountBalanceUsd: number;
  spread: number;
  slippage?: number;
  riskProtection?: RiskProtectionState;
  lastEmittedSignalBarTime?: number | null;
}

/**
 * Central Confluence Engine combining all 8 independent institutional strategies
 * across multiple timeframes using strictly closed historical candles.
 */
export function evaluateConfluence(params: EvaluateConfluenceParams): ConfluenceSignal {
  const {
    symbol,
    closedCandlesByTf,
    primaryTimeframe = '15m',
    providerStatus,
    accountBalanceUsd,
    spread,
    slippage,
    riskProtection,
    lastEmittedSignalBarTime = null,
  } = params;

  const execCandles = closedCandlesByTf[primaryTimeframe];
  const htfCandles =
    closedCandlesByTf['1h'].length >= 25 ? closedCandlesByTf['1h'] : closedCandlesByTf['4h'];
  const ltfCandles =
    closedCandlesByTf['5m'].length >= 25 ? closedCandlesByTf['5m'] : execCandles;

  const mtf = analyzeMultiTimeframe(symbol, closedCandlesByTf, primaryTimeframe);

  // Run independent Strategies 1-5, 7, 8 first
  const smc = analyzeSmcStructure(execCandles, primaryTimeframe);
  const obFvg = analyzeObAndFvg(execCandles, primaryTimeframe);
  const killzones = analyzeKillzones(ltfCandles, '5m');
  const fibOte = analyzeFibonacciOte(execCandles, primaryTimeframe);
  const sweeps = analyzeLiquiditySweeps(execCandles, primaryTimeframe);
  const rsiDiv = analyzeRsiDivergence(execCandles, primaryTimeframe, htfCandles);
  const heatmap = analyzeLiquidityHeatmap(execCandles, primaryTimeframe);

  const preRiskStrategies: StrategyOutput[] = [
    smc.output,
    obFvg,
    killzones,
    fibOte,
    sweeps,
    rsiDiv,
    heatmap.output,
  ];

  // Determine dominant candidate direction by weighted alignment across independent strategies + HTF bias
  let bullWeight = mtf.htfBias === 'BULLISH' ? 10 : 0;
  let bearWeight = mtf.htfBias === 'BEARISH' ? 10 : 0;

  for (const s of preRiskStrategies) {
    const mult = s.confirmed ? 1.0 : 0.45;
    if (s.direction === 'BULLISH') bullWeight += s.weight * mult;
    else if (s.direction === 'BEARISH') bearWeight += s.weight * mult;
  }

  let candidateDirection: Direction = 'NEUTRAL';
  if (bullWeight > bearWeight + 8 && bullWeight >= 22) {
    candidateDirection = 'BULLISH';
  } else if (bearWeight > bullWeight + 8 && bearWeight >= 22) {
    candidateDirection = 'BEARISH';
  }

  // Pass explicit sweep invalidation override ONLY for fresh sweeps (within the last 2 closed bars);
  // older sweeps whose impulse moved away allow Strategy 6 to evaluate active 5m LTF & OB/FVG/OTE bounds <=150p.
  const sweepAge =
    typeof sweeps.metrics.sweepAgeBars === 'number' ? sweeps.metrics.sweepAgeBars : Infinity;
  const invHint =
    sweeps.direction === candidateDirection &&
    sweeps.confirmed &&
    sweepAge <= 1 &&
    typeof sweeps.metrics.invalidationLevel === 'number'
      ? sweeps.metrics.invalidationLevel
      : null;

  let entryZoneHint: { low: number; high: number } | null = null;
  if (fibOte.zones?.oteZone && fibOte.direction === candidateDirection) {
    entryZoneHint = { low: fibOte.zones.oteZone.low, high: fibOte.zones.oteZone.high };
  } else if (obFvg.direction === candidateDirection) {
    const relevantOb = obFvg.zones?.orderBlocks?.find((o) =>
      candidateDirection === 'BULLISH' ? o.type === 'BULLISH_OB' : o.type === 'BEARISH_OB'
    );
    const relevantFvg = obFvg.zones?.fvgs?.find((f) =>
      candidateDirection === 'BULLISH' ? f.type === 'BULLISH_FVG' : f.type === 'BEARISH_FVG'
    );
    const z = relevantOb || relevantFvg;
    if (z) entryZoneHint = { low: z.low, high: z.high };
  }

  const maxRiskUsd = riskProtection?.maxRiskPerTradeUsd ?? config.paperMaxRiskUsd;

  // Run Strategy 6: Max 150-pip Structural SL & 2R/3R/4R Multi-Target Risk-to-Reward
  const riskTargets = analyzeRiskTargets({
    symbol,
    candles: execCandles,
    ltfCandles,
    microCandles: closedCandlesByTf['1m'],
    timeframe: primaryTimeframe,
    candidateDirection,
    accountBalanceUsd,
    maxRiskUsd,
    riskPerTradePct: config.paperRiskPerTradePct,
    maxRiskPct: config.paperMaxRiskPct,
    spread,
    slippage,
    pipSize: providerStatus.pipSpec.pipSize,
    invalidationHint: invHint,
    entryZoneHint,
    opposingClusters: heatmap.clusters,
  });

  const allStrategies: StrategyOutput[] = [
    smc.output,
    obFvg,
    killzones,
    fibOte,
    sweeps,
    riskTargets,
    rsiDiv,
    heatmap.output,
  ];

  // Transparent 0-100 Confluence Score calculation
  let rawScore = 0;
  let opposingConfirmedScore = 0;
  let alignedConfirmedCount = 0;

  if (candidateDirection !== 'NEUTRAL') {
    for (const s of allStrategies) {
      if (s.direction === candidateDirection) {
        rawScore += s.scoreContribution;
        if (s.confirmed) alignedConfirmedCount += 1;
      } else if (s.direction !== 'NEUTRAL' && s.confirmed) {
        opposingConfirmedScore += s.weight;
        rawScore -= Math.round(s.weight * 0.5);
      }
    }
    if (mtf.htfBias === candidateDirection) rawScore += 6;
    if (mtf.ltfTrigger === candidateDirection) rawScore += 6;
  }

  const confluenceScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  return validateSignalGates({
    symbol,
    primaryTimeframe,
    candidateDirection,
    confluenceScore,
    alignedConfirmedCount,
    opposingConfirmedScore,
    strategies: allStrategies,
    smcRegime: smc.regime,
    smcStrategy: smc.output,
    killzoneStrategy: killzones,
    riskStrategy: riskTargets,
    obStrategy: obFvg,
    fibStrategy: fibOte,
    sweepStrategy: sweeps,
    heatmapStrategy: heatmap.output,
    mtf,
    providerStatus,
    riskProtection,
    latestClosedBarTime: mtf.latestClosedBarTime,
    lastEmittedSignalBarTime,
    priceSource: providerStatus.primarySource,
  });
}
