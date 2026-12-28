import {
  type AssetSymbol,
  type ConfluenceSignal,
  type Direction,
  type HypotheticalEntryPlan,
  type MarketStructureRegime,
  type ProviderStatus,
  type ResearchPresetConfig,
  type RiskProtectionState,
  type SignalAction,
  type SignalGateCheck,
  type SignalStatus,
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
  strategyConflict: boolean;
  strategies: StrategyOutput[];
  smcRegime: MarketStructureRegime;
  smcStrategy: StrategyOutput;
  obStrategy: StrategyOutput;
  rsiStrategy: StrategyOutput;
  mtf: MtfSummary;
  providerStatus: ProviderStatus;
  riskProtection?: RiskProtectionState;
  researchPreset: ResearchPresetConfig;
  entryPlan: HypotheticalEntryPlan | null;
  activeSession: TradingSessionName;
  latestClosedBarTime: number;
  lastEmittedSignalBarTime: number | null;
  priceSource: string;
}

export function validateSignalGates(input: SignalValidationInput): ConfluenceSignal {
  const {
    symbol,
    primaryTimeframe,
    candidateDirection,
    confluenceScore,
    strategyConflict,
    strategies,
    smcRegime,
    smcStrategy,
    obStrategy,
    rsiStrategy,
    mtf,
    providerStatus,
    riskProtection,
    researchPreset,
    entryPlan,
    activeSession,
    latestClosedBarTime,
    lastEmittedSignalBarTime,
    priceSource,
  } = input;

  const pipSize = providerStatus.pipSpec.pipSize;
  const rrTp1 = Number((researchPreset.tp1Pips / Math.max(1, researchPreset.slPips)).toFixed(2));
  const rrTp2 = Number((researchPreset.tp2Pips / Math.max(1, researchPreset.slPips)).toFixed(2));
  const rrTp3 = Number((researchPreset.tp3Pips / Math.max(1, researchPreset.slPips)).toFixed(2));

  // Condition 1: Valid SMC Market Structure evidence
  const smcOk =
    candidateDirection !== 'NEUTRAL' &&
    smcRegime !== 'CONSOLIDATION' &&
    smcStrategy.direction === candidateDirection &&
    smcStrategy.confirmed;

  // Condition 2: Valid OB/FVG evidence
  const obFvgOk =
    candidateDirection !== 'NEUTRAL' &&
    obStrategy.direction === candidateDirection &&
    obStrategy.confirmed;

  // Condition 3: Confirmed RSI(14) Divergence (Regular/Hidden, uninvalidated, closed candle)
  // OR documented 30M/15M/1M + OB/FVG overlap + BOS/CHoCH structural confirmation (never OB/OS alone)
  const rsiDivConfirmed =
    candidateDirection !== 'NEUTRAL' &&
    rsiStrategy.direction === candidateDirection &&
    rsiStrategy.confirmed &&
    !Boolean(rsiStrategy.metrics.invalidated);

  const hasObFvgConfluence = Boolean(
    candidateDirection === 'BULLISH'
      ? obStrategy.metrics.bullConfluence
      : candidateDirection === 'BEARISH'
        ? obStrategy.metrics.bearConfluence
        : false
  );
  const bosOrChoch =
    smcStrategy.metrics.bosDirection === candidateDirection ||
    smcStrategy.metrics.chochDirection === candidateDirection;
  const rsiOpposing =
    candidateDirection !== 'NEUTRAL' &&
    rsiStrategy.direction !== 'NEUTRAL' &&
    rsiStrategy.direction !== candidateDirection;
  const alternativeEvidenceAvailable =
    !rsiDivConfirmed &&
    !rsiOpposing &&
    !Boolean(rsiStrategy.metrics.invalidated) &&
    smcOk &&
    obFvgOk &&
    hasObFvgConfluence &&
    bosOrChoch &&
    mtf.mtfSetup === candidateDirection &&
    mtf.supplementary1m === candidateDirection;

  const alternativeConfirmationEvidence = alternativeEvidenceAvailable
    ? `Alternative structural confluence: Confirmed ${smcStrategy.metrics.bosChochLabel} + ${candidateDirection} OB/FVG overlap + aligned 30M/15M & 1M closed candles (RSI(14)=${String(rsiStrategy.metrics.rsi14 ?? 'N/A')}, non-opposing).`
    : null;

  const rsiOrAltOk = rsiDivConfirmed || alternativeEvidenceAvailable;

  // Condition 4: Closed-candle validation (never incomplete candles)
  const closedCandleOk =
    mtf.latestBarIsClosed &&
    Boolean(smcStrategy.metrics.closedCandleConfirmed || obStrategy.metrics.closedCandleConfirmed || rsiStrategy.metrics.closedCandleConfirmed) &&
    mtf.ltfTrigger === candidateDirection;

  // Condition 5: No critical data-quality errors
  const dataQualityOk = providerStatus.entryAllowed && mtf.criticalDataQualityError === null;

  // Multi-Timeframe Conflict Check (explicit CONFLICT status when timeframes disagree)
  const hasConflict = mtf.hasTimeframeConflict || strategyConflict;
  const conflictParts: string[] = [];
  if (mtf.conflictDetails) conflictParts.push(mtf.conflictDetails);
  if (strategyConflict) conflictParts.push('Confirmed opposing directions inside the 3 strategy modules');
  const conflictDetails = conflictParts.length > 0 ? conflictParts.join(' | ') : null;

  // Require aligned HTF & MTF (never enter against HTF or MTF)
  const mtfAlignmentOk =
    !hasConflict &&
    candidateDirection !== 'NEUTRAL' &&
    (mtf.htfBias === candidateDirection || mtf.htfBias === 'NEUTRAL') &&
    (mtf.mtfSetup === candidateDirection || mtf.mtfSetup === 'NEUTRAL');

  const riskProtectionOk =
    !riskProtection || (!riskProtection.dailyLossLocked && !riskProtection.drawdownLocked);

  const notDuplicateBar =
    lastEmittedSignalBarTime === null || latestClosedBarTime > lastEmittedSignalBarTime;

  const gates: SignalGateCheck[] = [
    {
      name: '1. SMC Market Structure Evidence',
      passed: smcOk,
      detail: smcOk
        ? `${String(smcStrategy.metrics.bosChochLabel)} (${String(smcStrategy.metrics.swingSequence)}) confirmed`
        : smcStrategy.unconfirmedConditions[0] || `Structure ${smcRegime.replace(/_/g, ' ')} not confirmed`,
    },
    {
      name: '2. Order Blocks & FVG Evidence',
      passed: obFvgOk,
      detail: obFvgOk
        ? `${String(obStrategy.metrics.obStatus)} | ${String(obStrategy.metrics.fvgStatus)}`
        : obStrategy.unconfirmedConditions[0] || 'Awaiting confirmed OB/FVG closed-candle reaction',
    },
    {
      name: '3. RSI(14) Divergence Confirmation',
      passed: rsiOrAltOk,
      detail: rsiDivConfirmed
        ? `${String(rsiStrategy.metrics.divergenceStatus)} (RSI ${String(rsiStrategy.metrics.rsi14 ?? 'N/A')} · ${String(rsiStrategy.metrics.rsiSwings ?? '')})`
        : alternativeConfirmationEvidence ||
          rsiStrategy.unconfirmedConditions[0] ||
          'No confirmed Regular or Hidden RSI(14) divergence on closed candles',
    },
    {
      name: '4. Closed-Candle Validation (5M Entry)',
      passed: closedCandleOk,
      detail: closedCandleOk
        ? `Closed ${primaryTimeframe.toUpperCase()} confirmation (${mtf.ltfTrigger}); 1M supp: ${mtf.supplementary1m}`
        : `Incomplete or unconfirmed ${primaryTimeframe.toUpperCase()} close (trigger: ${mtf.ltfTrigger}, 1M supp: ${mtf.supplementary1m})`,
    },
    {
      name: '5. Data Quality & Feed Integrity',
      passed: dataQualityOk,
      detail: dataQualityOk
        ? `Feed LIVE (${providerStatus.primarySource}) · ${primaryTimeframe.toUpperCase()} DQ: ${mtf.tfMatrix[primaryTimeframe].dataQuality}`
        : providerStatus.entryBlockedReason || mtf.criticalDataQualityError || 'Critical data-quality error',
    },
    {
      name: 'Multi-Timeframe Agreement (1D–1M)',
      passed: mtfAlignmentOk,
      detail: hasConflict
        ? `CONFLICT: ${conflictDetails}`
        : `HTF(1D/4H/1H)=${mtf.htfBias}, MTF(30M/15M)=${mtf.mtfSetup}, 5M=${mtf.tfMatrix['5m'].direction}, 1M(supp)=${mtf.supplementary1m}`,
    },
    {
      name: 'Risk Limits & Deduplication',
      passed: riskProtectionOk && notDuplicateBar,
      detail: !riskProtectionOk
        ? 'Daily loss or max drawdown research limit reached'
        : !notDuplicateBar
          ? 'Already evaluated/logged for current closed 5M candle'
          : `Preset ${researchPreset.slPips}p SL / ${researchPreset.tp1Pips}/${researchPreset.tp2Pips}/${researchPreset.tp3Pips}p TP (${rrTp1}/${rrTp2}/${rrTp3}R)`,
    },
  ];

  const allPassed = gates.every((g) => g.passed) && entryPlan !== null;

  let action: SignalAction = 'WAITING';
  let signalStatus: SignalStatus = 'WAITING';
  let statusLabel = 'WAITING';
  let reasonForSignal = '';

  if (!dataQualityOk) {
    signalStatus = 'WAITING';
    statusLabel = providerStatus.health === 'DELAYED' ? 'DATA DELAYED' : 'DATA DISCONNECTED';
    reasonForSignal =
      providerStatus.entryBlockedReason ||
      mtf.criticalDataQualityError ||
      'Critical market data issue; educational signals paused until integrity is restored.';
  } else if (!riskProtectionOk) {
    signalStatus = 'WAITING';
    statusLabel = 'RISK LIMIT LOCKOUT';
    reasonForSignal = 'Configured paper research daily loss or maximum drawdown cap has been reached.';
  } else if (hasConflict && !allPassed) {
    signalStatus = 'CONFLICT';
    statusLabel = 'CONFLICT';
    reasonForSignal = `Timeframe/strategy disagreement: ${conflictDetails}. Waiting for directional alignment.`;
  } else if (allPassed && entryPlan) {
    action = entryPlan.direction;
    signalStatus = entryPlan.direction;
    statusLabel = `CONFIRMED ${entryPlan.direction} (5M PAPER)`;
    reasonForSignal = `${entryPlan.direction} 5M setup confirmed: ${String(
      smcStrategy.metrics.bosChochLabel
    )}, ${String(obStrategy.metrics.obStatus)} / ${String(obStrategy.metrics.fvgStatus)}, and ${
      rsiDivConfirmed
        ? `${String(rsiStrategy.metrics.divergenceStatus)} (RSI ${String(rsiStrategy.metrics.rsi14 ?? '')})`
        : 'documented OB/FVG confluence + BOS + 30M/15M/1M alignment'
    } (HTF=${mtf.htfBias}, MTF=${mtf.mtfSetup}). Educational paper simulation only.`;
  } else {
    signalStatus = 'WAITING';
    statusLabel = 'WAITING';
    const pendingList = gates.filter((g) => !g.passed).map((g) => g.name.replace(/^\d+\.\s*/, ''));
    reasonForSignal = `Insufficient evidence on closed ${primaryTimeframe.toUpperCase()} candle. Waiting for: ${pendingList.join(
      ', '
    )}.`;
  }

  const confirmedCount = strategies.filter(
    (s) => candidateDirection !== 'NEUTRAL' && s.direction === candidateDirection && s.confirmed
  ).length;
  const strategyConfirmationSummary = rsiDivConfirmed
    ? `${confirmedCount}/3 Strategies Confirmed (SMC + OB/FVG + RSI(14) Divergence)`
    : alternativeEvidenceAvailable
      ? `2/3 Confirmed + Structural Confluence (SMC + OB/FVG + MTF/1M)`
      : `${confirmedCount}/3 Strategies Confirmed (${signalStatus})`;

  const approvedPlan = allPassed && entryPlan ? entryPlan : null;

  return {
    symbol,
    action,
    signalStatus,
    statusLabel,
    reasonForSignal,
    strategyConfirmationSummary,
    alternativeConfirmationEvidence,
    confluenceScore,
    scoreDisclaimer:
      'Educational score (0-100) measures 3-strategy closed-candle alignment intensity only — it does NOT represent win probability or guarantee profit.',
    direction: candidateDirection,
    timeframe: primaryTimeframe,
    htfBias: mtf.htfBias,
    mtfSetup: mtf.mtfSetup,
    ltfTrigger: mtf.ltfTrigger,
    supplementary1m: mtf.supplementary1m,
    timeframeMatrix: mtf.tfMatrix,
    alignedTimeframes: mtf.alignedTimeframes,
    hasTimeframeConflict: hasConflict,
    conflictDetails,
    marketStructure: smcRegime,
    activeSession,
    signalTime: latestClosedBarTime,
    entryPrice: approvedPlan ? approvedPlan.entry : null,
    entryZoneLow: approvedPlan ? approvedPlan.entryZoneLow : null,
    entryZoneHigh: approvedPlan ? approvedPlan.entryZoneHigh : null,
    stopLoss: approvedPlan ? approvedPlan.stopLoss : null,
    tp1: approvedPlan ? approvedPlan.tp1 : null,
    tp2: approvedPlan ? approvedPlan.tp2 : null,
    tp3: approvedPlan ? approvedPlan.tp3 : null,
    pipSize,
    slPips: researchPreset.slPips,
    tp1Pips: researchPreset.tp1Pips,
    tp2Pips: researchPreset.tp2Pips,
    tp3Pips: researchPreset.tp3Pips,
    rrTp1,
    rrTp2,
    rrTp3,
    riskRewardRatio: approvedPlan ? approvedPlan.riskRewardTp3 : null,
    positionUnits: approvedPlan ? approvedPlan.positionUnits : null,
    riskAmountUsd: approvedPlan ? approvedPlan.riskAmountUsd : null,
    strategies,
    gates,
    priceSource,
  };
}
