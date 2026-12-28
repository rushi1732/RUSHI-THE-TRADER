import { BarChart3, FlaskConical, Play, RotateCcw, Shield } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_ENABLED_STRATEGIES,
  FIXED_TRADE_PIPS,
  getStrategyComboLabel,
  type AssetSymbol,
  type BacktestReport,
  type EnabledStrategiesConfig,
  type InstrumentPipSpec,
  type PaperAnalytics,
  type RiskProtectionState,
  type Timeframe,
} from '../../../shared/types';
import type { RiskConfigPayload } from '../services/apiClient';
import { formatPrice, formatSessionLabel, formatUsd, formatUtcTime } from '../utils/format';

export interface BacktestPresetOverride {
  slPips?: number;
  tp1Pips?: number;
  tp2Pips?: number;
  tp3Pips?: number;
  enabledStrategies?: EnabledStrategiesConfig;
}

interface PerformanceAnalyticsProps {
  analytics: PaperAnalytics;
  selectedAsset: AssetSymbol;
  latestBacktests: Partial<Record<AssetSymbol, BacktestReport>>;
  backtestHistory?: Partial<Record<AssetSymbol, BacktestReport[]>>;
  enabledStrategies?: EnabledStrategiesConfig;
  riskProtection?: RiskProtectionState;
  pipSpecs?: Record<AssetSymbol, InstrumentPipSpec>;
  onRunBacktest: (symbol: AssetSymbol, tf: Timeframe, preset?: BacktestPresetOverride) => Promise<void>;
  onUpdateRiskConfig?: (payload: RiskConfigPayload) => Promise<void>;
}

const BACKTEST_TFS: Timeframe[] = ['5m', '15m', '30m', '1h', '4h'];

export function PerformanceAnalytics({
  analytics,
  selectedAsset,
  latestBacktests,
  backtestHistory,
  enabledStrategies,
  riskProtection,
  pipSpecs,
  onRunBacktest,
  onUpdateRiskConfig,
}: PerformanceAnalyticsProps) {
  const [tab, setTab] = useState<'PAPER' | 'BACKTEST'>('PAPER');
  const [btTf, setBtTf] = useState<Timeframe>('5m');
  const [runningBt, setRunningBt] = useState(false);

  const [btcPipSize, setBtcPipSize] = useState('10.00');
  const [slPips, setSlPips] = useState(String(FIXED_TRADE_PIPS.SL));
  const [tp1Pips, setTp1Pips] = useState(String(FIXED_TRADE_PIPS.TP1));
  const [tp2Pips, setTp2Pips] = useState(String(FIXED_TRADE_PIPS.TP2));
  const [tp3Pips, setTp3Pips] = useState(String(FIXED_TRADE_PIPS.TP3));
  const [maxRiskUsd, setMaxRiskUsd] = useState('100');
  const [maxDailyLossUsd, setMaxDailyLossUsd] = useState('300');
  const [maxDrawdownPct, setMaxDrawdownPct] = useState('6');
  const [tp1ClosePct, setTp1ClosePct] = useState('40');
  const [tp2ClosePct, setTp2ClosePct] = useState('35');
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);

  useEffect(() => {
    if (pipSpecs?.BTCUSD) {
      setBtcPipSize(String(pipSpecs.BTCUSD.pipSize));
    }
  }, [pipSpecs?.BTCUSD?.pipSize]);

  useEffect(() => {
    if (riskProtection) {
      setMaxRiskUsd(String(riskProtection.maxRiskPerTradeUsd));
      setMaxDailyLossUsd(String(riskProtection.maxDailyLossUsd));
      setMaxDrawdownPct(String(riskProtection.maxDrawdownPct));
      setTp1ClosePct(String(riskProtection.tp1ClosePct));
      setTp2ClosePct(String(riskProtection.tp2ClosePct));
      setSlPips(String(riskProtection.slPips));
      setTp1Pips(String(riskProtection.tp1Pips));
      setTp2Pips(String(riskProtection.tp2Pips));
      setTp3Pips(String(riskProtection.tp3Pips));
    }
  }, [
    riskProtection?.maxRiskPerTradeUsd,
    riskProtection?.maxDailyLossUsd,
    riskProtection?.maxDrawdownPct,
    riskProtection?.tp1ClosePct,
    riskProtection?.tp2ClosePct,
    riskProtection?.slPips,
    riskProtection?.tp1Pips,
    riskProtection?.tp2Pips,
    riskProtection?.tp3Pips,
  ]);

  const activeStrategies = enabledStrategies ?? DEFAULT_ENABLED_STRATEGIES;
  const activeComboLabel = getStrategyComboLabel(activeStrategies);
  const assetBtHistory = backtestHistory?.[selectedAsset] ?? [];
  const bt = latestBacktests[selectedAsset] || null;
  const xauPip = pipSpecs?.XAUUSD?.pipSize ?? 0.1;
  const xauPt = pipSpecs?.XAUUSD?.pointSize ?? 0.01;
  const btcPipNum = Math.max(0.01, Number(btcPipSize) || pipSpecs?.BTCUSD?.pipSize || 10.0);
  const btcPt = pipSpecs?.BTCUSD?.pointSize ?? 1.0;

  const slNum = Math.max(10, Number(slPips) || FIXED_TRADE_PIPS.SL);
  const tp1Num = Math.max(1, Number(tp1Pips) || FIXED_TRADE_PIPS.TP1);
  const tp2Num = Math.max(tp1Num + 1, Number(tp2Pips) || FIXED_TRADE_PIPS.TP2);
  const tp3Num = Math.max(tp2Num + 1, Number(tp3Pips) || FIXED_TRADE_PIPS.TP3);

  const rr1 = Number((tp1Num / slNum).toFixed(2));
  const rr2 = Number((tp2Num / slNum).toFixed(2));
  const rr3 = Number((tp3Num / slNum).toFixed(2));

  const btRr1 = bt ? Number((bt.tp1Pips / Math.max(1, bt.slPips)).toFixed(2)) : rr1;
  const btRr2 = bt ? Number((bt.tp2Pips / Math.max(1, bt.slPips)).toFixed(2)) : rr2;
  const btRr3 = bt ? Number((bt.tp3Pips / Math.max(1, bt.slPips)).toFixed(2)) : rr3;

  const handleResetPreset = () => {
    setSlPips(String(FIXED_TRADE_PIPS.SL));
    setTp1Pips(String(FIXED_TRADE_PIPS.TP1));
    setTp2Pips(String(FIXED_TRADE_PIPS.TP2));
    setTp3Pips(String(FIXED_TRADE_PIPS.TP3));
    setConfigMsg('Loaded default 150 / 200 / 300 / 500 pip research preset. Click Apply Limits to save.');
  };

  const handleRun = async () => {
    setRunningBt(true);
    try {
      await onRunBacktest(selectedAsset, btTf, {
        slPips: slNum,
        tp1Pips: tp1Num,
        tp2Pips: tp2Num,
        tp3Pips: tp3Num,
        enabledStrategies: activeStrategies,
      });
    } finally {
      setRunningBt(false);
    }
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!onUpdateRiskConfig) return;
    const tp1Pct = Number(tp1ClosePct);
    const tp2Pct = Number(tp2ClosePct);
    const slVal = Number(slPips);
    const tp1Val = Number(tp1Pips);
    const tp2Val = Number(tp2Pips);
    const tp3Val = Number(tp3Pips);
    const btcVal = Number(btcPipSize);

    if (!Number.isFinite(btcVal) || btcVal <= 0) {
      setConfigMsg('BTC pip size must be a positive dollar value.');
      return;
    }
    if (
      !Number.isFinite(slVal) ||
      !Number.isFinite(tp1Val) ||
      !Number.isFinite(tp2Val) ||
      !Number.isFinite(tp3Val) ||
      slVal < 10 ||
      tp1Val <= 0 ||
      tp2Val <= tp1Val ||
      tp3Val <= tp2Val
    ) {
      setConfigMsg('Research presets must satisfy SL >= 10p and 0 < TP1 < TP2 < TP3.');
      return;
    }
    if (!Number.isFinite(tp1Pct) || !Number.isFinite(tp2Pct) || tp1Pct < 5 || tp2Pct < 5 || tp1Pct + tp2Pct >= 100) {
      setConfigMsg('TP1 + TP2 partial close percentages must each be >= 5% and total < 100%.');
      return;
    }
    setSavingConfig(true);
    setConfigMsg(null);
    try {
      await onUpdateRiskConfig({
        btcPipSize: btcVal,
        maxRiskPerTradeUsd: Number(maxRiskUsd),
        maxDailyLossUsd: Number(maxDailyLossUsd),
        maxDrawdownPct: Number(maxDrawdownPct),
        tp1ClosePct: tp1Pct,
        tp2ClosePct: tp2Pct,
        slPips: slVal,
        tp1Pips: tp1Val,
        tp2Pips: tp2Val,
        tp3Pips: tp3Val,
      });
      setConfigMsg(`Saved research preset (SL ${slVal}p / TP ${tp1Val}/${tp2Val}/${tp3Val}p) and risk guardrails.`);
    } catch (err) {
      setConfigMsg((err as Error).message);
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <section aria-label="Performance Analytics" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Performance Analytics
          </h2>
        </div>

        <div className="inline-flex border border-[#223049] bg-[#080d17] p-0.5" role="tablist">
          <button
            type="button"
            onClick={() => setTab('PAPER')}
            className={`px-3 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'PAPER'
                ? 'bg-[#d4a84f] text-[#060910]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            LIVE PAPER TRADING
          </button>
          <button
            type="button"
            onClick={() => setTab('BACKTEST')}
            className={`inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'BACKTEST'
                ? 'bg-[#d4a84f] text-[#060910]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FlaskConical className="h-3 w-3" />
            HISTORICAL BACKTEST (SIMULATED)
          </button>
        </div>
      </div>

      {tab === 'PAPER' ? (
        <div className="space-y-4 p-4">
          {/* Paper Portfolio Summary KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Balance</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-white">
                {formatUsd(analytics.balanceUsd)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Equity</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-[#e9c273]">
                {formatUsd(analytics.equityUsd)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Win Rate</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.winRatePct.toFixed(1)}%
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">W / L</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                <span className="text-emerald-400">{analytics.wins}</span> /{' '}
                <span className="text-rose-400">{analytics.losses}</span>
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Profit Factor</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.profitFactor.toFixed(2)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Max Drawdown</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-rose-400">
                {analytics.maxDrawdownPct.toFixed(2)}%
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Avg Planned R:R</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                1 : {analytics.averageRiskReward.toFixed(2)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Avg Realized R</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.averageRMultiple.toFixed(2)}R
              </span>
            </div>
          </div>

          {/* Configurable Research Preset (150/200/300/500p default) & Risk Protection */}
          <div className="border border-[#182336] bg-[#080d17] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#151e30] pb-2">
              <div className="flex items-center gap-2">
                <Shield className="h-3.5 w-3.5 text-[#d4a84f]" />
                <span className="text-[11px] font-semibold tracking-wider text-slate-200 uppercase">
                  Research Preset: SL {slNum}p (1R) · TP1 {tp1Num}p ({rr1}R) · TP2 {tp2Num}p ({rr2}R) · TP3 {tp3Num}p ({rr3}R)
                </span>
              </div>
              <div className="font-mono-num flex flex-wrap items-center gap-3 text-[10px]">
                <button
                  type="button"
                  onClick={handleResetPreset}
                  className="inline-flex items-center gap-1 border border-[#2a3b58] bg-[#0b111d] px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:border-[#d4a84f]/60 hover:text-[#f0cf88]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset 150/200/300/500 Preset
                </button>
                {riskProtection && (
                  <span
                    className={
                      riskProtection.dailyLossLocked || riskProtection.drawdownLocked
                        ? 'font-semibold text-rose-400'
                        : 'text-emerald-400'
                    }
                  >
                    {riskProtection.dailyLossLocked
                      ? 'LOCKED: DAILY LOSS'
                      : riskProtection.drawdownLocked
                        ? 'LOCKED: MAX DD'
                        : `Anti-Martingale · Daily ${formatUsd(riskProtection.dailyRealizedPnlUsd, true)}`}
                  </span>
                )}
              </div>
            </div>

            {/* Pips vs Points vs Price Units Reference Strip */}
            <div className="mt-2.5 grid grid-cols-1 gap-2 text-[10px] sm:grid-cols-2">
              <div className="border border-[#151e30] bg-[#060910] px-2.5 py-2 font-mono-num text-slate-300">
                <span className="font-semibold text-[#e9c273]">XAUUSD Units:</span>{' '}
                1 pip = ${xauPip.toFixed(2)} · 1 pt = ${xauPt.toFixed(2)} · SL {slNum}p ={' '}
                {Math.round((slNum * xauPip) / xauPt)} pts (${(slNum * xauPip).toFixed(2)}) · TP{' '}
                ${(tp1Num * xauPip).toFixed(2)} / ${(tp2Num * xauPip).toFixed(2)} / ${(tp3Num * xauPip).toFixed(2)}
              </div>
              <div className="border border-[#151e30] bg-[#060910] px-2.5 py-2 font-mono-num text-slate-300">
                <span className="font-semibold text-emerald-300">BTCUSD Units:</span>{' '}
                1 pip = ${btcPipNum.toFixed(2)} · 1 pt = ${btcPt.toFixed(2)} · SL {slNum}p ={' '}
                {Math.round((slNum * btcPipNum) / btcPt)} pts (${(slNum * btcPipNum).toFixed(2)}) · TP{' '}
                ${(tp1Num * btcPipNum).toFixed(2)} / ${(tp2Num * btcPipNum).toFixed(2)} / ${(tp3Num * btcPipNum).toFixed(2)}
              </div>
            </div>

            <p className="mt-1.5 text-[10px] text-slate-500">
              Configurable educational research presets only — NOT guaranteed or suitable live-trading settings. XAUUSD and BTCUSD use distinct pip specifications.
            </p>

            {onUpdateRiskConfig && (
              <form
                onSubmit={handleSaveConfig}
                className="mt-2.5 grid grid-cols-2 gap-2.5 text-[11px] sm:grid-cols-4 lg:grid-cols-6"
              >
                <label className="block">
                  <span className="block text-[10px] text-slate-400">SL Preset (pips)</span>
                  <input
                    type="number"
                    step="1"
                    min="10"
                    value={slPips}
                    onChange={(e) => setSlPips(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-rose-300 focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">TP1 (pips · {rr1}R)</span>
                  <input
                    type="number"
                    step="1"
                    min="10"
                    value={tp1Pips}
                    onChange={(e) => setTp1Pips(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-emerald-300 focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">TP2 (pips · {rr2}R)</span>
                  <input
                    type="number"
                    step="1"
                    min="15"
                    value={tp2Pips}
                    onChange={(e) => setTp2Pips(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-emerald-300 focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">TP3 (pips · {rr3}R)</span>
                  <input
                    type="number"
                    step="1"
                    min="20"
                    value={tp3Pips}
                    onChange={(e) => setTp3Pips(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-emerald-300 focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">BTC Pip Size ($)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={btcPipSize}
                    onChange={(e) => setBtcPipSize(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">Max Risk / Trade ($)</span>
                  <input
                    type="number"
                    step="10"
                    min="10"
                    value={maxRiskUsd}
                    onChange={(e) => setMaxRiskUsd(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">Max Daily Loss ($)</span>
                  <input
                    type="number"
                    step="25"
                    min="25"
                    value={maxDailyLossUsd}
                    onChange={(e) => setMaxDailyLossUsd(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">Max Drawdown (%)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    max="50"
                    value={maxDrawdownPct}
                    onChange={(e) => setMaxDrawdownPct(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">TP1 Close (%)</span>
                  <input
                    type="number"
                    step="5"
                    min="5"
                    max="90"
                    value={tp1ClosePct}
                    onChange={(e) => setTp1ClosePct(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-400">TP2 Close (%)</span>
                  <input
                    type="number"
                    step="5"
                    min="5"
                    max="90"
                    value={tp2ClosePct}
                    onChange={(e) => setTp2ClosePct(e.target.value)}
                    className="font-mono-num mt-1 w-full border border-[#223049] bg-[#060910] px-2 py-1 text-xs text-white focus:border-[#d4a84f] focus:outline-none"
                  />
                </label>
                <div className="col-span-2 flex flex-col justify-end">
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="border border-[#d4a84f]/50 bg-[#d4a84f]/15 px-3 py-1.5 text-xs font-semibold text-[#f0cf88] hover:bg-[#d4a84f]/25 disabled:opacity-50"
                  >
                    {savingConfig ? 'Saving...' : 'Apply Limits & Research Preset'}
                  </button>
                </div>
              </form>
            )}
            {configMsg && <p className="mt-2 text-[11px] text-[#e9c273]">{configMsg}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Strategy Attribution */}
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                Live Paper Strategy Performance
              </h3>
              {analytics.byStrategy.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No closed paper trades yet to attribute by strategy.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1c283d] text-[10px] text-slate-400 uppercase">
                        <th className="py-1.5">Strategy</th>
                        <th className="py-1.5 text-right">Trades</th>
                        <th className="py-1.5 text-right">Win %</th>
                        <th className="py-1.5 text-right">Avg R</th>
                        <th className="py-1.5 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e30]">
                      {analytics.byStrategy.map((r) => (
                        <tr key={r.strategyId}>
                          <td className="py-1.5 text-slate-200">{r.strategyName}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.trades}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.winRatePct}%</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.avgR}R</td>
                          <td
                            className={`font-mono-num py-1.5 text-right font-semibold ${
                              r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatUsd(r.netPnlUsd, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Session Attribution */}
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                Live Paper Session Performance
              </h3>
              {analytics.bySession.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No closed paper trades yet to attribute by trading session.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1c283d] text-[10px] text-slate-400 uppercase">
                        <th className="py-1.5">Session</th>
                        <th className="py-1.5 text-right">Trades</th>
                        <th className="py-1.5 text-right">Win %</th>
                        <th className="py-1.5 text-right">Avg R</th>
                        <th className="py-1.5 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e30]">
                      {analytics.bySession.map((r) => (
                        <tr key={r.session}>
                          <td className="py-1.5 text-slate-200">{formatSessionLabel(r.session)}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.trades}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.winRatePct}%</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.avgR}R</td>
                          <td
                            className={`font-mono-num py-1.5 text-right font-semibold ${
                              r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatUsd(r.netPnlUsd, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-4">
          {/* Historical Walk-Forward Controls + Separation Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 border border-[#d4a84f]/30 bg-[#d4a84f]/5 px-3 py-2.5">
            <div className="text-xs">
              <span className="font-semibold text-[#f0cf88]">
                HISTORICAL WALK-FORWARD SIMULATION ({selectedAsset})
              </span>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="border border-[#d4a84f]/40 bg-[#0b111d] px-2 py-0.5 font-semibold text-[#f0cf88]">
                  Active Strategy Combo: {activeComboLabel}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Strictly causal bar-by-bar simulation (zero look-ahead, closed candles only, next-bar open execution, realistic spread &amp; slippage). Combinations are tracked separately and never mixed.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex border border-[#223049] bg-[#080d17] p-0.5">
                {BACKTEST_TFS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setBtTf(tf)}
                    className={`px-2 py-1 text-[10px] font-semibold uppercase ${
                      btTf === tf ? 'bg-[#d4a84f] text-[#060910]' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={runningBt}
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 border border-[#d4a84f]/60 bg-[#d4a84f] px-3 py-1.5 text-xs font-semibold text-[#060910] hover:bg-[#e1b862] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {runningBt ? 'Running...' : 'Run Walk-Forward'}
              </button>
            </div>
          </div>

          {!bt ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No backtest run yet for {selectedAsset}. Click Run Walk-Forward to test historical bars.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Candles / Trades</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-white">
                    {bt.totalTrades} ({bt.candlesTested} {bt.timeframe})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">
                    TP1 Hit ({bt.tp1Pips}p / {btRr1}R)
                  </span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-emerald-400">
                    {bt.tp1HitRatePct.toFixed(1)}% ({bt.tp1HitCount})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">
                    TP2 Hit ({bt.tp2Pips}p / {btRr2}R)
                  </span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-emerald-400">
                    {bt.tp2HitRatePct.toFixed(1)}% ({bt.tp2HitCount})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">
                    TP3 Hit ({bt.tp3Pips}p / {btRr3}R)
                  </span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-emerald-300">
                    {bt.tp3HitRatePct.toFixed(1)}% ({bt.tp3HitCount})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">
                    SL Hit ({bt.slPips}p SL)
                  </span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-rose-400">
                    {bt.slHitRatePct.toFixed(1)}% ({bt.slHitCount})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Profit Factor / Avg R</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                    {bt.profitFactor.toFixed(2)} / {bt.averageRMultiple.toFixed(2)}R
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Max Drawdown</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-rose-400">
                    {bt.maxDrawdownPct.toFixed(2)}%
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Win Rate</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                    {bt.winRatePct.toFixed(1)}%
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Gross P&amp;L</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-200">
                    {formatUsd(bt.grossPnlBeforeCostsUsd, true)}
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Spread + Slippage</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-amber-300">
                    -{formatUsd(bt.totalFrictionUsd)}
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3 lg:col-span-2">
                  <span className="block text-[10px] uppercase text-slate-400">Net After Spread &amp; Slippage</span>
                  <span
                    className={`font-mono-num mt-1 block text-sm font-bold ${
                      bt.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatUsd(bt.netPnlUsd, true)}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-400">
                <span className="font-semibold text-[#f0cf88]">
                  Strategy Combination: {bt.strategyConfigLabel}
                </span>{' '}
                · Config: {selectedAsset} · SL {bt.slPips}p (${(bt.slPips * bt.pipSize).toFixed(2)}) · TP1 {bt.tp1Pips}p ({btRr1}R) / TP2 {bt.tp2Pips}p ({btRr2}R) / TP3 {bt.tp3Pips}p ({btRr3}R) · Pip ${bt.pipSize.toFixed(2)} · Spread {formatPrice(bt.assumedSpread, bt.symbol)} · Slippage {formatPrice(bt.assumedSlippage, bt.symbol)} · Window {formatUtcTime(bt.startTime)} to {formatUtcTime(bt.endTime)}
              </div>

              {/* Strategy-by-Strategy Backtest Table */}
              <div className="overflow-x-auto border border-[#182336] bg-[#080d17]">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1c283d] text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2">Standalone Strategy</th>
                      <th className="px-3 py-2 text-right">Trades</th>
                      <th className="px-3 py-2 text-right">Win %</th>
                      <th className="px-3 py-2 text-right">Profit Factor</th>
                      <th className="px-3 py-2 text-right">Max DD %</th>
                      <th className="px-3 py-2 text-right">Avg R</th>
                      <th className="px-3 py-2 text-right">Freq / Day</th>
                      <th className="px-3 py-2 text-right">Net Return %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#151e30]">
                    {bt.strategyBreakdown.map((s) => (
                      <tr key={s.strategyId}>
                        <td className="px-3 py-2 font-medium text-slate-200">{s.strategyName}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.trades}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.winRatePct}%</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.profitFactor}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-rose-400">{s.maxDrawdownPct}%</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.avgRMultiple}R</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-400">{s.tradesPerDay}</td>
                        <td
                          className={`font-mono-num px-3 py-2 text-right font-semibold ${
                            s.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {s.netReturnPct >= 0 ? '+' : ''}
                          {s.netReturnPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {assetBtHistory.length > 0 && (
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                      Backtest History by Strategy Combination ({selectedAsset})
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Isolated per combination · {assetBtHistory.length} saved run{assetBtHistory.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#1c283d] text-[10px] uppercase tracking-wider text-slate-400">
                          <th className="px-2.5 py-2">Strategy Combination</th>
                          <th className="px-2.5 py-2">TF</th>
                          <th className="px-2.5 py-2">SL / TP</th>
                          <th className="px-2.5 py-2 text-right">Trades</th>
                          <th className="px-2.5 py-2 text-right">Win %</th>
                          <th className="px-2.5 py-2 text-right">TP1 / SL %</th>
                          <th className="px-2.5 py-2 text-right">PF</th>
                          <th className="px-2.5 py-2 text-right">Max DD %</th>
                          <th className="px-2.5 py-2 text-right">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#151e30]">
                        {assetBtHistory.map((item) => {
                          const isSelectedCombo = item.strategyConfigKey === bt.strategyConfigKey && item.timeframe === bt.timeframe;
                          return (
                            <tr
                              key={item.id}
                              className={isSelectedCombo ? 'bg-[#d4a84f]/10' : ''}
                            >
                              <td className="px-2.5 py-2 font-medium text-slate-200">
                                <span>{item.strategyConfigLabel}</span>
                                {isSelectedCombo && (
                                  <span className="ml-2 border border-[#d4a84f]/40 bg-[#d4a84f]/15 px-1.5 py-0.5 text-[9px] uppercase text-[#f0cf88]">
                                    Active View
                                  </span>
                                )}
                              </td>
                              <td className="font-mono-num px-2.5 py-2 uppercase text-slate-300">{item.timeframe}</td>
                              <td className="font-mono-num px-2.5 py-2 text-slate-400">
                                {item.slPips} / {item.tp1Pips}-{item.tp2Pips}-{item.tp3Pips}p
                              </td>
                              <td className="font-mono-num px-2.5 py-2 text-right text-slate-300">{item.totalTrades}</td>
                              <td className="font-mono-num px-2.5 py-2 text-right text-slate-300">{item.winRatePct.toFixed(1)}%</td>
                              <td className="font-mono-num px-2.5 py-2 text-right text-slate-300">
                                {item.tp1HitRatePct.toFixed(1)}% / {item.slHitRatePct.toFixed(1)}%
                              </td>
                              <td className="font-mono-num px-2.5 py-2 text-right text-slate-300">{item.profitFactor.toFixed(2)}</td>
                              <td className="font-mono-num px-2.5 py-2 text-right text-rose-400">{item.maxDrawdownPct.toFixed(2)}%</td>
                              <td
                                className={`font-mono-num px-2.5 py-2 text-right font-semibold ${
                                  item.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {formatUsd(item.netPnlUsd, true)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
