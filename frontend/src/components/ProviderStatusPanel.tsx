import { Activity, AlertCircle, CheckCircle2, Server } from 'lucide-react';
import type { AssetSymbol, ProviderStatus } from '../../../shared/types';
import { formatUtcTime } from '../utils/format';

interface ProviderStatusPanelProps {
  providers: Record<AssetSymbol, ProviderStatus>;
}

export function ProviderStatusPanel({ providers }: ProviderStatusPanelProps) {
  return (
    <section aria-label="Data Provider Status" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex items-center justify-between border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Data Provider &amp; Integrity Status
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">Backend-Managed Keys · Auto-Failover</span>
      </div>

      <div className="grid grid-cols-1 divide-y divide-[#182336] md:grid-cols-2 md:divide-x md:divide-y-0">
        {(['XAUUSD', 'BTCUSD'] as const).map((sym) => {
          const st = providers[sym];
          const ok = st.health === 'LIVE';
          return (
            <div key={sym} className="space-y-2.5 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  <span className="font-semibold text-white">{sym}</span>
                  <span className="truncate text-[11px] text-slate-400">({st.primarySource})</span>
                </div>
                <span
                  className={`shrink-0 whitespace-nowrap border px-2 py-0.5 text-[10px] font-semibold ${
                    ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : st.health === 'DELAYED'
                        ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {st.health} · {st.activeTransport}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 border border-[#182336] bg-[#080d17] p-2.5 text-[11px] sm:grid-cols-3">
                <div>
                  <span className="block text-[10px] text-slate-400">Latency</span>
                  <span className="font-mono-num text-slate-200">
                    {st.latencyMs !== null ? `${st.latencyMs} ms` : '—'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Ticks Ingested</span>
                  <span className="font-mono-num text-slate-200">{st.tickCount}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Dupes Dropped</span>
                  <span className="font-mono-num text-slate-200">{st.duplicateTicksDropped}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Gaps Detected</span>
                  <span className="font-mono-num text-slate-200">{st.missingCandlesDetected}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Reconnects</span>
                  <span className="font-mono-num text-slate-200">{st.reconnectAttempts}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">Entry Gate</span>
                  <span className={st.entryAllowed ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                    {st.entryAllowed ? 'ARMED' : 'BLOCKED'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Activity className="h-3 w-3" /> Last Tick: {formatUtcTime(st.lastTickAt)}
                </span>
                <span className="font-mono-num text-[10px] text-slate-300">
                  Pip: ${st.pipSpec.pipSize.toFixed(2)} ({st.pipSpec.providerRule})
                </span>
              </div>
              {st.errorMessage && <div className="text-[11px] text-rose-400">{st.errorMessage}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
