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

  // Condition 1: Valid SMC Market Structure evidence (must be BULLISH or BEARISH, never MIXED/NEUTRAL)
  const validDir = candidateDirection === 'BULLISH' || candidateDirection === 'BEARISH';
  const smcOk =
    validDir &&
    smcRegime !== 'CONSOLIDATION' &&
    smcStrategy.finalDirection === candidateDirection &&
    smcStrategy.confirmed;

  // Condition 2: Valid OB/FVG evidence
  const obFvgOk =
    validDir &&
    obStrategy.finalDirection === candidateDirection &&
    obStrategy.confirmed;

  // Condition 3: Valid RSI(14) Divergence confirmation (all 3 required strategies must confirm; no unconfirmed bypass)
  const rsiDivOk =
    validDir &&
    rsiStrategy.finalDirection === candidateDirection &&
    rsiStrategy.confirmed &&
    !Boolean(rsiStrategy.metrics.invalidated);

  // Condition 4: Closed-candle validation (never incomplete candles)
  const closedCandleOk =
    validDir &&
    mtf.latestBarIsClosed &&
    Boolean(smcStrategy.metrics.closedCandleConfirmed) &&
    Boolean(obStrategy.metrics.closedCandleConfirmed) &&
    Boolean(rsiStrategy.metrics.closedCandleConfirmed) &&
    mtf.ltfTrigger === candidateDirection;

  // Condition 5: No critical data-quality errors
  const dataQualityOk = providerStatus.entryAllowed && mtf.criticalDataQualityError === null;

  // Conflict check across timeframes (HTF vs 5M / MTF) and strategies (opposing directions)
  const hasConflict = mtf.hasTimeframeConflict || strategyConflict;
  const conflictParts: string[] = [];
  if (mtf.conflictDetails) conflictParts.push(mtf.conflictDetails);
  if (strategyConflict) conflictParts.push('Strategies contain opposing directional signals');
  const conflictDetails = conflictParts.length > 0 ? conflictParts.join(' | ') : null;

  const mtfAlignmentOk =
    !hasConflict &&
    validDir &&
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
        : `${smcStrategy.finalDirection} · ${smcStrategy.unconfirmedConditions[0] || smcStrategy.explanation}`,
    },
    {
      name: '2. Order Blocks & FVG Evidence',
      passed: obFvgOk,
      detail: obFvgOk
        ? `${String(obStrategy.metrics.obStatus)} | ${String(obStrategy.metrics.fvgStatus)}`
        : `${obStrategy.finalDirection} · ${obStrategy.unconfirmedConditions[0] || 'Awaiting confirmed OB/FVG closed-candle reaction'}`,
    },
    {
      name: '3. RSI(14) Divergence Confirmation',
      passed: rsiDivOk,
      detail: rsiDivOk
        ? `${String(rsiStrategy.metrics.divergenceStatus)} (RSI ${String(rsiStrategy.metrics.rsi14 ?? 'N/A')} · ${String(rsiStrategy.metrics.rsiSwings ?? '')})`
        : `${rsiStrategy.finalDirection} · ${rsiStrategy.unconfirmedConditions[0] || 'No confirmed Regular or Hidden RSI(14) divergence on closed candles'}`,
    },
    {
      name: '4. Closed-Candle Validation (5M Entry)',
      passed: closedCandleOk,
      detail: closedCandleOk
        ? `Closed ${primaryTimeframe.toUpperCase()} confirmation across all 3 modules (${mtf.ltfTrigger}); 1M supp: ${mtf.supplementary1m}`
        : `Incomplete or partial ${primaryTimeframe.toUpperCase()} close (trigger: ${mtf.ltfTrigger}, 1M supp: ${mtf.supplementary1m})`,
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
  } else if (hasConflict && !allPassed) {
    signalStatus = 'CONFLICT';
    statusLabel = 'CONFLICT';
    reasonForSignal = `Entry blocked by directional CONFLICT: ${conflictDetails}. All higher timeframes and 5M strategies must align cleanly.`;
  } else if (!riskProtectionOk) {
    signalStatus = 'WAITING';
    statusLabel = 'RISK LIMIT LOCKOUT';
    reasonForSignal = 'Configured paper research daily loss or maximum drawdown cap has been reached.';
  } else if (allPassed && entryPlan) {
    action = entryPlan.direction;
    signalStatus = entryPlan.direction;
    statusLabel = `CONFIRMED ${entryPlan.direction} (5M PAPER)`;
    reasonForSignal = `${entryPlan.direction} 5M setup confirmed across all 3 modules: ${String(
      smcStrategy.metrics.bosChochLabel
    )}, ${String(obStrategy.metrics.obStatus)} / ${String(obStrategy.metrics.fvgStatus)}, and ${String(
      rsiStrategy.metrics.divergenceStatus
    )} (RSI ${String(rsiStrategy.metrics.rsi14 ?? '')}) with HTF=${mtf.htfBias}, MTF=${mtf.mtfSetup}. Educational paper simulation only.`;
  } else {
    signalStatus = 'WAITING';
    statusLabel = 'WAITING';
    const pendingList = gates.filter((g) => !g.passed).map((g) => g.name.replace(/^\d+\.\s*/, ''));
    reasonForSignal = `All 3 confirmation gates are required before BUY/SELL. Currently WAITING for: ${pendingList.join(
      ', '
    )}.`;
  }

  const confirmedCount = strategies.filter(
    (s) => validDir && s.finalDirection === candidateDirection && s.confirmed
  ).length;
  const strategyConfirmationSummary = allPassed
    ? `3/3 Strategies Confirmed (${action})`
    : `${confirmedCount}/3 Strategies Confirmed (${signalStatus})`;

  const mixedOrUnconfirmedReasons = strategies
    .filter((s) => !s.confirmed || s.finalDirection === 'MIXED' || s.finalDirection === 'NEUTRAL')
    .map(
      (s) =>
        `${s.name} is ${s.finalDirection} (${s.confirmed ? 'CONFIRMED' : 'UNCONFIRMED'}): ${
          s.unconfirmedConditions[0] || s.explanation
        }`
    );

  const blockingReasons: string[] = [];
  if (!dataQualityOk) {
    blockingReasons.push(
      providerStatus.entryBlockedReason || mtf.criticalDataQualityError || 'Market feed disconnected or stale'
    );
  }
  if (hasConflict && conflictDetails) {
    blockingReasons.push(`Directional Conflict: ${conflictDetails}`);
  }
  if (!riskProtectionOk) {
    blockingReasons.push('Paper risk protection lock active (daily loss or max drawdown limit reached)');
  }
  for (const r of mixedOrUnconfirmedReasons) {
    blockingReasons.push(r);
  }
  if (
    !closedCandleOk &&
    smcOk &&
    obFvgOk &&
    rsiDivOk
  ) {
    blockingReasons.push(
      `5M closed-candle trigger mismatch (${mtf.ltfTrigger} vs ${candidateDirection}); awaiting aligned 5M close`
    );
  }
  if (!notDuplicateBar && smcOk && obFvgOk && rsiDivOk && !hasConflict) {
    blockingReasons.push('Current closed 5M candle has already been evaluated (duplicate signal guard)');
  }

  const whyNoTrade = {
    blocked: !allPassed,
    decision: signalStatus,
    headline: allPassed
      ? `${action} setup verified — all 3 strategies & 7-TF confirmation gates passed`
      : signalStatus === 'CONFLICT'
        ? `NO TRADE — CONFLICT between timeframe/strategy directions (${conflictDetails})`
        : !dataQualityOk
          ? `NO TRADE — ${statusLabel}`
          : !riskProtectionOk
            ? 'NO TRADE — RISK LIMIT LOCKOUT'
            : `NO TRADE — WAITING for all 3 strategy confirmations (${confirmedCount}/3 ready)`,
    reasons: allPassed
      ? ['All 3 institutional strategies (SMC, OB/FVG, RSI(14) Divergence) and 5M closed-candle gates passed.']
      : blockingReasons.length > 0
        ? blockingReasons
        : [reasonForSignal],
    missingConfirmations: strategies
      .filter((s) => !s.confirmed)
      .map((s) => `${s.name} (${s.finalDirection}): ${s.unconfirmedConditions[0] || 'Unconfirmed'}`),
    conflicts: conflictParts,
    historicalVsCurrentNote:
      'Historical swings, unmitigated Order Blocks/FVGs, and past divergence pivots provide background context only — they NEVER trigger a BUY or SELL without current closed-candle confirmation.',
  };

  const approvedPlan = allPassed && entryPlan ? entryPlan : null;

  return {
    symbol,
    action,
    signalStatus,
    statusLabel,
    reasonForSignal,
    whyNoTrade,
    strategyConfirmationSummary,
    alternativeConfirmationEvidence: null,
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
