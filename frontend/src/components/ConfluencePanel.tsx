import { CheckCircle2, Info, Layers, XCircle } from 'lucide-react';
import { SUPPORTED_TIMEFRAMES, type ConfluenceSignal } from '../../../shared/types';

interface ConfluencePanelProps {
  signal: ConfluenceSignal;
}

const MATRIX_ORDER = [...SUPPORTED_TIMEFRAMES].reverse(); // 1d -> 4h -> 1h -> 30m -> 15m -> 5m -> 1m

export function ConfluencePanel({ signal }: ConfluencePanelProps) {
  const barColor =
    signal.confluenceScore >= 70
      ? 'bg-emerald-500'
      : signal.confluenceScore >= 50
        ? 'bg-[#d4a84f]'
        : 'bg-slate-500';

  const dirColor = (dir: string) =>
    dir === 'BULLISH'
      ? 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10'
      : dir === 'BEARISH'
        ? 'text-rose-400 border-rose-500/35 bg-rose-500/10'
        : 'text-slate-400 border-[#1c283d] bg-[#080d17]';

  return (
    <section aria-label="Confluence Engine" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex items-center justify-between border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Confluence Engine ({signal.symbol})
          </h2>
        </div>
        <span className="font-mono-num text-sm font-bold text-white">
          {signal.confluenceScore} / 100
        </span>
      </div>

      <div className="space-y-3 p-4">
        {/* Progress bar */}
        <div>
          <div className="h-2 w-full bg-[#131d31]">
            <div
              className={`h-full transition-all duration-300 ${barColor}`}
              style={{ width: `${Math.max(2, signal.confluenceScore)}%` }}
            />
          </div>
          <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-slate-400">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d4a84f]" />
            <span>{signal.scoreDisclaimer}</span>
          </p>
        </div>

        {/* MTF Alignment Row */}
        <div className="grid grid-cols-3 gap-2">
          <div className={`border px-2.5 py-2 text-center ${dirColor(signal.htfBias)}`}>
            <span className="block text-[10px] uppercase tracking-wider opacity-75">HTF Bias (1D/4H/1H)</span>
            <span className="mt-0.5 block text-xs font-semibold">{signal.htfBias}</span>
          </div>
          <div className={`border px-2.5 py-2 text-center ${dirColor(signal.mtfSetup)}`}>
            <span className="block text-[10px] uppercase tracking-wider opacity-75">MTF Setup (30m/15m)</span>
            <span className="mt-0.5 block text-xs font-semibold">{signal.mtfSetup}</span>
          </div>
          <div className={`border px-2.5 py-2 text-center ${dirColor(signal.ltfTrigger)}`}>
            <span className="block text-[10px] uppercase tracking-wider opacity-75">LTF Trigger (5m/1m)</span>
            <span className="mt-0.5 block text-xs font-semibold">{signal.ltfTrigger}</span>
          </div>
        </div>

        {/* All-7 Timeframe Strategy Matrix (1D -> 1M) */}
        {signal.timeframeMatrix && (
          <div className="border border-[#172235] bg-[#080d17] p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                All-7 Timeframe Consensus (1D – 1M)
              </span>
              <span className="font-mono-num text-[10px] font-semibold text-[#e9c273]">
                {signal.alignedTimeframes ? signal.alignedTimeframes.length : 0} / 7 ALIGNED
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {MATRIX_ORDER.map((tf) => {
                const cell = signal.timeframeMatrix?.[tf];
                if (!cell) return null;
                const isExec = tf === signal.timeframe;
                const cellTone =
                  cell.direction === 'BULLISH'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : cell.direction === 'BEARISH'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      : 'border-[#1c283d] bg-[#0b111d] text-slate-400';
                const shortDir =
                  cell.direction === 'BULLISH' ? 'BUY' : cell.direction === 'BEARISH' ? 'SELL' : 'WAIT';

                return (
                  <div
                    key={tf}
                    className={`border px-1.5 py-1.5 text-center ${cellTone} ${
                      isExec ? 'ring-1 ring-[#d4a84f]/70' : ''
                    }`}
                    title={`${tf.toUpperCase()}: ${cell.direction} (${cell.score}) · ${cell.bullishCount} Bull / ${cell.bearishCount} Bear · Regime ${cell.regime}`}
                  >
                    <span className="block text-[9px] font-bold tracking-wider uppercase opacity-80">
                      {tf}
                    </span>
                    <span className="mt-0.5 block text-[10px] font-bold">{shortDir}</span>
                    <span className="font-mono-num block text-[9px] opacity-80">
                      {cell.score > 0 ? `+${cell.score}` : cell.score}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 7 Signal Validation Gates */}
        <div className="space-y-1.5 border-t border-[#182336] pt-3">
          <span className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Signal Validation Gates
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
