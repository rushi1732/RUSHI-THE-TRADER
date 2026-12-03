import { Terminal } from 'lucide-react';
import { useState } from 'react';
import type { NotificationItem, SystemLogItem } from '../../../shared/types';
import { formatShortTime } from '../utils/format';

interface SystemLogsPanelProps {
  logs: SystemLogItem[];
  notifications: NotificationItem[];
}

export function SystemLogsPanel({ logs, notifications }: SystemLogsPanelProps) {
  const [filter, setFilter] = useState<'ALL' | 'TRADE' | 'WARN_ERR' | 'ALERTS'>('ALL');

  const filteredLogs = logs.filter((l) => {
    if (filter === 'TRADE') return l.level === 'TRADE' || l.level === 'SIGNAL';
    if (filter === 'WARN_ERR') return l.level === 'WARN' || l.level === 'ERROR';
    return true;
  });

  return (
    <section aria-label="System Logs" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            System Audit Logs &amp; Deduplicated Alerts
          </h2>
        </div>

        <div className="inline-flex border border-[#223049] bg-[#080d17] p-0.5 text-[10px] font-semibold">
          {(['ALL', 'TRADE', 'WARN_ERR', 'ALERTS'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`px-2 py-1 ${
                filter === k ? 'bg-[#d4a84f] text-[#060910]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {k === 'WARN_ERR' ? 'WARN / ERR' : k}
            </button>
          ))}
        </div>
      </div>

      <div className="max-h-64 overflow-y-auto divide-y divide-[#151e30] bg-[#070b13] px-4 py-1 font-mono-num text-[11px]">
        {filter === 'ALERTS' ? (
          notifications.length === 0 ? (
            <p className="py-6 text-center text-slate-500">No deduplicated alert notifications dispatched yet.</p>
          ) : (
            notifications.map((n) => (
              <div key={n.dedupKey} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <div>
                  <span className="mr-2 font-semibold text-[#e9c273]">[{n.symbol}]</span>
                  <span className="font-semibold text-slate-200">{n.title}: </span>
                  <span className="text-slate-400">{n.message}</span>
                </div>
                <span className="text-[10px] text-slate-500">{formatShortTime(n.timestamp)}</span>
              </div>
            ))
          )
        ) : filteredLogs.length === 0 ? (
          <p className="py-6 text-center text-slate-500">No log entries matching filter.</p>
        ) : (
          filteredLogs.slice(0, 60).map((log) => {
            const lvlCls =
              log.level === 'ERROR'
                ? 'text-rose-400'
                : log.level === 'WARN'
                  ? 'text-amber-300'
                  : log.level === 'TRADE'
                    ? 'text-emerald-400'
                    : 'text-sky-400';

            return (
              <div key={log.id} className="flex items-baseline gap-2.5 py-1.5">
                <span className="shrink-0 text-[10px] text-slate-500">{formatShortTime(log.timestamp)}</span>
                <span className={`w-12 shrink-0 text-[10px] font-semibold ${lvlCls}`}>{log.level}</span>
                <span className="w-14 shrink-0 text-[10px] text-[#e9c273]">{log.symbol}</span>
                <span className="text-slate-300">{log.message}</span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
