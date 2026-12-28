import { AlertTriangle, CheckCircle2, Info, Layers, XCircle } from 'lucide-react';
import type { ConfluenceSignal } from '../../../shared/types';

interface ConfluencePanelProps {
  signal: ConfluenceSignal;
}

export function ConfluencePanel({ signal }: ConfluencePanelProps) {
  const barColor =
    signal.signalStatus === 'CONFLICT'
      ? 'bg-amber-500'
      : signal.confluenceScore >= 70
        ? 'bg-emerald-500'
        : signal.confluenceScore >= 50
          ? 'bg-[#d4a84f]'
          : 'bg-slate-500';

  const dirColor = (dir: string) =>
    dir === 'BULLISH'
      ? 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10'
      : dir === 'BEARISH'
        ? 'text-rose-400 border-rose-500/35 bg-rose-500/10'
        : dir === 'MIXED'
          ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
          : 'text-slate-400 border-[#1c283d] bg-[#080d17]';

  return (
    <section aria-label="Confluence Engine" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex items-center justify-between border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Three-Strategy Confirmation ({signal.symbol})
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`border px-2 py-0.5 text-[10px] font-bold uppercase ${
              signal.signalStatus === 'BUY'
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : signal.signalStatus === 'SELL'
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                  : signal.signalStatus === 'CONFLICT'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-[#d4a84f]/40 bg-[#d4a84f]/10 text-[#f0cf88]'
            }`}
          >
            {signal.signalStatus}
          </span>
          <span className="font-mono-num text-sm font-bold text-white">
            {signal.earnedScore} / {signal.availableScore} ({signal.confirmationPct}%)
          </span>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {/* Progress bar + Dynamic Scoring Strip */}
        <div>
          <div className="h-2 w-full bg-[#131d31]">
            <div
              className={`h-full transition-all duration-300 ${barColor}`}
              style={{ width: `${Math.max(2, signal.confirmationPct)}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num">
            <span className="text-[#e9c273]">
              Active Strategies: {signal.activeStrategyCount}/3 ({signal.enabledStrategyNames.join(', ')})
            </span>
            <span className="text-slate-300">
              Earned {signal.earnedScore} / Available {signal.availableScore} pts
            </span>
          </div>
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug text-slate-400">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d4a84f]" />
            <span>{signal.scoreDisclaimer}</span>
          </p>
        </div>

        {/* 4-Layer Hierarchy: HTF Context / Intermediate / 5M Entry / 1M Supplementary */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          <div className={`border px-2 py-2 text-center ${dirColor(signal.htfBias)}`}>
            <span className="block text-[9px] uppercase tracking-wider opacity-75">HTF (1D/4H/1H)</span>
            <span className="mt-0.5 block text-[11px] font-semibold">{signal.htfBias}</span>
          </div>
          <div className={`border px-2 py-2 text-center ${dirColor(signal.mtfSetup)}`}>
            <span className="block text-[9px] uppercase tracking-wider opacity-75">MTF (30M/15M)</span>
            <span className="mt-0.5 block text-[11px] font-semibold">{signal.mtfSetup}</span>
          </div>
          <div className={`border px-2 py-2 text-center ring-1 ring-[#d4a84f]/50 ${dirColor(signal.ltfTrigger)}`}>
            <span className="block text-[9px] uppercase tracking-wider opacity-85">5M Entry</span>
            <span className="mt-0.5 block text-[11px] font-semibold">{signal.ltfTrigger}</span>
          </div>
          <div className={`border px-2 py-2 text-center ${dirColor(signal.supplementary1m)}`}>
            <span className="block text-[9px] uppercase tracking-wider opacity-75">1M Supp.</span>
            <span className="mt-0.5 block text-[11px] font-semibold">{signal.supplementary1m}</span>
          </div>
        </div>

        {/* Explicit Timeframe Conflict Callout */}
        {signal.hasTimeframeConflict && signal.conflictDetails && (
          <div className="flex items-start gap-2 border border-amber-500/45 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <div>
              <span className="font-semibold uppercase">CONFLICT: </span>
              <span>{signal.conflictDetails}</span>
            </div>
          </div>
        )}

        {/* Documented Structural Confluence Alternative */}
        {signal.alternativeConfirmationEvidence && (
          <div className="border border-sky-500/35 bg-sky-500/10 px-2.5 py-2 text-[11px] text-sky-200">
            {signal.alternativeConfirmationEvidence}
          </div>
        )}

        {/* Confirmation Gates */}
        <div className="space-y-1.5 border-t border-[#182336] pt-3">
          <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Required Confirmation Gates
          </span>
          {signal.gates.map((gate) => (
            <div
              key={gate.name}
              className="flex items-start justify-between gap-2 border border-[#172235] bg-[#080d17] px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-start gap-2">
                {gate.passed ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                <div>
                  <span className="font-medium text-slate-200">{gate.name}</span>
                  <p className="text-[10px] text-slate-400">{gate.detail}</p>
                </div>
              </div>
              <span
                className={`shrink-0 text-[10px] font-semibold uppercase ${
                  gate.passed ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {gate.passed ? 'PASS' : 'WAIT'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
