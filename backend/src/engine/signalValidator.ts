import {
  type AssetSymbol,
  type ConfluenceSignal,
  type Direction,
  type EnabledStrategiesConfig,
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
  enabledStrategies: EnabledStrategiesConfig;
  activeStrategyCount: number;
  availableScore: number;
  earnedScore: number;
  confirmationPct: number;
  enabledStrategyNames: string[];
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
    enabledStrategies,
    activeStrategyCount,
    availableScore,
    earnedScore,
    confirmationPct,
    enabledStrategyNames,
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

  const validDir = candidateDirection === 'BULLISH' || candidateDirection === 'BEARISH';
  const enabledList = strategies.filter((s) => s.enabled);

  // Build active confirmation gates strictly for ENABLED strategies (disabled strategies excluded!)
  const gates: SignalGateCheck[] = [];
  let gateIndex = 1;

  const smcOk =
    !enabledStrategies.smc_structure ||
    (validDir &&
      smcRegime !== 'CONSOLIDATION' &&
      smcStrategy.finalDirection === candidateDirection &&
      smcStrategy.confirmed);

  if (enabledStrategies.smc_structure) {
    gates.push({
      name: `${gateIndex++}. SMC Market Structure Evidence`,
      passed: smcOk,
      detail: smcOk
        ? `${String(smcStrategy.metrics.bosChochLabel)} (${String(smcStrategy.metrics.swingSequence)}) confirmed`
        : `${smcStrategy.finalDirection} · ${smcStrategy.unconfirmedConditions[0] || smcStrategy.explanation}`,
    });
  }

  const obFvgOk =
    !enabledStrategies.ob_fvg ||
    (validDir && obStrategy.finalDirection === candidateDirection && obStrategy.confirmed);

  if (enabledStrategies.ob_fvg) {
    gates.push({
      name: `${gateIndex++}. Order Blocks & FVG Evidence`,
      passed: obFvgOk,
      detail: obFvgOk
        ? `${String(obStrategy.metrics.obStatus)} | ${String(obStrategy.metrics.fvgStatus)}`
        : `${obStrategy.finalDirection} · ${obStrategy.unconfirmedConditions[0] || 'Awaiting confirmed OB/FVG closed-candle reaction'}`,
    });
  }

  const rsiDivOk =
    !enabledStrategies.rsi_divergence ||
    (validDir &&
      rsiStrategy.finalDirection === candidateDirection &&
      rsiStrategy.confirmed &&
      !Boolean(rsiStrategy.metrics.invalidated));

  if (enabledStrategies.rsi_divergence) {
    gates.push({
      name: `${gateIndex++}. RSI(14) Divergence Confirmation`,
      passed: rsiDivOk,
      detail: rsiDivOk
        ? `${String(rsiStrategy.metrics.divergenceStatus)} (RSI ${String(rsiStrategy.metrics.rsi14 ?? 'N/A')} · ${String(rsiStrategy.metrics.rsiSwings ?? '')})`
        : `${rsiStrategy.finalDirection} · ${rsiStrategy.unconfirmedConditions[0] || 'No confirmed Regular or Hidden RSI(14) divergence on closed candles'}`,
    });
  }

  // Condition: Closed-candle validation across ONLY enabled strategies + 5M entry bar
  const closedCandleOk =
    validDir &&
    mtf.latestBarIsClosed &&
    enabledList.every((s) => Boolean(s.metrics.closedCandleConfirmed)) &&
    mtf.ltfTrigger === candidateDirection;

  // Condition: No critical data-quality errors
  const dataQualityOk = providerStatus.entryAllowed && mtf.criticalDataQualityError === null;

  // Conflict check across timeframes (HTF vs 5M / MTF) and ENABLED strategies
  const hasConflict = mtf.hasTimeframeConflict || strategyConflict;
  const conflictParts: string[] = [];
  if (mtf.conflictDetails) conflictParts.push(mtf.conflictDetails);
  if (strategyConflict) conflictParts.push('Enabled strategies contain opposing directional signals');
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

  gates.push(
    {
      name: `${gateIndex++}. Closed-Candle Validation (5M Entry)`,
      passed: closedCandleOk,
      detail: closedCandleOk
        ? `Closed ${primaryTimeframe.toUpperCase()} confirmation across ${activeStrategyCount}/${activeStrategyCount} enabled module(s) (${mtf.ltfTrigger})`
        : `Incomplete or unaligned ${primaryTimeframe.toUpperCase()} close (trigger: ${mtf.ltfTrigger}, 1M supp: ${mtf.supplementary1m})`,
    },
    {
      name: `${gateIndex++}. Data Quality & Feed Integrity`,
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
    }
  );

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
    reasonForSignal = `Entry blocked by directional CONFLICT: ${conflictDetails}. Enabled strategies and 7-TF bias must agree.`;
  } else if (!riskProtectionOk) {
    signalStatus = 'WAITING';
    statusLabel = 'RISK LIMIT LOCKOUT';
    reasonForSignal = 'Configured paper research daily loss or maximum drawdown cap has been reached.';
  } else if (allPassed && entryPlan) {
    action = entryPlan.direction;
    signalStatus = entryPlan.direction;
    statusLabel = `CONFIRMED ${entryPlan.direction} (${activeStrategyCount}/3 ACTIVE · 5M)`;
    reasonForSignal = `${entryPlan.direction} 5M setup confirmed across all ${activeStrategyCount} enabled module(s) [${enabledStrategyNames.join(
      ', '
    )}] (${earnedScore}/${availableScore} pts · ${confirmationPct}%, HTF=${mtf.htfBias}, MTF=${mtf.mtfSetup}). Educational paper simulation only.`;
  } else {
    signalStatus = 'WAITING';
    statusLabel = 'WAITING';
    const pendingList = gates.filter((g) => !g.passed).map((g) => g.name.replace(/^\d+\.\s*/, ''));
    reasonForSignal = `Active [${enabledStrategyNames.join(', ')}] (${activeStrategyCount}/3) awaiting confirmation on closed ${primaryTimeframe.toUpperCase()} candle: ${pendingList.join(
      ', '
    )}.`;
  }

  const confirmedCount = enabledList.filter(
    (s) => validDir && s.finalDirection === candidateDirection && s.confirmed
  ).length;

  const strategyConfirmationSummary = allPassed
    ? `${confirmedCount}/${activeStrategyCount} Enabled Confirmed (${action} · ${earnedScore}/${availableScore} pts)`
    : `${confirmedCount}/${activeStrategyCount} Enabled Confirmed (${signalStatus} · ${earnedScore}/${availableScore} pts)`;

  const mixedOrUnconfirmedReasons = enabledList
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
  if (!closedCandleOk && smcOk && obFvgOk && rsiDivOk) {
    blockingReasons.push(
      `5M closed-candle trigger mismatch (${mtf.ltfTrigger} vs ${candidateDirection}); awaiting aligned 5M close`
    );
  }
  if (!notDuplicateBar && smcOk && obFvgOk && rsiDivOk && !hasConflict) {
    blockingReasons.push('Current closed 5M candle has already been evaluated (duplicate signal guard)');
  }

  const reliabilityPrefix =
    activeStrategyCount < 3
      ? `Active mode uses ${activeStrategyCount}/3 strategy (${availableScore} pts max) — lower multi-pillar confirmation than full 3/3 confluence.`
      : 'Full 3/3 institutional strategy configuration active (100 pts max).';

  const whyNoTrade = {
    blocked: !allPassed,
    decision: signalStatus,
    headline: allPassed
      ? `${action} setup verified — ${activeStrategyCount}/${activeStrategyCount} enabled module(s) & required gates passed`
      : signalStatus === 'CONFLICT'
        ? `NO TRADE — CONFLICT between timeframe/enabled strategy directions (${conflictDetails})`
        : !dataQualityOk
          ? `NO TRADE — ${statusLabel}`
          : !riskProtectionOk
            ? 'NO TRADE — RISK LIMIT LOCKOUT'
            : `NO TRADE — WAITING for enabled confirmations (${confirmedCount}/${activeStrategyCount} ready)`,
    reasons: allPassed
      ? [`Enabled modules (${enabledStrategyNames.join(', ')}) and 5M closed-candle gates passed.`]
      : blockingReasons.length > 0
        ? blockingReasons
        : [reasonForSignal],
    missingConfirmations: enabledList
      .filter((s) => !s.confirmed)
      .map((s) => `${s.name} (${s.finalDirection}): ${s.unconfirmedConditions[0] || 'Unconfirmed'}`),
    conflicts: conflictParts,
    historicalVsCurrentNote: `${reliabilityPrefix} Historical swings, unmitigated zones, and past divergence pivots provide context only — they NEVER trigger a BUY or SELL without current closed-candle confirmation.`,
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
    enabledStrategies,
    activeStrategyCount,
    availableScore,
    earnedScore,
    confirmationPct,
    enabledStrategyNames,
    confluenceScore,
    scoreDisclaimer:
      activeStrategyCount < 3
        ? `Dynamic score (${earnedScore}/${availableScore} pts · ${confirmationPct}%) reflects ${activeStrategyCount}/3 active strategy alignment only — it does NOT represent win probability and carries narrower confirmation than full 3/3 mode.`
        : `Dynamic score (${earnedScore}/${availableScore} pts · ${confirmationPct}%) measures 3/3 closed-candle alignment intensity only — it does NOT represent win probability or guarantee profit.`,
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
