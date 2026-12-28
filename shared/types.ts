export type AssetSymbol = 'XAUUSD' | 'BTCUSD';

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export const SUPPORTED_ASSETS: readonly AssetSymbol[] = ['XAUUSD', 'BTCUSD'] as const;
export const SUPPORTED_TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;
export const ANALYSIS_TIMEFRAMES_DESC: readonly Timeframe[] = ['1d', '4h', '1h', '30m', '15m', '5m', '1m'] as const;

/**
 * Default hypothetical research reference values (configurable at runtime).
 * NOT guaranteed or suitable live-trading settings.
 */
export const FIXED_TRADE_PIPS = {
  SL: 150,
  TP1: 200,
  TP2: 300,
  TP3: 500,
} as const;

export const PAPER_EXECUTION_TIMEFRAME: Timeframe = '5m';

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export type DataQualityStatus = 'GOOD' | 'LIMITED' | 'STALE' | 'MISSING';

export interface InstrumentPipSpec {
  symbol: AssetSymbol;
  pipSize: number;
  pointSize: number;
  pricePrecision: number;
  providerRule: string;
}

export interface ResearchPresetConfig {
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
}

export interface RiskProtectionState {
  maxRiskPerTradeUsd: number;
  maxDailyLossUsd: number;
  dailyRealizedPnlUsd: number;
  dailyLossRemainingUsd: number;
  dailyLossLocked: boolean;
  maxDrawdownPct: number;
  currentDrawdownPct: number;
  drawdownLocked: boolean;
  tp1ClosePct: number;
  tp2ClosePct: number;
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
}

export interface Candle {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  /** Bar open timestamp in UTC milliseconds */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** True only once time + TIMEFRAME_MS[timeframe] <= serverNow */
  isClosed: boolean;
  source: string;
}

export interface LiveQuote {
  symbol: AssetSymbol;
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  timestamp: number;
  source: string;
  transport: 'WS' | 'REST';
}

export type DataHealthState = 'LIVE' | 'DELAYED' | 'DISCONNECTED';

export interface ProviderStatus {
  symbol: AssetSymbol;
  health: DataHealthState;
  primarySource: string;
  activeTransport: 'WS' | 'REST';
  lastTickAt: number | null;
  lastClosedCandleAt: Record<Timeframe, number | null>;
  latencyMs: number | null;
  tickCount: number;
  duplicateTicksDropped: number;
  missingCandlesDetected: number;
  reconnectAttempts: number;
  rateLimitBackoffs: number;
  errorMessage: string | null;
  entryAllowed: boolean;
  entryBlockedReason: string | null;
  pipSpec: InstrumentPipSpec;
}

export type Direction = 'BULLISH' | 'BEARISH' | 'MIXED' | 'NEUTRAL';
export type ConfirmedDirection = 'BULLISH' | 'BEARISH' | 'NONE';

/** Strictly the 3 institutional strategies retained in RUSHI THE TRADER */
export type StrategyId = 'smc_structure' | 'ob_fvg' | 'rsi_divergence';

export const ACTIVE_STRATEGY_IDS: readonly StrategyId[] = [
  'smc_structure',
  'ob_fvg',
  'rsi_divergence',
] as const;

export const STRATEGY_WEIGHTS: Record<StrategyId, number> = {
  smc_structure: 36,
  ob_fvg: 34,
  rsi_divergence: 30,
};

export const STRATEGY_DISPLAY_NAMES: Record<StrategyId, string> = {
  smc_structure: 'SMC Market Structure',
  ob_fvg: 'Order Blocks & FVG',
  rsi_divergence: 'RSI(14) DIVERGENCE',
};

export type EnabledStrategiesConfig = Record<StrategyId, boolean>;

export const DEFAULT_ENABLED_STRATEGIES: EnabledStrategiesConfig = {
  smc_structure: true,
  ob_fvg: true,
  rsi_divergence: true,
};

export function validateEnabledStrategiesInput(
  raw: unknown
): { ok: true; config: EnabledStrategiesConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'enabledStrategies payload must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const cfg: EnabledStrategiesConfig = {
    smc_structure: typeof obj.smc_structure === 'boolean' ? obj.smc_structure : DEFAULT_ENABLED_STRATEGIES.smc_structure,
    ob_fvg: typeof obj.ob_fvg === 'boolean' ? obj.ob_fvg : DEFAULT_ENABLED_STRATEGIES.ob_fvg,
    rsi_divergence: typeof obj.rsi_divergence === 'boolean' ? obj.rsi_divergence : DEFAULT_ENABLED_STRATEGIES.rsi_divergence,
  };
  if (!cfg.smc_structure && !cfg.ob_fvg && !cfg.rsi_divergence) {
    return { ok: false, error: 'At least one strategy must remain enabled.' };
  }
  return { ok: true, config: cfg };
}

export function getEnabledStrategyIds(cfg: EnabledStrategiesConfig): StrategyId[] {
  return ACTIVE_STRATEGY_IDS.filter((id) => cfg[id]);
}

export function getAvailableStrategyWeight(cfg: EnabledStrategiesConfig): number {
  return getEnabledStrategyIds(cfg).reduce((sum, id) => sum + STRATEGY_WEIGHTS[id], 0);
}

export function getStrategyComboKey(cfg: EnabledStrategiesConfig): string {
  const ids = getEnabledStrategyIds(cfg);
  return ids.length > 0 ? ids.join('+') : 'none';
}

export function getStrategyComboLabel(cfg: EnabledStrategiesConfig): string {
  const ids = getEnabledStrategyIds(cfg);
  if (ids.length === 0) return 'None';
  const avail = getAvailableStrategyWeight(cfg);
  return `${ids.map((id) => STRATEGY_DISPLAY_NAMES[id]).join(' + ')} (${avail} pts)`;
}

export interface OrderBlockZone {
  type: 'BULLISH_OB' | 'BEARISH_OB';
  low: number;
  high: number;
  barTime: number;
  mitigated: boolean;
  fresh: boolean;
  mitigationPct: number;
  invalidated: boolean;
}

export interface FairValueGap {
  type: 'BULLISH_FVG' | 'BEARISH_FVG';
  low: number;
  high: number;
  barTime: number;
  fillPct: number; // 0..100 filled percentage
  mitigated: boolean;
  fresh: boolean;
  invalidated: boolean;
}

export interface HypotheticalEntryPlan {
  direction: 'BUY' | 'SELL';
  entry: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  pipSize: number;
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
  slPriceDistance: number;
  tp1PriceDistance: number;
  tp2PriceDistance: number;
  tp3PriceDistance: number;
  riskRewardTp1: number;
  riskRewardTp2: number;
  riskRewardTp3: number;
  positionUnits: number;
  riskAmountUsd: number;
  riskPct: number;
}

export interface StrategyOutput {
  id: StrategyId;
  name: string;
  enabled: boolean;
  direction: Direction;
  finalDirection: Direction;
  confirmed: boolean;
  confirmedDirection: ConfirmedDirection;
  weight: number;
  scoreContribution: number;
  evidence: string[];
  bullishEvidence: string[];
  bearishEvidence: string[];
  historicalEvidence: string[];
  currentCandleEvidence: string[];
  unconfirmedConditions: string[];
  dataQuality: DataQualityStatus;
  explanation: string;
  timeframe: Timeframe;
  signalTimestamp: number;
  metrics: Record<string, string | number | boolean | null>;
  zones?: {
    orderBlocks?: OrderBlockZone[];
    fvgs?: FairValueGap[];
  };
}

export type SignalAction = 'BUY' | 'SELL' | 'WAITING';
export type SignalStatus = 'BUY' | 'SELL' | 'WAITING' | 'CONFLICT';

export type MarketStructureRegime =
  | 'BULLISH_TREND'
  | 'BEARISH_TREND'
  | 'BULLISH_CHOCH'
  | 'BEARISH_CHOCH'
  | 'CONSOLIDATION';

export type TradingSessionName =
  | 'ASIAN_KILLZONE'
  | 'LONDON_OPEN_KILLZONE'
  | 'LONDON_SESSION'
  | 'NY_AM_KILLZONE'
  | 'LONDON_CLOSE_KILLZONE'
  | 'NY_PM_SESSION'
  | 'OFF_SESSION';

export interface SignalGateCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export type TimeframeLayerRole = 'HTF_CONTEXT' | 'MTF_CONFIRM' | 'ENTRY_EVAL' | 'SUPPLEMENTARY';

export interface TimeframeMatrixCell {
  timeframe: Timeframe;
  role: TimeframeLayerRole;
  direction: Direction;
  marketDirection: Direction;
  bosChoch: string;
  orderBlockStatus: string;
  fvgStatus: string;
  rsiDivergenceStatus: string;
  rsiValue: number | null;
  candleConfirmation: boolean;
  candleConfirmationLabel: string;
  dataQuality: DataQualityStatus;
  bullishCount: number;
  bearishCount: number;
  confirmedCount: number;
  score: number; // signed directional intensity -100..+100
  regime: MarketStructureRegime;
  barCount: number;
  lastClosedBarTime: number | null;
  missingGaps: number;
  strategiesSummary: Partial<Record<StrategyId, { direction: Direction; confirmed: boolean }>>;
}

export interface WhyNoTradeReport {
  blocked: boolean;
  decision: SignalStatus;
  headline: string;
  reasons: string[];
  missingConfirmations: string[];
  conflicts: string[];
  historicalVsCurrentNote: string;
}

export interface ConfluenceSignal {
  symbol: AssetSymbol;
  action: SignalAction;
  signalStatus: SignalStatus;
  statusLabel: string;
  reasonForSignal: string;
  whyNoTrade: WhyNoTradeReport;
  strategyConfirmationSummary: string;
  alternativeConfirmationEvidence: string | null;
  enabledStrategies: EnabledStrategiesConfig;
  activeStrategyCount: number;
  availableScore: number;
  earnedScore: number;
  confirmationPct: number;
  enabledStrategyNames: string[];
  confluenceScore: number; // 0-100 alignment percentage across enabled strategies ONLY (NOT win probability)
  scoreDisclaimer: string;
  direction: Direction;
  timeframe: Timeframe; // Always '5m' for final educational paper setup
  htfBias: Direction; // 1D, 4H, 1H context
  mtfSetup: Direction; // 30M, 15M intermediate confirmation
  ltfTrigger: Direction; // 5M entry confirmation
  supplementary1m: Direction; // 1M supplementary only
  timeframeMatrix?: Record<Timeframe, TimeframeMatrixCell>;
  alignedTimeframes?: Timeframe[];
  hasTimeframeConflict: boolean;
  conflictDetails: string | null;
  marketStructure: MarketStructureRegime;
  activeSession: TradingSessionName;
  signalTime: number;
  entryPrice: number | null;
  entryZoneLow: number | null;
  entryZoneHigh: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  pipSize: number;
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
  rrTp1: number;
  rrTp2: number;
  rrTp3: number;
  riskRewardRatio: number | null;
  positionUnits: number | null;
  riskAmountUsd: number | null;
  strategies: StrategyOutput[];
  gates: SignalGateCheck[];
  priceSource: string;
}

export type TradeState =
  | 'WAITING'
  | 'ANALYZING'
  | 'ENTRY_PENDING'
  | 'ACTIVE_TRADE'
  | 'TP1_HIT'
  | 'TP2_HIT'
  | 'TP3_HIT'
  | 'SL_HIT'
  | 'CLOSED';

export interface TradeMilestoneEvent {
  id: string;
  tradeId: string;
  symbol: AssetSymbol;
  eventType:
    | 'ENTRY_CONFIRMED'
    | 'TP1_HIT'
    | 'TP2_HIT'
    | 'TP3_HIT'
    | 'SL_HIT'
    | 'CLOSED'
    | 'DATA_DISCONNECTED';
  price: number;
  realizedPnlUsd: number;
  timestamp: number;
  note: string;
}

export interface PaperTrade {
  id: string;
  symbol: AssetSymbol;
  side: 'BUY' | 'SELL';
  state: TradeState;
  timeframe: Timeframe;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  pipSize: number;
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
  tp1ClosePct: number;
  tp2ClosePct: number;
  remainingPct: number;
  riskRewardPlanned: number;
  confluenceScore: number;
  marketStructure: MarketStructureRegime;
  activeSession: TradingSessionName;
  positionUnits: number;
  remainingUnits: number;
  riskAmountUsd: number;
  tp1HitAt: number | null;
  tp1FillPrice: number | null;
  tp2HitAt: number | null;
  tp2FillPrice: number | null;
  tp3HitAt: number | null;
  tp3FillPrice: number | null;
  slHitAt: number | null;
  slFillPrice: number | null;
  exitPrice: number | null;
  exitReason: 'TP3_HIT' | 'SL_HIT' | null;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  rMultiple: number;
  openedAt: number;
  closedAt: number | null;
  priceSource: string;
  signalTime: number;
  strategySnapshot: Array<{ id: StrategyId; name: string; direction: Direction; confirmed: boolean; weight: number }>;
}

export interface NotificationItem {
  dedupKey: string;
  symbol: AssetSymbol;
  eventType: TradeMilestoneEvent['eventType'];
  title: string;
  message: string;
  voiceText: string;
  timestamp: number;
  tradeId: string | null;
}

export interface SystemLogItem {
  id: number;
  level: 'INFO' | 'WARN' | 'ERROR' | 'SIGNAL' | 'TRADE';
  symbol: AssetSymbol | 'SYSTEM';
  module: string;
  message: string;
  timestamp: number;
}

export interface StrategyPerformanceRow {
  strategyId: StrategyId;
  strategyName: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
}

export interface SessionPerformanceRow {
  session: TradingSessionName;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlUsd: number;
  avgR: number;
}

export interface PaperAnalytics {
  mode: 'LIVE_PAPER_TRADING';
  initialBalanceUsd: number;
  balanceUsd: number;
  equityUsd: number;
  totalRealizedPnlUsd: number;
  totalUnrealizedPnlUsd: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  averageRiskReward: number;
  averageRMultiple: number;
  riskProtection: RiskProtectionState;
  byStrategy: StrategyPerformanceRow[];
  bySession: SessionPerformanceRow[];
}

export interface BacktestStrategyMetrics {
  strategyId: StrategyId;
  strategyName: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  avgRMultiple: number;
  netReturnPct: number;
  tradesPerDay: number;
}

export interface BacktestReport {
  id: string;
  mode: 'HISTORICAL_BACKTEST_SIMULATED';
  symbol: AssetSymbol;
  timeframe: Timeframe;
  enabledStrategies: EnabledStrategiesConfig;
  strategyConfigKey: string;
  strategyConfigLabel: string;
  lookaheadFree: true;
  closedCandleOnly: true;
  pipSize: number;
  slPips: number;
  tp1Pips: number;
  tp2Pips: number;
  tp3Pips: number;
  assumedSpread: number;
  assumedSlippage: number;
  totalFrictionUsd: number;
  candlesTested: number;
  startTime: number;
  endTime: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  tp1HitCount: number;
  tp2HitCount: number;
  tp3HitCount: number;
  slHitCount: number;
  tp1HitRatePct: number;
  tp2HitRatePct: number;
  tp3HitRatePct: number;
  slHitRatePct: number;
  profitFactor: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  averageRMultiple: number;
  tradesPerDay: number;
  netPnlUsd: number;
  grossPnlBeforeCostsUsd: number;
  strategyBreakdown: BacktestStrategyMetrics[];
  sampleTrades: Array<{
    side: 'BUY' | 'SELL';
    entryTime: number;
    exitTime: number;
    entryPrice: number;
    exitPrice: number;
    stopLoss: number;
    tp1: number;
    tp2: number;
    tp3: number;
    exitReason: 'TP3_HIT' | 'SL_HIT' | 'END_OF_SAMPLE';
    tp1Hit: boolean;
    tp2Hit: boolean;
    pnlUsd: number;
    rMultiple: number;
  }>;
  createdAt: number;
}

export interface AssetSnapshot {
  symbol: AssetSymbol;
  quote: LiveQuote | null;
  providerStatus: ProviderStatus;
  enabledStrategies: EnabledStrategiesConfig;
  signal: ConfluenceSignal;
  activeTrade: PaperTrade | null;
  tradeState: TradeState;
}

export interface TerminalBootstrapState {
  assets: Record<AssetSymbol, AssetSnapshot>;
  analytics: PaperAnalytics;
  tradeHistory: PaperTrade[];
  notifications: NotificationItem[];
  logs: SystemLogItem[];
  latestBacktests: Partial<Record<AssetSymbol, BacktestReport>>;
  backtestHistory?: Partial<Record<AssetSymbol, BacktestReport[]>>;
}
