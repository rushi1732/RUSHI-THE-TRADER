import { Clock, Crosshair, Lock, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import {
  FIXED_TRADE_PIPS,
  type ConfluenceSignal,
  type InstrumentPipSpec,
  type PaperTrade,
  type RiskProtectionState,
  type Timeframe,
} from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUtcTime } from '../utils/format';

interface SignalPanelProps {
  signal: ConfluenceSignal;
  activeTrade?: PaperTrade | null;
  pipSpec?: InstrumentPipSpec;
  riskProtection?: RiskProtectionState;
  onSelectEngineTimeframe: (tf: Timeframe) => void;
}

const ENGINE_TFS: Timeframe[] = ['5m', '15m', '30m', '1h'];

export function SignalPanel({
  signal,
  activeTrade,
  pipSpec,
  riskProtection,
  onSelectEngineTimeframe,
}: SignalPanelProps) {
  const lockedTrade = activeTrade && activeTrade.symbol === signal.symbol && activeTrade.closedAt === null ? activeTrade : null;
  const displaySide = lockedTrade ? lockedTrade.side : signal.action;
  const isActionable = lockedTrade !== null || signal.action === 'BUY' || signal.action === 'SELL';
  const tp1Pct = lockedTrade ? lockedTrade.tp1ClosePct : riskProtection?.tp1ClosePct ?? 40;
  const tp2Pct = lockedTrade ? lockedTrade.tp2ClosePct : riskProtection?.tp2ClosePct ?? 35;
  const tp3Pct = Math.max(0, 100 - tp1Pct - tp2Pct);
  const pipSize = lockedTrade?.pipSize ?? pipSpec?.pipSize ?? (signal.symbol === 'XAUUSD' ? 0.1 : 10.0);
  const sigSlPips = lockedTrade?.slPips || signal.slPips || FIXED_TRADE_PIPS.SL;
  const sigTp1Pips = lockedTrade?.tp1Pips || signal.tp1Pips || sigSlPips * 2;
  const sigTp2Pips = lockedTrade?.tp2Pips || signal.tp2Pips || sigSlPips * 3;
  const sigTp3Pips = lockedTrade?.tp3Pips || signal.tp3Pips || sigSlPips * 4;

  const entryVal = lockedTrade ? lockedTrade.entryPrice : signal.entryPrice;
  const slVal = lockedTrade ? lockedTrade.stopLoss : signal.stopLoss;
  const tp1Val = lockedTrade ? lockedTrade.tp1 : signal.tp1;
  const tp2Val = lockedTrade ? lockedTrade.tp2 : signal.tp2;
  const tp3Val = lockedTrade ? lockedTrade.tp3 : signal.tp3;
  const rrVal = lockedTrade ? lockedTrade.riskRewardPlanned : signal.riskRewardRatio;
  const statusDisplay = lockedTrade ? `LOCKED (${lockedTrade.state})` : signal.statusLabel;

  const badgeClass =
    displaySide === 'BUY'
      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
      : displaySide === 'SELL'
        ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
        : signal.statusLabel.includes('DISCONNECTED') || signal.statusLabel.includes('DELAYED')
          ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
          : 'border-[#d4a84f]/40 bg-[#d4a84f]/10 text-[#f0cf88]';

  return (
    <section aria-label="Main Signal Panel" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Crosshair className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Signal Terminal
          </h2>
        </div>

        <div className="flex items-center gap-1">
          <span className="mr-1 text-[10px] text-slate-400 uppercase">Engine TF:</span>
          {ENGINE_TFS.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onSelectEngineTimeframe(tf)}
              className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                signal.timeframe === tf
                  ? 'bg-[#d4a84f] text-[#060910]'
                  : 'border border-[#1c283d] text-slate-400 hover:text-white'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3 p-4">
        {/* Status Banner */}
        <div className={`flex items-center justify-between border px-3 py-2.5 ${badgeClass}`}>
          <div>
            <span className="block text-[10px] uppercase tracking-wider opacity-80">
              ASSET: {signal.symbol} · 1 PIP = ${pipSize.toFixed(2)}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-sm font-bold tracking-wide">
              {displaySide === 'BUY' && <TrendingUp className="h-4 w-4" />}
              {displaySide === 'SELL' && <TrendingDown className="h-4 w-4" />}
              {!isActionable && <ShieldAlert className="h-4 w-4" />}
              SIGNAL: {displaySide}
              {lockedTrade && <Lock className="h-3.5 w-3.5 text-[#f0cf88]" />}
            </span>
          </div>
          <div className="text-right">
            <span className="block text-[10px] uppercase opacity-80">Validation Status</span>
            <span className="text-xs font-semibold">{statusDisplay}</span>
          </div>
        </div>

        {riskProtection && (riskProtection.dailyLossLocked || riskProtection.drawdownLocked) && (
          <div className="border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-[11px] text-rose-200">
            Risk Protection Lockout:{' '}
            {riskProtection.dailyLossLocked
              ? `Max Daily Loss reached ($${Math.abs(riskProtection.dailyRealizedPnlUsd).toFixed(2)} / $${riskProtection.maxDailyLossUsd.toFixed(2)})`
              : `Max Drawdown reached (${riskProtection.currentDrawdownPct.toFixed(2)}% / ${riskProtection.maxDrawdownPct.toFixed(2)}%)`}
          </div>
        )}

        {/* Exact Authoritative Signal Fields */}
        <div className="divide-y divide-[#182336] border border-[#1c283d] bg-[#080d17] text-xs">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">ENTRY PRICE</span>
            <span className="font-mono-num font-semibold text-[#e9c273]">
              {isActionable && entryVal !== null ? formatPrice(entryVal, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">STOP LOSS (-{sigSlPips}p max / 1R)</span>
            <span className="font-mono-num font-semibold text-rose-400">
              {isActionable && slVal !== null ? formatPrice(slVal, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP1 (+{sigTp1Pips}p / 2R · {tp1Pct}%) {lockedTrade?.tp1HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-400">
              {isActionable && tp1Val !== null ? formatPrice(tp1Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP2 (+{sigTp2Pips}p / 3R · {tp2Pct}%) {lockedTrade?.tp2HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-400">
              {isActionable && tp2Val !== null ? formatPrice(tp2Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP3 (+{sigTp3Pips}p / 4R · {tp3Pct}% Closes) {lockedTrade?.tp3HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-300">
              {isActionable && tp3Val !== null ? formatPrice(tp3Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">RISK-REWARD</span>
            <span className="font-mono-num font-semibold text-slate-100">
              {isActionable && rrVal !== null ? `1 : ${rrVal.toFixed(2)}` : '1 : 2 / 3 / 4 (<=150p SL)'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">CONFLUENCE SCORE</span>
            <span className="font-mono-num font-semibold text-slate-100">
              {lockedTrade ? lockedTrade.confluenceScore : signal.confluenceScore} / 100
              {!lockedTrade && signal.alignedTimeframes
                ? ` (${signal.alignedTimeframes.length}/7 TFs)`
                : ''}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">TIMEFRAME</span>
            <span className="font-mono-num font-semibold uppercase text-slate-200">
              {lockedTrade ? lockedTrade.timeframe : signal.timeframe}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">MARKET STRUCTURE</span>
            <span className="font-medium text-slate-200">
              {(lockedTrade ? lockedTrade.marketStructure : signal.marketStructure).replace(/_/g, ' ')}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">ACTIVE SESSION</span>
            <span className="font-medium text-slate-200">
              {formatSessionLabel(lockedTrade ? lockedTrade.activeSession : signal.activeSession)}
              {!lockedTrade && signal.inKillzone ? ' (KZ)' : ''}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="flex items-center gap-1 text-slate-400">
              <Clock className="h-3 w-3" /> SIGNAL TIME
            </span>
            <span className="font-mono-num text-[11px] text-slate-300">
              {formatUtcTime(lockedTrade ? lockedTrade.signalTime : signal.signalTime)}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
