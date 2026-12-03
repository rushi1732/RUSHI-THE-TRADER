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

  const hasValidEntryZone =
    candidateDirection !== 'NEUTRAL' &&
    ((obStrategy.direction === candidateDirection && obStrategy.confirmed) ||
      (fibStrategy.direction === candidateDirection && fibStrategy.confirmed) ||
      (sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed));

  const structureConfirmed =
    candidateDirection !== 'NEUTRAL' &&
    smcRegime !== 'CONSOLIDATION' &&
    smcStrategy.direction === candidateDirection &&
    smcStrategy.confirmed;

  const liquidityConfirmed =
    candidateDirection !== 'NEUTRAL' &&
    ((sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed) ||
      (heatmapStrategy.direction === candidateDirection && heatmapStrategy.confirmed));

  const hasConfirmedTrigger =
    candidateDirection !== 'NEUTRAL' &&
    alignedConfirmedCount >= 3 &&
    (mtf.ltfTrigger === candidateDirection ||
      (sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed));

  const noHtfConflict =
    candidateDirection !== 'NEUTRAL' &&
    (mtf.htfBias === candidateDirection || mtf.htfBias === 'NEUTRAL') &&
    opposingConfirmedScore <= 18;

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
      name: '8-Strategy Confluence Threshold',
      passed: confluenceScore >= CONFLUENCE_THRESHOLD,
      detail: `${confluenceScore}/100 (minimum ${CONFLUENCE_THRESHOLD} required)`,
    },
    {
      name: 'Multi-Timeframe Alignment',
      passed: noHtfConflict,
      detail: `HTF=${mtf.htfBias}, MTF=${mtf.mtfSetup}, Candidate=${candidateDirection}, Opposing=${opposingConfirmedScore}`,
    },
    {
      name: 'Market Structure Confirmation',
      passed: structureConfirmed,
      detail: structureConfirmed
        ? `${smcRegime.replace(/_/g, ' ')} confirmed`
        : `Structure ${smcRegime.replace(/_/g, ' ')} not confirmed in ${candidateDirection} direction`,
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
      detail: hasValidEntryZone
        ? 'Price inside aligned OB/FVG, OTE pocket, or Turtle Soup sweep reclaim'
        : 'Price has not reached a confirmed OB/FVG/OTE entry zone',
    },
    {
      name: 'Closed-Candle Trigger Closure',
      passed: hasConfirmedTrigger,
      detail: `Confirmed aligned strategies: ${alignedConfirmedCount}/8, LTF trigger: ${mtf.ltfTrigger}`,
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
