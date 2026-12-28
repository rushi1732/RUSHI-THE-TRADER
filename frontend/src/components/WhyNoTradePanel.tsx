import { AlertTriangle, CheckCircle2, Clock, HelpCircle, Info, Lock } from 'lucide-react';
import type { ConfluenceSignal, PaperTrade, SignalStatus } from '../../../shared/types';

interface WhyNoTradePanelProps {
  signal: ConfluenceSignal;
  activeTrade: PaperTrade | null;
}

function decisionBadge(status: SignalStatus): string {
  if (status === 'BUY') return 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300';
  if (status === 'SELL') return 'border-rose-500/50 bg-rose-500/15 text-rose-300';
  if (status === 'CONFLICT') return 'border-amber-500/50 bg-amber-500/15 text-amber-200';
  return 'border-[#d4a84f]/45 bg-[#d4a84f]/10 text-[#f0cf88]';
}

export function WhyNoTradePanel({ signal, activeTrade }: WhyNoTradePanelProps) {
  const lockedTrade =
    activeTrade && activeTrade.symbol === signal.symbol && activeTrade.closedAt === null
      ? activeTrade
      : null;
  const report = signal.whyNoTrade;
  const consolidatedDecision: SignalStatus = lockedTrade ? lockedTrade.side : signal.signalStatus;

  const mixedOrConflictingStrategies = signal.strategies.filter(
    (s) => s.enabled && (s.finalDirection === 'MIXED' || !s.confirmed)
  );

  return (
    <section
      aria-label="WHY NO TRADE?"
      className="border border-[#1c283d] bg-[#0b111d]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            WHY NO TRADE? ({signal.symbol} · 5M Decision Diagnostics)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lockedTrade && (
            <span className="inline-flex items-center gap-1 border border-[#d4a84f]/50 bg-[#d4a84f]/15 px-2 py-0.5 text-[10px] font-semibold text-[#f0cf88] uppercase">
              <Lock className="h-3 w-3" /> ACTIVE TRADE LOCKED ({lockedTrade.state})
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-[11px] font-bold tracking-wider uppercase ${decisionBadge(
              consolidatedDecision
            )}`}
          >
            {consolidatedDecision === 'CONFLICT' && <AlertTriangle className="h-3.5 w-3.5" />}
            {consolidatedDecision === 'WAITING' && <Clock className="h-3.5 w-3.5" />}
            {(consolidatedDecision === 'BUY' || consolidatedDecision === 'SELL') && (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            CONSOLIDATED DECISION: {consolidatedDecision}
          </span>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <div
          className={`border px-3 py-2 text-xs font-medium ${
            lockedTrade
              ? 'border-[#d4a84f]/40 bg-[#d4a84f]/10 text-[#f3d48c]'
              : signal.signalStatus === 'CONFLICT'
                ? 'border-amber-500/45 bg-amber-500/10 text-amber-200'
                : signal.signalStatus === 'BUY' || signal.signalStatus === 'SELL'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-[#223049] bg-[#080d17] text-slate-200'
          }`}
        >
          {lockedTrade
            ? `Active ${lockedTrade.side} paper position (${lockedTrade.id}) is locked on ${lockedTrade.symbol}. Single-active-trade rule blocks any new entry until TP3 or SL closes.`
            : report.headline}
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Blocking Reasons / Active Signal Reasons */}
          <div className="border border-[#172235] bg-[#080d17] p-3">
            <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {report.blocked ? 'Blocking Conditions' : 'Confirmed Setup Summary'}
            </span>
            <ul className="mt-1.5 space-y-1 text-[11px] leading-snug text-slate-300">
              {report.reasons.map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
            </ul>
          </div>

          {/* Strategy Confirmation Status */}
          <div className="border border-[#172235] bg-[#080d17] p-3">
            <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Unconfirmed / Conflicting Modules ({mixedOrConflictingStrategies.length}/{signal.activeStrategyCount})
            </span>
            {report.missingConfirmations.length === 0 ? (
              <p className="mt-1.5 text-[11px] text-emerald-400">
                All {signal.activeStrategyCount}/{signal.activeStrategyCount} enabled module(s) ({signal.enabledStrategyNames.join(', ')}) confirmed in aligned direction.
              </p>
            ) : (
              <ul className="mt-1.5 space-y-1 text-[11px] leading-snug text-amber-200/90">
                {report.missingConfirmations.map((m, i) => (
                  <li key={i}>• {m}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Conflict & Historical vs Current Clarification */}
          <div className="border border-[#172235] bg-[#080d17] p-3">
            <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Timeframe Conflicts &amp; Evidence Discipline
            </span>
            {report.conflicts.length > 0 ? (
              <ul className="mt-1.5 space-y-1 text-[11px] leading-snug text-amber-300">
                {report.conflicts.map((c, i) => (
                  <li key={i}>• CONFLICT: {c}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400">
                No HTF-vs-5M conflict flagged right now; entry requires all {signal.activeStrategyCount}/{signal.activeStrategyCount} enabled strategy gate(s) to align.
              </p>
            )}
            <p className="mt-2 flex items-start gap-1.5 border-t border-[#151e30] pt-2 text-[10px] leading-snug text-slate-400">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-[#d4a84f]" />
              <span>{report.historicalVsCurrentNote}</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
