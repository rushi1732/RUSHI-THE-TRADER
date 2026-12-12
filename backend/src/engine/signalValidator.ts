import {
  FIXED_TRADE_PIPS,
  type AssetSymbol,
  type ConfluenceSignal,
  type Direction,
  type MarketStructureRegime,
  type ProviderStatus,
  type RiskProtectionState,
  type SignalAction,
  type SignalGateCheck,
  type StrategyOutput,
  type Timeframe,
  type TradingSessionName,
} from '../../../shared/types.js';
import type { MtfSummary } from './mtfAnalyzer.js';

export interface SignalValidationInput {
  symbol: AssetSymbol;
  primaryTimeframe: Timeframe;
  candidateDirection: Direction;
  confluenceScore: number;
  alignedConfirmedCount: number;
  opposingConfirmedScore: number;
  strategies: StrategyOutput[];
  smcRegime: MarketStructureRegime;
  smcStrategy: StrategyOutput;
  killzoneStrategy: StrategyOutput;
  riskStrategy: StrategyOutput;
  obStrategy: StrategyOutput;
  fibStrategy: StrategyOutput;
  sweepStrategy: StrategyOutput;
  heatmapStrategy: StrategyOutput;
  mtf: MtfSummary;
  providerStatus: ProviderStatus;
  riskProtection?: RiskProtectionState;
  latestClosedBarTime: number;
  lastEmittedSignalBarTime: number | null;
  priceSource: string;
}

export const CONFLUENCE_THRESHOLD = 60;

export function validateSignalGates(input: SignalValidationInput): ConfluenceSignal {
  const {
    symbol,
    primaryTimeframe,
    candidateDirection,
    confluenceScore,
    alignedConfirmedCount,
    opposingConfirmedScore,
    strategies,
    smcRegime,
    smcStrategy,
    killzoneStrategy,
    riskStrategy,
    obStrategy,
    fibStrategy,
    sweepStrategy,
    heatmapStrategy,
    mtf,
    providerStatus,
    riskProtection,
    latestClosedBarTime,
    lastEmittedSignalBarTime,
    priceSource,
  } = input;

  const activeSession = (killzoneStrategy.metrics.session as TradingSessionName) || 'OFF_SESSION';
  const inKillzone = Boolean(killzoneStrategy.metrics.inKillzone);
  const entryPlan = riskStrategy.zones?.entryPlan || null;
  const pipSize = providerStatus.pipSpec.pipSize;

  const allTfs = ['1d', '4h', '1h', '30m', '15m', '5m', '1m'] as const;
  const alignedTfs = allTfs.filter(
    (tf) => candidateDirection !== 'NEUTRAL' && mtf.tfMatrix[tf].direction === candidateDirection
  );
  const opposingTfs = allTfs.filter(
    (tf) =>
      candidateDirection !== 'NEUTRAL' &&
      mtf.tfMatrix[tf].direction !== 'NEUTRAL' &&
      mtf.tfMatrix[tf].direction !== candidateDirection
  );
  const notOverextended =
    candidateDirection === 'BULLISH'
      ? !mtf.isOverextendedBuy
      : candidateDirection === 'BEARISH'
        ? !mtf.isOverextendedSell
        : false;

  const hasValidEntryZone =
    candidateDirection !== 'NEUTRAL' &&
    notOverextended &&
    ((obStrategy.direction === candidateDirection && obStrategy.confirmed) ||
      (fibStrategy.direction === candidateDirection && fibStrategy.confirmed) ||
      (sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed) ||
      (mtf.execEmaTrend === candidateDirection &&
        mtf.mtfSetup === candidateDirection &&
        (obStrategy.direction === candidateDirection || fibStrategy.direction === candidateDirection)));

  const structureConfirmed =
    candidateDirection !== 'NEUTRAL' &&
    smcRegime !== 'CONSOLIDATION' &&
    ((smcStrategy.direction === candidateDirection && smcStrategy.confirmed) ||
      (smcStrategy.direction === candidateDirection &&
        mtf.htfBias === candidateDirection &&
        mtf.execEmaTrend === candidateDirection));

  const liquidityConfirmed =
    candidateDirection !== 'NEUTRAL' &&
    ((sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed) ||
      (heatmapStrategy.direction === candidateDirection && heatmapStrategy.confirmed));

  const hasConfirmedTrigger =
    candidateDirection !== 'NEUTRAL' &&
    alignedConfirmedCount >= 3 &&
    mtf.ltfTrigger === candidateDirection;

  // Hard anti-counter-trend protection across all 7 TFs:
  // Never oppose strong 1d or 4h trend unless multi-timeframe reversal consensus (>=5/7 TFs + 4h aligned) confirms;
  // Require >= 4 of 7 TFs aligned with low opposing conflict.
  const cell1d = mtf.tfMatrix['1d'];
  const cell4h = mtf.tfMatrix['4h'];
  const opposingDir: Direction =
    candidateDirection === 'BULLISH' ? 'BEARISH' : candidateDirection === 'BEARISH' ? 'BULLISH' : 'NEUTRAL';
  const strongOpposingDaily =
    candidateDirection !== 'NEUTRAL' &&
    cell1d.direction === opposingDir &&
    Math.abs(cell1d.score) >= 30;
  const strongOpposing4h =
    candidateDirection !== 'NEUTRAL' &&
    cell4h.direction === opposingDir &&
    Math.abs(cell4h.score) >= 22;

  const noMacroCounterTrend =
    candidateDirection !== 'NEUTRAL' &&
    !strongOpposing4h &&
    !strongOpposingDaily &&
    (mtf.macroBias === candidateDirection || mtf.macroBias === 'NEUTRAL');

  const noHtfConflict =
    noMacroCounterTrend &&
    (mtf.htfBias === candidateDirection ||
      (mtf.htfBias === 'NEUTRAL' && mtf.mtfSetup === candidateDirection && alignedTfs.length >= 4)) &&
    mtf.mtfSetup === candidateDirection &&
    alignedTfs.length >= 4 &&
    opposingTfs.length <= 2 &&
    opposingConfirmedScore <= 14;

  const riskProtectionOk =
    !riskProtection || (!riskProtection.dailyLossLocked && !riskProtection.drawdownLocked);

  const notDuplicateBar =
    lastEmittedSignalBarTime === null || latestClosedBarTime > lastEmittedSignalBarTime;

  const gates: SignalGateCheck[] = [
    {
      name: 'Market Data Freshness & Integrity',
      passed: providerStatus.entryAllowed,
      detail: providerStatus.entryAllowed
        ? `Live feed healthy (${providerStatus.primarySource}, ${providerStatus.pipSpec.providerRule})`
        : providerStatus.entryBlockedReason || 'Data disconnected or delayed',
    },
    {
      name: '7-TF & 8-Strategy Confluence Threshold',
      passed: confluenceScore >= CONFLUENCE_THRESHOLD,
      detail: `${confluenceScore}/100 (min ${CONFLUENCE_THRESHOLD}; ${alignedTfs.length}/7 TFs aligned: ${alignedTfs.join(',') || 'none'})`,
    },
    {
      name: '7-Timeframe Macro & HTF Alignment (1D–1M)',
      passed: noHtfConflict,
      detail: `Macro(1D/4H)=${mtf.macroBias}, HTF=${mtf.htfBias}, MTF=${mtf.mtfSetup}, Aligned=${alignedTfs.length}/7, Opposing=${opposingTfs.length}`,
    },
    {
      name: 'Market Structure Confirmation',
      passed: structureConfirmed,
      detail: structureConfirmed
        ? `${smcRegime.replace(/_/g, ' ')} + EMA trend confirmed`
        : `Structure ${smcRegime.replace(/_/g, ' ')} / EMA trend not confirmed in ${candidateDirection} direction`,
    },
    {
      name: 'Liquidity Conditions',
      passed: liquidityConfirmed,
      detail: liquidityConfirmed
        ? 'Liquidity sweep / magnet pool aligned with trade objective'
        : 'Liquidity sweep or opposing liquidity draw not yet confirmed',
    },
    {
      name: 'Valid Institutional Entry Zone',
      passed: hasValidEntryZone,
      detail: !notOverextended
        ? `Price overextended >1.7x ATR from EMA20 (${candidateDirection}); awaiting pullback`
        : hasValidEntryZone
          ? 'Price inside aligned OB/FVG, OTE pocket, pullback zone, or Turtle Soup sweep reclaim'
          : 'Price has not reached a confirmed OB/FVG/OTE entry zone',
    },
    {
      name: 'Closed-Candle LTF Trigger Closure (5M/1M)',
      passed: hasConfirmedTrigger,
      detail: `Confirmed strategies: ${alignedConfirmedCount}/8, LTF close trigger: ${mtf.ltfTrigger}`,
    },
    {
      name: 'Max 150p SL & 1:2/1:3/1:4 R:R Compatibility',
      passed: entryPlan !== null && riskStrategy.confirmed,
      detail: entryPlan
        ? `SL ${entryPlan.stopLoss} (-${entryPlan.slPips}p / <=150p max) fits invalidation ${entryPlan.structuralInvalidation} | TP1 +${entryPlan.tp1Pips}p / TP2 +${entryPlan.tp2Pips}p / TP3 +${entryPlan.tp3Pips}p`
        : riskStrategy.evidence[0] || 'Structural SL exceeds 150-pip max cap or friction limits',
    },
    {
      name: 'Daily Loss & Drawdown Protection',
      passed: riskProtectionOk,
      detail: riskProtectionOk
        ? 'Within daily loss and max drawdown guardrails'
        : riskProtection?.dailyLossLocked
          ? `Max daily loss reached ($${Math.abs(riskProtection.dailyRealizedPnlUsd).toFixed(2)} / $${riskProtection.maxDailyLossUsd.toFixed(2)})`
          : `Max drawdown cap reached (${riskProtection?.currentDrawdownPct.toFixed(2)}% / ${riskProtection?.maxDrawdownPct.toFixed(2)}%)`,
    },
    {
      name: 'Signal Deduplication',
      passed: notDuplicateBar,
      detail: notDuplicateBar
        ? 'Fresh closed-candle bar evaluation'
        : 'Signal already emitted for current closed bar',
    },
  ];

  const allPassed = gates.every((g) => g.passed);

  let action: SignalAction = 'WAITING';
  let statusLabel = 'WAITING FOR CONFIRMATION';

  if (!providerStatus.entryAllowed) {
    statusLabel = providerStatus.health === 'DELAYED' ? 'DATA DELAYED' : 'DATA DISCONNECTED';
  } else if (!riskProtectionOk) {
    statusLabel = 'RISK LIMIT LOCKOUT';
  } else if (allPassed && entryPlan) {
    action = entryPlan.direction;
    statusLabel = `CONFIRMED ${entryPlan.direction}`;
  } else if (!hasValidEntryZone) {
    statusLabel = 'WAITING FOR VALID ENTRY ZONE';
  } else if (!riskStrategy.confirmed && confluenceScore >= CONFLUENCE_THRESHOLD) {
    statusLabel = 'REJECTED — SL > 150P CAP';
  } else {
    statusLabel = 'WAITING FOR CONFIRMATION';
  }

  // Strictly suppress fabricated entry/SL/targets when signal is WAITING
  const approvedPlan = allPassed && entryPlan ? entryPlan : null;

  return {
    symbol,
    action,
    statusLabel,
    confluenceScore,
    scoreDisclaimer:
      'Confluence score (0-100) measures multi-strategy alignment intensity only — it does NOT represent win probability.',
    direction: candidateDirection,
    timeframe: primaryTimeframe,
    htfBias: mtf.htfBias,
    mtfSetup: mtf.mtfSetup,
    ltfTrigger: mtf.ltfTrigger,
    timeframeMatrix: mtf.tfMatrix,
    alignedTimeframes: alignedTfs,
    marketStructure: smcRegime,
    activeSession,
    inKillzone,
    signalTime: latestClosedBarTime,
    entryPrice: approvedPlan ? approvedPlan.entry : null,
    entryZoneLow: approvedPlan ? approvedPlan.entryZoneLow : null,
    entryZoneHigh: approvedPlan ? approvedPlan.entryZoneHigh : null,
    stopLoss: approvedPlan ? approvedPlan.stopLoss : null,
    tp1: approvedPlan ? approvedPlan.tp1 : null,
    tp2: approvedPlan ? approvedPlan.tp2 : null,
    tp3: approvedPlan ? approvedPlan.tp3 : null,
    pipSize,
    slPips: entryPlan ? entryPlan.slPips : FIXED_TRADE_PIPS.SL,
    tp1Pips: entryPlan ? entryPlan.tp1Pips : FIXED_TRADE_PIPS.TP1,
    tp2Pips: entryPlan ? entryPlan.tp2Pips : FIXED_TRADE_PIPS.TP2,
    tp3Pips: entryPlan ? entryPlan.tp3Pips : FIXED_TRADE_PIPS.TP3,
    riskRewardRatio: approvedPlan ? approvedPlan.riskRewardTp3 : null,
    positionUnits: approvedPlan ? approvedPlan.positionUnits : null,
    riskAmountUsd: approvedPlan ? approvedPlan.riskAmountUsd : null,
    strategies,
    gates,
    priceSource,
  };
}
