import { History } from 'lucide-react';
import type { PaperTrade } from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUsd, formatUtcTime } from '../utils/format';

interface TradeHistoryTableProps {
  trades: PaperTrade[];
}

export function TradeHistoryTable({ trades }: TradeHistoryTableProps) {
  return (
    <section aria-label="Trade History" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex items-center justify-between border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Closed Paper Trade History
          </h2>
        </div>
        <span className="font-mono-num text-xs text-slate-400">{trades.length} closed</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#1c283d] bg-[#080d17] text-[10px] uppercase tracking-wider text-slate-400">
              <th className="px-4 py-2.5 font-semibold">Trade ID</th>
              <th className="px-3 py-2.5 font-semibold">Asset / Side</th>
              <th className="px-3 py-2.5 font-semibold text-right">Hypothetical Entry</th>
              <th className="px-3 py-2.5 font-semibold text-right">Hypothetical SL / TP3</th>
              <th className="px-3 py-2.5 font-semibold text-right">Hypothetical Exit</th>
              <th className="px-3 py-2.5 font-semibold">SL / TP Outcome</th>
              <th className="px-3 py-2.5 font-semibold text-right">P&amp;L / R</th>
              <th className="px-3 py-2.5 font-semibold">Session</th>
              <th className="px-4 py-2.5 font-semibold">Closed At</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#172235]">
            {trades.map((t) => (
              <tr key={t.id} className="hover:bg-[#101829]/60">
                <td className="font-mono-num px-4 py-2.5 text-[11px] text-slate-300">{t.id}</td>
                <td className="px-3 py-2.5">
                  <span className="font-semibold text-white">{t.symbol}</span>{' '}
                  <span
                    className={`ml-1 text-[11px] font-bold ${
                      t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {t.side}
                  </span>
                  <span className="ml-1 font-mono-num text-[10px] text-slate-500">
                    {t.timeframe.toUpperCase()}
                  </span>
                </td>
                <td className="font-mono-num px-3 py-2.5 text-right text-slate-200">
                  {formatPrice(t.entryPrice, t.symbol)}
                </td>
                <td className="font-mono-num px-3 py-2.5 text-right text-[11px]">
                  <span className="text-rose-400">{formatPrice(t.stopLoss, t.symbol)}</span>
                  <span className="text-slate-500"> / </span>
                  <span className="text-emerald-400">{formatPrice(t.tp3, t.symbol)}</span>
                  <span className="block text-[9px] text-slate-500">
                    -{t.slPips}p / +{t.tp3Pips}p
                  </span>
                </td>
                <td className="font-mono-num px-3 py-2.5 text-right text-slate-200">
                  {formatPrice(t.exitPrice, t.symbol)}
                </td>
                <td className="px-3 py-2.5 text-[11px]">
                  <span
                    className={`border px-1.5 py-0.5 text-[10px] font-semibold ${
                      t.exitReason === 'TP3_HIT'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {t.exitReason}
                  </span>
                  {t.tp1HitAt && <span className="ml-1 text-[10px] text-emerald-400">TP1</span>}
                  {t.tp2HitAt && <span className="ml-1 text-[10px] text-emerald-400">TP2</span>}
                </td>
                <td
                  className={`font-mono-num px-3 py-2.5 text-right font-semibold ${
                    t.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatUsd(t.realizedPnlUsd, true)} ({t.rMultiple.toFixed(2)}R)
                </td>
                <td className="px-3 py-2.5 text-[11px] text-slate-300">
                  {formatSessionLabel(t.activeSession)}
                </td>
                <td className="font-mono-num px-4 py-2.5 text-[11px] text-slate-400">
                  {formatUtcTime(t.closedAt)}
                </td>
              </tr>
            ))}
            {trades.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-xs text-slate-400">
                  No closed paper trades yet. Active or pending trades preserve strict single-position discipline.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
