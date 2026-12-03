import {
  Activity,
  Bell,
  BellOff,
  Columns2,
  RotateCcw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AssetSymbol, PaperAnalytics } from '../../../shared/types';
import { formatUsd } from '../utils/format';

interface HeaderBarProps {
  selectedAsset: AssetSymbol;
  onSelectAsset: (sym: AssetSymbol) => void;
  chartLayout: 'SINGLE' | 'SPLIT';
  onChangeChartLayout: (layout: 'SINGLE' | 'SPLIT') => void;
  wsConnected: boolean;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  browserAlertsEnabled: boolean;
  onToggleBrowserAlerts: () => void;
  analytics: PaperAnalytics;
  onResetPaper: () => void;
}

export function HeaderBar({
  selectedAsset,
  onSelectAsset,
  chartLayout,
  onChangeChartLayout,
  wsConnected,
  voiceEnabled,
  onToggleVoice,
  browserAlertsEnabled,
  onToggleBrowserAlerts,
  analytics,
  onResetPaper,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#1c283d] bg-[#070b13]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2.5 px-3 py-2 sm:px-5">
        {/* Brand Identity + Strict Paper Trading Badge */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center border border-[#d4a84f]/40 bg-[#0d1424]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 18L12 4L20 18H4Z" stroke="#d4a84f" strokeWidth="1.6" />
              <path d="M8.5 14.5H15.5" stroke="#10b981" strokeWidth="1.6" />
              <circle cx="12" cy="10.5" r="1.4" fill="#d4a84f" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="whitespace-nowrap text-xs font-semibold tracking-wider text-slate-100 uppercase sm:text-sm">
                AUREX Quant Terminal
              </h1>
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap border border-[#d4a84f]/40 bg-[#d4a84f]/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-[#e9c273] uppercase">
                <ShieldCheck className="h-3 w-3" />
                Paper Mode
              </span>
            </div>
            <p className="hidden text-[11px] text-slate-400 xl:block">
              XAUUSD (Gold) &amp; BTCUSD (Bitcoin) Multi-Strategy Desk
            </p>
          </div>
        </div>

        {/* Instrument Focus & Dual Chart Layout Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#223049] bg-[#0b111d] p-0.5" role="tablist" aria-label="Asset Selector">
            {(['XAUUSD', 'BTCUSD'] as const).map((sym) => {
              const active = selectedAsset === sym;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onSelectAsset(sym)}
                  className={`whitespace-nowrap px-2.5 py-1 text-xs font-semibold tracking-wide transition-colors ${
                    active
                      ? 'bg-[#d4a84f] text-[#060910]'
                      : 'text-slate-300 hover:bg-[#131d31] hover:text-white'
                  }`}
                >
                  {sym === 'XAUUSD' ? 'GOLD · XAUUSD' : 'BITCOIN · BTCUSD'}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onChangeChartLayout(chartLayout === 'SPLIT' ? 'SINGLE' : 'SPLIT')}
            title="Toggle Dual Gold + Bitcoin Charts vs Focused Single Chart"
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border px-2.5 py-1 text-xs font-medium transition-colors ${
              chartLayout === 'SPLIT'
                ? 'border-[#d4a84f]/60 bg-[#d4a84f]/15 text-[#f0cf88]'
                : 'border-[#223049] bg-[#0b111d] text-slate-300 hover:border-[#354b72] hover:text-white'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>{chartLayout === 'SPLIT' ? 'Dual Charts' : 'Single Chart'}</span>
          </button>
        </div>

        {/* Portfolio Summary, Stream Status & Alert Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden items-center gap-3 border border-[#1c283d] bg-[#0b111d] px-2.5 py-1 sm:flex">
            <div>
              <span className="block text-[9px] uppercase tracking-wider text-slate-400">Paper Equity</span>
              <span className="font-mono-num text-xs font-semibold text-slate-100">
                {formatUsd(analytics.equityUsd)}
              </span>
            </div>
            <div className="h-5 w-px bg-[#1c283d]" />
            <div>
              <span className="block text-[9px] uppercase tracking-wider text-slate-400">Realized</span>
              <span
                className={`font-mono-num text-xs font-semibold ${
                  analytics.totalRealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatUsd(analytics.totalRealizedPnlUsd, true)}
              </span>
            </div>
          </div>

          <div
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border px-2 py-1 text-[11px] font-medium ${
              wsConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>{wsConnected ? 'WS LIVE' : 'RECONNECT'}</span>
          </div>

          <button
            type="button"
            onClick={onToggleBrowserAlerts}
            aria-label="Toggle browser notifications"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap border px-2 py-1 text-xs font-medium transition-colors ${
              browserAlertsEnabled
                ? 'border-[#2a3c5e] bg-[#101829] text-slate-200 hover:border-[#d4a84f]/50'
                : 'border-[#1c283d] bg-[#090e18] text-slate-500'
            }`}
          >
            {browserAlertsEnabled ? <Bell className="h-3.5 w-3.5 text-[#d4a84f]" /> : <BellOff className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">Alerts</span>
          </button>

          <button
            type="button"
            onClick={onToggleVoice}
            aria-label="Toggle female voice notifications"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap border px-2 py-1 text-xs font-medium transition-colors ${
              voiceEnabled
                ? 'border-[#d4a84f]/50 bg-[#d4a84f]/15 text-[#f0cf88]'
                : 'border-[#1c283d] bg-[#090e18] text-slate-400 hover:text-slate-200'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">Voice</span>
          </button>

          <button
            type="button"
            onClick={onResetPaper}
            title="Reset paper simulation balance & trade ledger"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap border border-[#283854] bg-[#0b111d] px-2 py-1 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Reset</span>
          </button>
        </div>
      </div>
    </header>
  );
}
