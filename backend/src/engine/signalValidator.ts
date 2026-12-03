import type {
  AssetSymbol,
  ConfluenceSignal,
  Direction,
  MarketStructureRegime,
  ProviderStatus,
  SignalAction,
  SignalGateCheck,
  StrategyOutput,
  Timeframe,
  TradingSessionName,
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
  killzoneStrategy: StrategyOutput;
  riskStrategy: StrategyOutput;
  obStrategy: StrategyOutput;
  fibStrategy: StrategyOutput;
  sweepStrategy: StrategyOutput;
  mtf: MtfSummary;
  providerStatus: ProviderStatus;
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
    killzoneStrategy,
    riskStrategy,
    obStrategy,
    fibStrategy,
    sweepStrategy,
    mtf,
    providerStatus,
    latestClosedBarTime,
    lastEmittedSignalBarTime,
    priceSource,
  } = input;

  const activeSession = (killzoneStrategy.metrics.session as TradingSessionName) || 'OFF_SESSION';
  const inKillzone = Boolean(killzoneStrategy.metrics.inKillzone);
  const entryPlan = riskStrategy.zones?.entryPlan || null;

  const hasValidEntryZone =
    candidateDirection !== 'NEUTRAL' &&
    ((obStrategy.direction === candidateDirection && obStrategy.confirmed) ||
      (fibStrategy.direction === candidateDirection && fibStrategy.confirmed) ||
      (sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed));

  const hasConfirmedTrigger =
    candidateDirection !== 'NEUTRAL' &&
    alignedConfirmedCount >= 3 &&
    (mtf.ltfTrigger === candidateDirection ||
      (sweepStrategy.direction === candidateDirection && sweepStrategy.confirmed));

  const noHtfConflict =
    candidateDirection !== 'NEUTRAL' &&
    (mtf.htfBias === candidateDirection || mtf.htfBias === 'NEUTRAL') &&
    opposingConfirmedScore <= 18;

  const notDuplicateBar =
    lastEmittedSignalBarTime === null || latestClosedBarTime > lastEmittedSignalBarTime;

  const gates: SignalGateCheck[] = [
    {
      name: 'Market Data Integrity',
      passed: providerStatus.entryAllowed,
      detail: providerStatus.entryAllowed
        ? `Live feed healthy (${providerStatus.primarySource})`
        : providerStatus.entryBlockedReason || 'Data disconnected or delayed',
    },
    {
      name: 'Confluence Score Threshold',
      passed: confluenceScore >= CONFLUENCE_THRESHOLD,
      detail: `${confluenceScore}/100 (minimum ${CONFLUENCE_THRESHOLD} required)`,
    },
    {
      name: 'Non-Conflicting MTF Bias',
      passed: noHtfConflict,
      detail: `HTF=${mtf.htfBias}, Candidate=${candidateDirection}, OpposingWeight=${opposingConfirmedScore}`,
    },
    {
      name: 'Valid Institutional Entry Zone',
      passed: hasValidEntryZone,
      detail: hasValidEntryZone
        ? 'Price inside aligned OB/FVG, OTE pocket, or Turtle Soup sweep reclaim'
        : 'Price has not reached a confirmed OB/FVG/OTE entry zone',
    },
    {
      name: 'Closed-Candle Trigger Confirmation',
      passed: hasConfirmedTrigger,
      detail: `Confirmed aligned strategies: ${alignedConfirmedCount}/8, LTF trigger: ${mtf.ltfTrigger}`,
    },
    {
      name: 'Risk-to-Reward & Structural SL',
      passed: entryPlan !== null && riskStrategy.confirmed,
      detail: entryPlan
        ? `SL ${entryPlan.stopLoss}, TP1 ${entryPlan.riskRewardTp1}R, TP2 ${entryPlan.riskRewardTp2}R`
        : 'No valid structural invalidation & R:R >= 1.45R',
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
  } else if (allPassed && entryPlan) {
    action = entryPlan.direction;
    statusLabel = `CONFIRMED ${entryPlan.direction}`;
  } else if (!hasValidEntryZone) {
    statusLabel = 'WAITING FOR VALID ENTRY ZONE';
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
    riskRewardRatio: approvedPlan ? approvedPlan.riskRewardTp2 : null,
    positionUnits: approvedPlan ? approvedPlan.positionUnits : null,
    riskAmountUsd: approvedPlan ? approvedPlan.riskAmountUsd : null,
    strategies,
    gates,
    priceSource,
  };
}
