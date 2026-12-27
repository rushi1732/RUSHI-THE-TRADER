import { AlertTriangle, Clock, Crosshair, Lock, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import {
  FIXED_TRADE_PIPS,
  type ConfluenceSignal,
  type InstrumentPipSpec,
  type PaperTrade,
  type RiskProtectionState,
  type Timeframe,
} from '../../../shared/types';
import { formatPrice, formatUtcTime } from '../utils/format';

interface SignalPanelProps {
  signal: ConfluenceSignal;
  activeTrade?: PaperTrade | null;
  pipSpec?: InstrumentPipSpec;
  riskProtection?: RiskProtectionState;
  onSelectEngineTimeframe?: (tf: Timeframe) => void;
}

export function SignalPanel({
  signal,
  activeTrade,
  pipSpec,
  riskProtection,
}: SignalPanelProps) {
  const lockedTrade =
    activeTrade && activeTrade.symbol === signal.symbol && activeTrade.closedAt === null
      ? activeTrade
      : null;

  const displayStatus = lockedTrade ? lockedTrade.side : signal.signalStatus;
  const isActionable = lockedTrade !== null || signal.action === 'BUY' || signal.action === 'SELL';
  const isConflict = !lockedTrade && signal.signalStatus === 'CONFLICT';

  const tp1Pct = lockedTrade ? lockedTrade.tp1ClosePct : riskProtection?.tp1ClosePct ?? 40;
  const tp2Pct = lockedTrade ? lockedTrade.tp2ClosePct : riskProtection?.tp2ClosePct ?? 35;
  const tp3Pct = Math.max(0, 100 - tp1Pct - tp2Pct);

  const pipSize =
    lockedTrade?.pipSize ?? pipSpec?.pipSize ?? (signal.symbol === 'XAUUSD' ? 0.1 : 10.0);
  const pointSize = pipSpec?.pointSize ?? (signal.symbol === 'XAUUSD' ? 0.01 : 1.0);

  const sigSlPips = lockedTrade?.slPips || signal.slPips || FIXED_TRADE_PIPS.SL;
  const sigTp1Pips = lockedTrade?.tp1Pips || signal.tp1Pips || FIXED_TRADE_PIPS.TP1;
  const sigTp2Pips = lockedTrade?.tp2Pips || signal.tp2Pips || FIXED_TRADE_PIPS.TP2;
  const sigTp3Pips = lockedTrade?.tp3Pips || signal.tp3Pips || FIXED_TRADE_PIPS.TP3;

  const rr1 = Number((sigTp1Pips / Math.max(1, sigSlPips)).toFixed(2));
  const rr2 = Number((sigTp2Pips / Math.max(1, sigSlPips)).toFixed(2));
  const rr3 = Number((sigTp3Pips / Math.max(1, sigSlPips)).toFixed(2));

  const entryVal = lockedTrade ? lockedTrade.entryPrice : signal.entryPrice;
  const slVal = lockedTrade ? lockedTrade.stopLoss : signal.stopLoss;
  const tp1Val = lockedTrade ? lockedTrade.tp1 : signal.tp1;
  const tp2Val = lockedTrade ? lockedTrade.tp2 : signal.tp2;
  const tp3Val = lockedTrade ? lockedTrade.tp3 : signal.tp3;

  const paperStatusText = lockedTrade
    ? `LOCKED (${lockedTrade.state})`
    : signal.statusLabel;

  const badgeClass =
    displayStatus === 'BUY'
      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
      : displayStatus === 'SELL'
        ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
        : isConflict
          ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
          : signal.statusLabel.includes('DISCONNECTED') || signal.statusLabel.includes('DELAYED')
            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
            : 'border-[#d4a84f]/40 bg-[#d4a84f]/10 text-[#f0cf88]';

  const priceDist = (pips: number) => `$${(pips * pipSize).toFixed(2)}`;

  return (
    <section aria-label="Main Signal Panel" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Crosshair className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            5M Paper Signal Terminal
          </h2>
        </div>

        <span className="border border-[#d4a84f]/50 bg-[#d4a84f]/15 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[#f0cf88] uppercase">
          5M Entry · 7-TF Context
        </span>
      </div>

      <div className="space-y-3 p-4">
        {/* Status Banner */}
        <div className={`flex items-center justify-between border px-3 py-2.5 ${badgeClass}`}>
          <div>
            <span className="block text-[10px] uppercase tracking-wider opacity-80">
              {signal.symbol} · 1 pip = ${pipSize.toFixed(2)} · 1 pt = ${pointSize.toFixed(2)}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-sm font-bold tracking-wide">
              {displayStatus === 'BUY' && <TrendingUp className="h-4 w-4" />}
              {displayStatus === 'SELL' && <TrendingDown className="h-4 w-4" />}
              {isConflict && <AlertTriangle className="h-4 w-4" />}
              {!isActionable && !isConflict && <ShieldAlert className="h-4 w-4" />}
              {displayStatus}
              {lockedTrade && <Lock className="h-3.5 w-3.5 text-[#f0cf88]" />}
            </span>
          </div>
          <div className="text-right">
            <span className="block text-[10px] uppercase opacity-80">Paper Trade Status</span>
            <span className="text-xs font-semibold">{paperStatusText}</span>
          </div>
        </div>

        {riskProtection && (riskProtection.dailyLossLocked || riskProtection.drawdownLocked) && (
          <div className="border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-[11px] text-rose-200">
            Research Limit Lockout:{' '}
            {riskProtection.dailyLossLocked
              ? `Max Daily Loss reached ($${Math.abs(riskProtection.dailyRealizedPnlUsd).toFixed(2)} / $${riskProtection.maxDailyLossUsd.toFixed(2)})`
              : `Max Drawdown reached (${riskProtection.currentDrawdownPct.toFixed(2)}% / ${riskProtection.maxDrawdownPct.toFixed(2)}%)`}
          </div>
        )}

        {/* Exact Educational Hypothetical Signal Fields */}
        <div className="divide-y divide-[#182336] border border-[#1c283d] bg-[#080d17] text-xs">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">SYMBOL / DIRECTION</span>
            <span className="font-mono-num font-semibold text-white">
              {signal.symbol} · {lockedTrade ? lockedTrade.side : signal.direction}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">HYPOTHETICAL ENTRY</span>
            <span className="font-mono-num font-semibold text-[#e9c273]">
              {isActionable && entryVal !== null ? formatPrice(entryVal, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              HYPOTHETICAL SL (-{sigSlPips}p / {priceDist(sigSlPips)})
            </span>
            <span className="font-mono-num font-semibold text-rose-400">
              {isActionable && slVal !== null ? formatPrice(slVal, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP1 (+{sigTp1Pips}p / {rr1}R · {priceDist(sigTp1Pips)} · {tp1Pct}%) {lockedTrade?.tp1HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-400">
              {isActionable && tp1Val !== null ? formatPrice(tp1Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP2 (+{sigTp2Pips}p / {rr2}R · {priceDist(sigTp2Pips)} · {tp2Pct}%) {lockedTrade?.tp2HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-400">
              {isActionable && tp2Val !== null ? formatPrice(tp2Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="text-slate-400">
              TP3 (+{sigTp3Pips}p / {rr3}R · {priceDist(sigTp3Pips)} · {tp3Pct}%) {lockedTrade?.tp3HitAt ? '[HIT]' : ''}
            </span>
            <span className="font-mono-num font-semibold text-emerald-300">
              {isActionable && tp3Val !== null ? formatPrice(tp3Val, signal.symbol) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <span className="shrink-0 text-slate-400">STRATEGY CONFIRM</span>
            <span className="text-right text-[11px] font-medium text-slate-200">
              {signal.strategyConfirmationSummary}
            </span>
          </div>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="flex items-center gap-1 text-slate-400">
              <Clock className="h-3 w-3" /> SIGNAL TIMESTAMP
            </span>
            <span className="font-mono-num text-[11px] text-slate-300">
              {formatUtcTime(lockedTrade ? lockedTrade.signalTime : signal.signalTime)}
            </span>
          </div>
          <div className="px-3 py-2">
            <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Reason for Signal
            </span>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
              {lockedTrade
                ? `Active paper position locked on ${lockedTrade.symbol} (${lockedTrade.timeframe.toUpperCase()}) until SL (-${lockedTrade.slPips}p) or TP3 (+${lockedTrade.tp3Pips}p) closes.`
                : signal.reasonForSignal}
            </p>
          </div>
        </div>

        <p className="text-[10px] leading-snug text-slate-500">
          Educational paper analysis only — no live broker execution, no guaranteed profit. Research SL/TP presets are configurable reference values.
        </p>
      </div>
    </section>
  );
}
