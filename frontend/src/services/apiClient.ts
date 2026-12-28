import type {
  AssetSymbol,
  BacktestReport,
  Candle,
  ConfluenceSignal,
  EnabledStrategiesConfig,
  InstrumentPipSpec,
  PaperAnalytics,
  PaperTrade,
  ProviderStatus,
  RiskProtectionState,
  SystemLogItem,
  TerminalBootstrapState,
  Timeframe,
  TradeMilestoneEvent,
} from '../../../shared/types';

export interface RiskConfigPayload {
  btcPipSize?: number;
  maxRiskPerTradeUsd?: number;
  maxDailyLossUsd?: number;
  maxDrawdownPct?: number;
  tp1ClosePct?: number;
  tp2ClosePct?: number;
  slPips?: number;
  tp1Pips?: number;
  tp2Pips?: number;
  tp3Pips?: number;
}

export interface RiskConfigResponse {
  riskProtection: RiskProtectionState;
  pipSpecs: Record<AssetSymbol, InstrumentPipSpec>;
}

export async function fetchBootstrap(): Promise<TerminalBootstrapState> {
  const res = await fetch('/api/bootstrap');
  if (!res.ok) throw new Error(`Bootstrap HTTP ${res.status}`);
  return res.json();
}

export async function fetchCandles(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  limit = 400
): Promise<{ candles: Candle[]; providerStatus: ProviderStatus }> {
  const res = await fetch(`/api/candles?symbol=${symbol}&timeframe=${timeframe}&limit=${limit}`);
  if (!res.ok) throw new Error(`Candles HTTP ${res.status}`);
  return res.json();
}

export async function fetchAnalysis(
  symbol: AssetSymbol,
  timeframe: Timeframe
): Promise<{ signal: ConfluenceSignal; activeTrade: PaperTrade | null }> {
  const res = await fetch(`/api/analysis?symbol=${symbol}&timeframe=${timeframe}`);
  if (!res.ok) throw new Error(`Analysis HTTP ${res.status}`);
  return res.json();
}

export async function setSignalTimeframe(
  symbol: AssetSymbol,
  timeframe: Timeframe
): Promise<{
  signal: ConfluenceSignal;
  activeTrade: PaperTrade | null;
  tradeState: PaperTrade['state'] | 'WAITING' | 'ANALYZING' | 'ENTRY_PENDING';
  analytics: PaperAnalytics;
}> {
  const res = await fetch('/api/signal/timeframe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, timeframe }),
  });
  if (!res.ok) throw new Error(`Set timeframe HTTP ${res.status}`);
  return res.json();
}

export async function runBacktest(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  preset?: {
    slPips?: number;
    tp1Pips?: number;
    tp2Pips?: number;
    tp3Pips?: number;
    enabledStrategies?: EnabledStrategiesConfig;
  }
): Promise<BacktestReport> {
  const res = await fetch('/api/backtest/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, timeframe, ...preset }),
  });
  if (!res.ok) throw new Error(`Backtest HTTP ${res.status}`);
  return res.json();
}

export async function resetPaperAccount(): Promise<TerminalBootstrapState> {
  const res = await fetch('/api/paper/reset', { method: 'POST' });
  if (!res.ok) throw new Error(`Reset HTTP ${res.status}`);
  return res.json();
}

export async function fetchTradeHistory(): Promise<{ trades: PaperTrade[]; analytics: PaperAnalytics }> {
  const res = await fetch('/api/trades/history');
  if (!res.ok) throw new Error(`History HTTP ${res.status}`);
  return res.json();
}

export async function fetchTradeEvents(tradeId: string): Promise<{ events: TradeMilestoneEvent[] }> {
  const res = await fetch(`/api/trades/${encodeURIComponent(tradeId)}/events`);
  if (!res.ok) throw new Error(`Events HTTP ${res.status}`);
  return res.json();
}

export async function fetchLogs(): Promise<{ logs: SystemLogItem[] }> {
  const res = await fetch('/api/logs');
  if (!res.ok) throw new Error(`Logs HTTP ${res.status}`);
  return res.json();
}

export async function fetchRiskConfig(): Promise<RiskConfigResponse> {
  const res = await fetch('/api/config/risk');
  if (!res.ok) throw new Error(`Risk config HTTP ${res.status}`);
  return res.json();
}

export interface StrategyConfigResponse {
  symbol: AssetSymbol;
  enabledStrategies: EnabledStrategiesConfig;
  signal: ConfluenceSignal;
  latestBacktest: BacktestReport | null;
  backtestHistory: BacktestReport[];
}

export async function updateStrategyConfig(
  symbol: AssetSymbol,
  enabledStrategies: EnabledStrategiesConfig
): Promise<StrategyConfigResponse> {
  const res = await fetch('/api/config/strategies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, enabledStrategies }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Strategy config HTTP ${res.status}`);
  }
  return data as StrategyConfigResponse;
}

export async function resetStrategyConfig(symbol: AssetSymbol): Promise<StrategyConfigResponse> {
  const res = await fetch('/api/config/strategies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, reset: true }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Reset strategy config HTTP ${res.status}`);
  }
  return data as StrategyConfigResponse;
}

export async function updateRiskConfig(payload: RiskConfigPayload): Promise<RiskConfigResponse> {
  const res = await fetch('/api/config/risk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Update risk config HTTP ${res.status}`);
  return res.json();
}
