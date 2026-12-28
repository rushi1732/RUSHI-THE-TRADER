import {
  FIXED_TRADE_PIPS,
  PAPER_EXECUTION_TIMEFRAME,
  type AssetSymbol,
  type Candle,
  type ConfluenceSignal,
  type Direction,
  type HypotheticalEntryPlan,
  type ProviderStatus,
  type ResearchPresetConfig,
  type RiskProtectionState,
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
  lastEmittedSignalBarTime?: number | null;
  referenceNowMs?: number | null;
  mtfCellCache?: Map<string, TimeframeMatrixCell>;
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

  // Analyze all 7 timeframes first
  const mtf = analyzeMultiTimeframe(
    symbol,
    closedCandlesByTf,
    primaryTimeframe,
    mtfCellCache,
    referenceNowMs
  );

  // Strictly evaluate the 3 core strategies on closed candles of primary execution TF (5m)
  const rawExecCandles = closedCandlesByTf[primaryTimeframe] || [];
  const execCandles = rawExecCandles.filter((c) => c.isClosed);

  const smc = analyzeSmcStructure(execCandles, primaryTimeframe);
  const obFvg = analyzeObAndFvg(execCandles, primaryTimeframe);
  const rsiDiv = analyzeRsiDivergence(execCandles, primaryTimeframe);

  const allStrategies: StrategyOutput[] = [smc.output, obFvg, rsiDiv];

  // Determine dominant candidate direction from the 3 core strategies + 7-TF context
  let bullWeight = 0;
  let bearWeight = 0;

  if (mtf.htfBias === 'BULLISH') bullWeight += 16;
  else if (mtf.htfBias === 'BEARISH') bearWeight += 16;
  if (mtf.mtfSetup === 'BULLISH') bullWeight += 12;
  else if (mtf.mtfSetup === 'BEARISH') bearWeight += 12;
  if (mtf.ltfTrigger === 'BULLISH') bullWeight += 8;
  else if (mtf.ltfTrigger === 'BEARISH') bearWeight += 8;
  if (mtf.supplementary1m === 'BULLISH') bullWeight += 4;
  else if (mtf.supplementary1m === 'BEARISH') bearWeight += 4;

  let confirmedBullStrats = 0;
  let confirmedBearStrats = 0;
  let dirBullStrats = 0;
  let dirBearStrats = 0;
  for (const s of allStrategies) {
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

  let candidateDirection: Direction = 'NEUTRAL';
  if (bullWeight > bearWeight + 8 && bullWeight >= 28) {
    candidateDirection = 'BULLISH';
  } else if (bearWeight > bullWeight + 8 && bearWeight >= 28) {
    candidateDirection = 'BEARISH';
  }

  const strategyConflict =
    (confirmedBullStrats >= 1 && confirmedBearStrats >= 1) ||
    (dirBullStrats >= 1 && dirBearStrats >= 1);

  // Transparent 0-100 alignment score (strictly NOT win probability)
  let rawScore = 0;
  let alignedConfirmedCount = 0;
  if (candidateDirection === 'BULLISH' || candidateDirection === 'BEARISH') {
    for (const s of allStrategies) {
      if (s.finalDirection === candidateDirection) {
        rawScore += s.scoreContribution;
        if (s.confirmed) alignedConfirmedCount += 1;
      } else if (s.finalDirection !== 'NEUTRAL' && s.finalDirection !== 'MIXED' && s.confirmed) {
        rawScore -= Math.round(s.weight * 0.45);
      }
    }
    // Add compact MTF alignment contribution
    if (mtf.htfBias === candidateDirection) rawScore += 6;
    if (mtf.mtfSetup === candidateDirection) rawScore += 4;
    if (mtf.ltfTrigger === candidateDirection) rawScore += 4;
    if (mtf.supplementary1m === candidateDirection) rawScore += 2;
    if (mtf.hasTimeframeConflict) rawScore -= 18;
  }

  // Normalize score cleanly to 0..100 (weights sum 36+34+30=100, +16 MTF bonuses -> clamped)
  const confluenceScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let entryZoneHint: { low: number; high: number } | null = null;
  if (obFvg.direction === candidateDirection) {
    const ob = obFvg.zones?.orderBlocks?.find((o) =>
      candidateDirection === 'BULLISH' ? o.type === 'BULLISH_OB' : o.type === 'BEARISH_OB'
    );
    const fvg = obFvg.zones?.fvgs?.find((f) =>
      candidateDirection === 'BULLISH' ? f.type === 'BULLISH_FVG' : f.type === 'BEARISH_FVG'
    );
    const z = ob || fvg;
    if (z) entryZoneHint = { low: z.low, high: z.high };
  }

  const lastClose = execCandles[execCandles.length - 1]?.close ?? 0;
  const maxRiskUsd = riskProtection?.maxRiskPerTradeUsd ?? config.paperMaxRiskUsd;
  const entryPlan =
    candidateDirection !== 'NEUTRAL' && lastClose > 0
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
    candidateDirection,
    confluenceScore,
    alignedConfirmedCount,
    strategyConflict,
    strategies: allStrategies,
    smcRegime: smc.regime,
    smcStrategy: smc.output,
    obStrategy: obFvg,
    rsiStrategy: rsiDiv,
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
