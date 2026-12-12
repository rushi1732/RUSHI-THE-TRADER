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
  mtfCellCache?: Map<string, import('../../../shared/types.js').TimeframeMatrixCell>;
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
    slippage,
    riskProtection,
    lastEmittedSignalBarTime = null,
    mtfCellCache,
  } = params;
  const spread =
    typeof params.spread === 'number' && Number.isFinite(params.spread) && params.spread >= 0
      ? params.spread
      : symbol === 'XAUUSD'
        ? 0.35
        : 4.0;

  const execCandles = closedCandlesByTf[primaryTimeframe];
  const htfCandles =
    closedCandlesByTf['1h'].length >= 25 ? closedCandlesByTf['1h'] : closedCandlesByTf['4h'];
  const ltfCandles =
    closedCandlesByTf['5m'].length >= 25 ? closedCandlesByTf['5m'] : execCandles;

  const mtf = analyzeMultiTimeframe(symbol, closedCandlesByTf, primaryTimeframe, mtfCellCache);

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

  // Determine dominant candidate direction by weighted alignment across all 7 timeframes + 8 independent strategies
  let bullWeight = 0;
  let bearWeight = 0;
  if (mtf.macroBias === 'BULLISH') bullWeight += 14;
  else if (mtf.macroBias === 'BEARISH') bearWeight += 14;
  if (mtf.htfBias === 'BULLISH') bullWeight += 11;
  else if (mtf.htfBias === 'BEARISH') bearWeight += 11;
  if (mtf.mtfSetup === 'BULLISH') bullWeight += 9;
  else if (mtf.mtfSetup === 'BEARISH') bearWeight += 9;
  if (mtf.ltfTrigger === 'BULLISH') bullWeight += 6;
  else if (mtf.ltfTrigger === 'BEARISH') bearWeight += 6;

  for (const s of preRiskStrategies) {
    const mult = s.confirmed ? 1.0 : 0.45;
    if (s.direction === 'BULLISH') bullWeight += s.weight * mult;
    else if (s.direction === 'BEARISH') bearWeight += s.weight * mult;
  }

  let candidateDirection: Direction = 'NEUTRAL';
  if (bullWeight > bearWeight + 10 && bullWeight >= 26) {
    candidateDirection = 'BULLISH';
  } else if (bearWeight > bullWeight + 10 && bearWeight >= 26) {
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
    const alignedTfCount = Object.values(mtf.tfMatrix).filter((c) => c.direction === candidateDirection).length;
    const opposingTfCount = Object.values(mtf.tfMatrix).filter(
      (c) => c.direction !== 'NEUTRAL' && c.direction !== candidateDirection
    ).length;

    if (mtf.macroBias === candidateDirection) rawScore += 6;
    if (mtf.htfBias === candidateDirection) rawScore += 6;
    if (mtf.mtfSetup === candidateDirection) rawScore += 4;
    if (mtf.ltfTrigger === candidateDirection) rawScore += 5;
    rawScore += Math.min(10, alignedTfCount * 2);
    rawScore -= opposingTfCount * 4;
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
