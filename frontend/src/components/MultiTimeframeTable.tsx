import { CheckCircle2, Clock, Table2 } from 'lucide-react';
import {
  ANALYSIS_TIMEFRAMES_DESC,
  type ConfluenceSignal,
  type DataQualityStatus,
  type TimeframeLayerRole,
} from '../../../shared/types';
import { formatShortTime } from '../utils/format';

interface MultiTimeframeTableProps {
  signal: ConfluenceSignal;
}

const ROLE_LABELS: Record<TimeframeLayerRole, string> = {
  HTF_CONTEXT: 'HTF Context',
  MTF_CONFIRM: 'Intermediate',
  ENTRY_EVAL: '5M Entry',
  SUPPLEMENTARY: 'Supplementary',
};

function dqBadgeClass(dq: DataQualityStatus): string {
  if (dq === 'GOOD') return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
  if (dq === 'LIMITED') return 'border-amber-500/35 bg-amber-500/10 text-amber-300';
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

function dirBadgeClass(dir: string): string {
  if (dir === 'BULLISH') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  if (dir === 'BEARISH') return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
  if (dir === 'MIXED') return 'border-amber-500/45 bg-amber-500/15 text-amber-200';
  return 'border-[#223049] bg-[#080d17] text-slate-400';
}

export function MultiTimeframeTable({ signal }: MultiTimeframeTableProps) {
  const matrix = signal.timeframeMatrix;

  return (
    <section aria-label="Multi-Timeframe Analysis Table" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Table2 className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Multi-Timeframe Analysis Table ({signal.symbol})
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {signal.hasTimeframeConflict && (
            <span className="border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 uppercase">
              CONFLICT DETECTED
            </span>
          )}
          <span className="text-slate-400">
            Closed Candles Only · Non-Repainting · 1D–1M Independent Evaluation
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#1c283d] bg-[#080d17] text-[10px] uppercase tracking-wider text-slate-400">
              <th className="px-4 py-2.5 font-semibold">Timeframe</th>
              <th className="px-3 py-2.5 font-semibold">Market Direction</th>
              <th className="px-3 py-2.5 font-semibold">BOS / CHoCH</th>
              <th className="px-3 py-2.5 font-semibold">Order Block Status</th>
              <th className="px-3 py-2.5 font-semibold">FVG Status</th>
              <th className="px-3 py-2.5 font-semibold">RSI(14) Divergence</th>
              <th className="px-3 py-2.5 font-semibold">Candle Confirmation</th>
              <th className="px-3 py-2.5 font-semibold">Data Quality</th>
              <th className="px-4 py-2.5 font-semibold text-right">Bias</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#172235]">
            {ANALYSIS_TIMEFRAMES_DESC.map((tf) => {
              const cell = matrix?.[tf];
              const isEntryTf = tf === '5m';
              return (
                <tr
                  key={tf}
                  className={`hover:bg-[#101829]/70 ${isEntryTf ? 'bg-[#d4a84f]/[0.04]' : ''}`}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono-num text-xs font-bold uppercase ${
                          isEntryTf ? 'text-[#f0cf88]' : 'text-white'
                        }`}
                      >
                        {tf}
                      </span>
                      <span className="border border-[#1e2c44] bg-[#080d17] px-1.5 py-0.5 text-[9px] text-slate-400 uppercase">
                        {cell ? ROLE_LABELS[cell.role] : tf === '5m' ? '5M Entry' : 'Context'}
                      </span>
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-block border px-2 py-0.5 text-[10px] font-semibold ${dirBadgeClass(
                        cell?.marketDirection ?? 'NEUTRAL'
                      )}`}
                    >
                      {cell?.marketDirection ?? 'NEUTRAL'}
                    </span>
                  </td>

                  <td className="font-mono-num px-3 py-2.5 text-[11px]">
                    <span className={cell?.bosChoch === 'DISABLED' ? 'text-slate-500' : 'text-slate-200'}>
                      {cell?.bosChoch ?? 'NONE'}
                    </span>
                  </td>

                  <td className="font-mono-num px-3 py-2.5 text-[11px]">
                    <span className={cell?.orderBlockStatus === 'DISABLED' ? 'text-slate-500' : 'text-slate-300'}>
                      {cell?.orderBlockStatus ?? 'NONE'}
                    </span>
                  </td>

                  <td className="font-mono-num px-3 py-2.5 text-[11px]">
                    <span className={cell?.fvgStatus === 'DISABLED' ? 'text-slate-500' : 'text-slate-300'}>
                      {cell?.fvgStatus ?? 'NONE'}
                    </span>
                  </td>

                  <td className="font-mono-num px-3 py-2.5 text-[11px]">
                    <span className="text-slate-400">
                      {cell?.rsiValue !== null && cell?.rsiValue !== undefined
                        ? `RSI ${cell.rsiValue.toFixed(1)} · `
                        : ''}
                    </span>
                    <span
                      className={
                        cell?.rsiDivergenceStatus === 'DISABLED'
                          ? 'text-slate-500'
                          : cell?.rsiDivergenceStatus?.includes('BULL')
                            ? 'font-semibold text-emerald-400'
                            : cell?.rsiDivergenceStatus?.includes('BEAR')
                              ? 'font-semibold text-rose-400'
                              : cell?.rsiDivergenceStatus?.includes('INVALIDATED')
                                ? 'text-amber-300'
                                : 'text-slate-300'
                      }
                    >
                      {cell?.rsiDivergenceStatus ?? 'NONE'}
                    </span>
                  </td>

                  <td className="px-3 py-2.5">
                    {cell?.candleConfirmation ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {cell.candleConfirmationLabel}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                        <Clock className="h-3.5 w-3.5" />
                        {cell?.candleConfirmationLabel ?? 'PENDING'}
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-block border px-1.5 py-0.5 text-[10px] font-semibold ${dqBadgeClass(
                        cell?.dataQuality ?? 'MISSING'
                      )}`}
                    >
                      {cell?.dataQuality ?? 'MISSING'}
                    </span>
                    {cell && (
                      <span className="ml-1.5 font-mono-num text-[10px] text-slate-500">
                        {cell.barCount} bars · {formatShortTime(cell.lastClosedBarTime)}
                      </span>
                    )}
                  </td>

                  <td className="px-4 py-2.5 text-right">
                    <span
                      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] font-semibold ${dirBadgeClass(
                        cell?.direction ?? 'NEUTRAL'
                      )}`}
                    >
                      {cell?.direction ?? 'NEUTRAL'}
                      {cell && (
                        <span className="font-mono-num opacity-80">
                          {cell.score > 0 ? `+${cell.score}` : cell.score}
                        </span>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
