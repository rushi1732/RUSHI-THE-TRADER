import {
  DEFAULT_ENABLED_STRATEGIES,
  FIXED_TRADE_PIPS,
  PAPER_EXECUTION_TIMEFRAME,
  STRATEGY_DISPLAY_NAMES,
  STRATEGY_WEIGHTS,
  getAvailableStrategyWeight,
  getEnabledStrategyIds,
  validateEnabledStrategiesInput,
  type AssetSymbol,
  type Candle,
  type ConfluenceSignal,
  type Direction,
  type EnabledStrategiesConfig,
  type HypotheticalEntryPlan,
  type ProviderStatus,
  type ResearchPresetConfig,
  type RiskProtectionState,
  type StrategyId,
  type StrategyOutput,
  type Timeframe,
  type TimeframeMatrixCell,
} from '../../../shared/types.js';
import { config } from '../config/env.js';
import { roundPrice } from '../strategies/indicators.js';
import { analyzeObAndFvg } from '../strategies/obFvg.js';
import { analyzeRsiDivergence } from '../strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';
import { analyzeMultiTimeframe } from './mtfAnalyzer.js';
import { getMarketSessionLabel } from './sessionHelper.js';
import { validateSignalGates } from './signalValidator.js';

export interface EvaluateConfluenceParams {
  symbol: AssetSymbol;
  closedCandlesByTf: Record<Timeframe, Candle[]>;
  /** Defaults strictly to 5m for the educational Paper Trading setup */
  primaryTimeframe?: Timeframe;
  providerStatus: ProviderStatus;
  accountBalanceUsd: number;
  spread: number;
  slippage?: number;
  riskProtection?: RiskProtectionState;
  researchPreset?: ResearchPresetConfig;
  enabledStrategies?: EnabledStrategiesConfig;
  lastEmittedSignalBarTime?: number | null;
  referenceNowMs?: number | null;
  mtfCellCache?: Map<string, TimeframeMatrixCell>;
}

function buildDisabledStrategyOutput(
  id: StrategyId,
  timeframe: Timeframe,
  signalTimestamp: number
): StrategyOutput {
  return {
    id,
    name: STRATEGY_DISPLAY_NAMES[id],
    enabled: false,
    direction: 'NEUTRAL',
    finalDirection: 'NEUTRAL',
    confirmed: false,
    confirmedDirection: 'NONE',
    weight: STRATEGY_WEIGHTS[id],
    scoreContribution: 0,
    evidence: ['Strategy disabled in Dynamic Strategy Control — excluded from confluence and gates.'],
    bullishEvidence: [],
    bearishEvidence: [],
    historicalEvidence: [],
    currentCandleEvidence: [],
    unconfirmedConditions: [],
    dataQuality: 'GOOD',
    explanation: 'DISABLED in Dynamic Strategy Control — excluded from active analysis, scoring, and paper signal validation.',
    timeframe,
    signalTimestamp,
    metrics: { disabled: true },
  };
}

function buildHypotheticalEntryPlan(params: {
  symbol: AssetSymbol;
  side: 'BUY' | 'SELL';
  lastClosedPrice: number;
  spread: number;
  pipSize: number;
  preset: ResearchPresetConfig;
  accountBalanceUsd: number;
  maxRiskUsd: number;
  entryZoneHint: { low: number; high: number } | null;
}): HypotheticalEntryPlan | null {
  const { symbol, side, lastClosedPrice, spread, pipSize, preset, accountBalanceUsd, maxRiskUsd } = params;
  if (!Number.isFinite(lastClosedPrice) || lastClosedPrice <= 0 || !Number.isFinite(pipSize) || pipSize <= 0) {
    return null;
  }

  const safeSpread = Number.isFinite(spread) && spread >= 0 ? spread : symbol === 'XAUUSD' ? 0.35 : 4.0;
  const dirSign = side === 'BUY' ? 1 : -1;
  const entry = roundPrice(lastClosedPrice + dirSign * (safeSpread * 0.5));

  const slPips = Math.max(10, Math.round(preset.slPips || FIXED_TRADE_PIPS.SL));
  const tp1Pips = Math.max(slPips, Math.round(preset.tp1Pips || FIXED_TRADE_PIPS.TP1));
  const tp2Pips = Math.max(tp1Pips, Math.round(preset.tp2Pips || FIXED_TRADE_PIPS.TP2));
  const tp3Pips = Math.max(tp2Pips, Math.round(preset.tp3Pips || FIXED_TRADE_PIPS.TP3));

  const slDist = roundPrice(slPips * pipSize);
  const tp1Dist = roundPrice(tp1Pips * pipSize);
  const tp2Dist = roundPrice(tp2Pips * pipSize);
  const tp3Dist = roundPrice(tp3Pips * pipSize);

  const stopLoss = roundPrice(entry - dirSign * slDist);
  const tp1 = roundPrice(entry + dirSign * tp1Dist);
  const tp2 = roundPrice(entry + dirSign * tp2Dist);
  const tp3 = roundPrice(entry + dirSign * tp3Dist);

  const effectiveRiskPct = Math.min(config.paperRiskPerTradePct, config.paperMaxRiskPct);
  const riskAmountUsd = roundPrice(Math.min(maxRiskUsd, Math.max(0, accountBalanceUsd) * (effectiveRiskPct / 100)));
  const positionUnits =
    slDist > 0 && riskAmountUsd > 0
      ? Number((riskAmountUsd / slDist).toFixed(symbol === 'BTCUSD' ? 4 : 2))
      : 0;

  if (positionUnits <= 0) return null;

  const entryZoneLow = params.entryZoneHint
    ? roundPrice(Math.min(params.entryZoneHint.low, entry))
    : roundPrice(entry - slDist * 0.15);
  const entryZoneHigh = params.entryZoneHint
    ? roundPrice(Math.max(params.entryZoneHint.high, entry))
    : roundPrice(entry + slDist * 0.15);

  return {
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
    slPriceDistance: slDist,
    tp1PriceDistance: tp1Dist,
    tp2PriceDistance: tp2Dist,
    tp3PriceDistance: tp3Dist,
    riskRewardTp1: Number((tp1Pips / slPips).toFixed(2)),
    riskRewardTp2: Number((tp2Pips / slPips).toFixed(2)),
    riskRewardTp3: Number((tp3Pips / slPips).toFixed(2)),
    positionUnits,
    riskAmountUsd,
    riskPct: effectiveRiskPct,
  };
}

/**
 * Three-Strategy Confirmation & Confluence Engine
 * Strictly evaluates:
 * 1. SMC Market Structure (BOS, CHoCH, HH/HL/LH/LL)
 * 2. Order Blocks & Fair Value Gaps (Fresh/Mitigated, Fill %, Confluence)
 * 3. RSI(14) Divergence (Regular/Hidden Bullish & Bearish, Swing Confirmation & Invalidation)
 *
 * Uses all 7 timeframes (1D/4H/1H context, 30M/15M intermediate, 5M entry, 1M supplementary).
 * Final educational paper trading setup always evaluates on 5M closed candles.
 */
export function evaluateConfluence(params: EvaluateConfluenceParams): ConfluenceSignal {
  const {
    symbol,
    closedCandlesByTf,
    primaryTimeframe = PAPER_EXECUTION_TIMEFRAME,
    providerStatus,
    accountBalanceUsd,
    riskProtection,
    lastEmittedSignalBarTime = null,
    referenceNowMs = null,
    mtfCellCache,
  } = params;

  const validatedCfg = params.enabledStrategies
    ? validateEnabledStrategiesInput(params.enabledStrategies)
    : null;
  const enabledStrategies: EnabledStrategiesConfig =
    validatedCfg && validatedCfg.ok ? validatedCfg.config : { ...DEFAULT_ENABLED_STRATEGIES };

  const enabledIds = getEnabledStrategyIds(enabledStrategies);
  const enabledStrategyNames = enabledIds.map((id) => STRATEGY_DISPLAY_NAMES[id]);
  const activeStrategyCount = enabledIds.length;
  const availableScore = getAvailableStrategyWeight(enabledStrategies);

  const spread =
    typeof params.spread === 'number' && Number.isFinite(params.spread) && params.spread >= 0
      ? params.spread
      : symbol === 'XAUUSD'
        ? 0.35
        : 4.0;

  const preset: ResearchPresetConfig = params.researchPreset ?? {
    slPips: riskProtection?.slPips ?? config.defaultSlPips,
    tp1Pips: riskProtection?.tp1Pips ?? config.defaultTp1Pips,
    tp2Pips: riskProtection?.tp2Pips ?? config.defaultTp2Pips,
    tp3Pips: riskProtection?.tp3Pips ?? config.defaultTp3Pips,
  };

  // Analyze all 7 timeframes using ONLY enabled strategies
  const mtf = analyzeMultiTimeframe(
    symbol,
    closedCandlesByTf,
    primaryTimeframe,
    mtfCellCache,
    referenceNowMs,
    enabledStrategies
  );

  // Evaluate strictly enabled strategies on closed candles of 5m execution TF
  const rawExecCandles = closedCandlesByTf[primaryTimeframe] || [];
  const execCandles = rawExecCandles.filter((c) => c.isClosed);
  const fallbackTs = execCandles[execCandles.length - 1]?.time ?? Date.now();

  const smc = enabledStrategies.smc_structure
    ? analyzeSmcStructure(execCandles, primaryTimeframe)
    : null;
  const smcOut =
    smc?.output ?? buildDisabledStrategyOutput('smc_structure', primaryTimeframe, fallbackTs);

  const obOut = enabledStrategies.ob_fvg
    ? analyzeObAndFvg(execCandles, primaryTimeframe)
    : buildDisabledStrategyOutput('ob_fvg', primaryTimeframe, fallbackTs);

  const rsiOut = enabledStrategies.rsi_divergence
    ? analyzeRsiDivergence(execCandles, primaryTimeframe)
    : buildDisabledStrategyOutput('rsi_divergence', primaryTimeframe, fallbackTs);

  const allStrategies: StrategyOutput[] = [smcOut, obOut, rsiOut];
  const activeStrategies = allStrategies.filter((s) => s.enabled);

  // Determine dominant candidate direction strictly from ENABLED strategies + MTF context
  let bullWeight = 0;
  let bearWeight = 0;

  if (mtf.htfBias === 'BULLISH') bullWeight += 12;
  else if (mtf.htfBias === 'BEARISH') bearWeight += 12;
  if (mtf.mtfSetup === 'BULLISH') bullWeight += 9;
  else if (mtf.mtfSetup === 'BEARISH') bearWeight += 9;
  if (mtf.ltfTrigger === 'BULLISH') bullWeight += 6;
  else if (mtf.ltfTrigger === 'BEARISH') bearWeight += 6;
  if (mtf.supplementary1m === 'BULLISH') bullWeight += 3;
  else if (mtf.supplementary1m === 'BEARISH') bearWeight += 3;

  let confirmedBullStrats = 0;
  let confirmedBearStrats = 0;
  let dirBullStrats = 0;
  let dirBearStrats = 0;
  for (const s of activeStrategies) {
    const mult = s.confirmed ? 1.0 : 0.4;
    if (s.finalDirection === 'BULLISH') {
      dirBullStrats += 1;
      bullWeight += s.weight * mult;
      if (s.confirmed) confirmedBullStrats += 1;
    } else if (s.finalDirection === 'BEARISH') {
      dirBearStrats += 1;
      bearWeight += s.weight * mult;
      if (s.confirmed) confirmedBearStrats += 1;
    }
  }

  const minCandidateWeight = Math.min(24, availableScore * 0.35);
  let candidateDirection: Direction = 'NEUTRAL';
  if (bullWeight > bearWeight + 5 && bullWeight >= minCandidateWeight) {
    candidateDirection = 'BULLISH';
  } else if (bearWeight > bullWeight + 5 && bearWeight >= minCandidateWeight) {
    candidateDirection = 'BEARISH';
  }

  const strategyConflict =
    (confirmedBullStrats >= 1 && confirmedBearStrats >= 1) ||
    (dirBullStrats >= 1 && dirBearStrats >= 1);

  // Dynamic scoring strictly over ENABLED strategies (never inflated or distorted by disabled ones)
  let rawEarned = 0;
  let alignedConfirmedCount = 0;
  if (candidateDirection === 'BULLISH' || candidateDirection === 'BEARISH') {
    for (const s of activeStrategies) {
      if (s.finalDirection === candidateDirection) {
        rawEarned += s.scoreContribution;
        if (s.confirmed) alignedConfirmedCount += 1;
      } else if (s.finalDirection !== 'NEUTRAL' && s.finalDirection !== 'MIXED' && s.confirmed) {
        rawEarned -= Math.round(s.weight * 0.45);
      }
    }
  }

  const earnedScore = Math.max(0, Math.min(availableScore, Math.round(rawEarned)));
  const confirmationPct =
    availableScore > 0 ? Math.max(0, Math.min(100, Math.round((earnedScore / availableScore) * 100))) : 0;
  const confluenceScore = confirmationPct;

  let entryZoneHint: { low: number; high: number } | null = null;
  if (obOut.enabled && obOut.direction === candidateDirection) {
    const ob = obOut.zones?.orderBlocks?.find((o) =>
      candidateDirection === 'BULLISH' ? o.type === 'BULLISH_OB' : o.type === 'BEARISH_OB'
    );
    const fvg = obOut.zones?.fvgs?.find((f) =>
      candidateDirection === 'BULLISH' ? f.type === 'BULLISH_FVG' : f.type === 'BEARISH_FVG'
    );
    const z = ob || fvg;
    if (z) entryZoneHint = { low: z.low, high: z.high };
  }

  const lastClose = execCandles[execCandles.length - 1]?.close ?? 0;
  const maxRiskUsd = riskProtection?.maxRiskPerTradeUsd ?? config.paperMaxRiskUsd;
  const entryPlan =
    (candidateDirection === 'BULLISH' || candidateDirection === 'BEARISH') && lastClose > 0
      ? buildHypotheticalEntryPlan({
          symbol,
          side: candidateDirection === 'BULLISH' ? 'BUY' : 'SELL',
          lastClosedPrice: lastClose,
          spread,
          pipSize: providerStatus.pipSpec.pipSize,
          preset,
          accountBalanceUsd,
          maxRiskUsd,
          entryZoneHint,
        })
      : null;

  const activeSession = getMarketSessionLabel(mtf.latestClosedBarTime);

  return validateSignalGates({
    symbol,
    primaryTimeframe,
    enabledStrategies,
    activeStrategyCount,
    availableScore,
    earnedScore,
    confirmationPct,
    enabledStrategyNames,
    candidateDirection,
    confluenceScore,
    alignedConfirmedCount,
    strategyConflict,
    strategies: allStrategies,
    smcRegime: smc?.regime ?? 'CONSOLIDATION',
    smcStrategy: smcOut,
    obStrategy: obOut,
    rsiStrategy: rsiOut,
    mtf,
    providerStatus,
    riskProtection,
    researchPreset: preset,
    entryPlan,
    activeSession,
    latestClosedBarTime: mtf.latestClosedBarTime,
    lastEmittedSignalBarTime,
    priceSource: providerStatus.primarySource,
  });
}
