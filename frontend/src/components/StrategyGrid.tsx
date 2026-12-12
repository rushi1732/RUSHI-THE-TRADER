import { Check, Compass, Flame, Minus } from 'lucide-react';
import { SUPPORTED_TIMEFRAMES, type ConfluenceSignal, type LiquidityCluster } from '../../../shared/types';
import { formatPrice, formatShortTime } from '../utils/format';

interface StrategyGridProps {
  signal: ConfluenceSignal;
}

const MATRIX_TFS = [...SUPPORTED_TIMEFRAMES].reverse(); // 1d -> 4h -> 1h -> 30m -> 15m -> 5m -> 1m

export function StrategyGrid({ signal }: StrategyGridProps) {
  const heatmapStrategy = signal.strategies.find((s) => s.id === 'liquidity_heatmap');
  const clusters: LiquidityCluster[] = heatmapStrategy?.zones?.liquidityClusters || [];

  return (
    <section aria-label="Eight Strategy Analysis" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Eight Institutional Strategy Matrix ({signal.symbol})
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">
          Closed-Candle Non-Repainting Evaluation · TF {signal.timeframe.toUpperCase()}
        </span>
      </div>

      {/* Institutional Strategy Matrix Table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#1c283d] bg-[#080d17] text-[10px] uppercase tracking-wider text-slate-400">
              <th className="px-4 py-2.5 font-semibold">Strategy Module</th>
              <th className="px-3 py-2.5 font-semibold">Direction</th>
              <th className="px-3 py-2.5 font-semibold">Status</th>
              <th className="px-3 py-2.5 font-semibold">7-TF Matrix (1D–1M)</th>
              <th className="px-3 py-2.5 font-semibold text-right">Weight / Score</th>
              <th className="px-3 py-2.5 font-semibold">TF / Time</th>
              <th className="px-4 py-2.5 font-semibold">Evidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#172235]">
            {signal.strategies.map((strat) => {
              const dirStyle =
                strat.direction === 'BULLISH'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : strat.direction === 'BEARISH'
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                    : 'border-[#223049] bg-[#090e19] text-slate-400';

              return (
                <tr key={strat.id} className="hover:bg-[#101829]/70">
                  <td className="px-4 py-2.5 font-medium text-slate-100">{strat.name}</td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-block border px-2 py-0.5 text-[10px] font-semibold ${dirStyle}`}>
                      {strat.direction}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {strat.confirmed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                        <Check className="h-3.5 w-3.5" /> Confirmed
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                        <Minus className="h-3.5 w-3.5" /> Unconfirmed
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {MATRIX_TFS.map((tf) => {
                        const cellVote = signal.timeframeMatrix?.[tf]?.strategiesSummary?.[strat.id];
                        const voteDir = cellVote?.direction ?? 'NEUTRAL';
                        const isConf = Boolean(cellVote?.confirmed);
                        const pillCls =
                          voteDir === 'BULLISH'
                            ? isConf
                              ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200 font-bold'
                              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300/80'
                            : voteDir === 'BEARISH'
                              ? isConf
                                ? 'border-rose-400/70 bg-rose-500/25 text-rose-200 font-bold'
                                : 'border-rose-500/30 bg-rose-500/10 text-rose-300/80'
                              : 'border-[#1d2a42] bg-[#080d17] text-slate-500';
                        return (
                          <span
                            key={tf}
                            className={`border px-1 py-0.5 text-[9px] uppercase ${pillCls}`}
                            title={`${strat.name} on ${tf.toUpperCase()}: ${voteDir}${isConf ? ' (Confirmed)' : ''}`}
                          >
                            {tf}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="font-mono-num px-3 py-2.5 text-right text-slate-200">
                    <span className="font-semibold text-[#e9c273]">{strat.scoreContribution}</span>
                    <span className="text-slate-500"> / {strat.weight}</span>
                  </td>
                  <td className="font-mono-num px-3 py-2.5 text-[11px] text-slate-400">
                    {strat.timeframe.toUpperCase()} · {formatShortTime(strat.signalTimestamp)}
                  </td>
                  <td className="px-4 py-2.5 text-[11px] text-slate-300">
                    <ul className="space-y-0.5">
                      {strat.evidence.slice(0, 2).map((ev, idx) => (
                        <li key={idx} className="leading-snug">
                          {ev}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              );
            })}
            {signal.strategies.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">
                  Awaiting sufficient closed candles to evaluate all 8 institutional strategies...
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Strategy 8 Explicit OHLCV-Estimated Liquidity Heatmap Clusters */}
      {clusters.length > 0 && (
        <div className="border-t border-[#1c283d] bg-[#080d17] p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-[#d4a84f]" />
              <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
                OHLCV-Based Estimated Liquidity Clusters
              </h3>
            </div>
            <span className="border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
              OHLCV Estimate Only — Not Institutional L2 Order Book
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {clusters.slice(0, 8).map((c, idx) => (
              <div
                key={`${c.side}-${c.price}-${idx}`}
                className="border border-[#1c283d] bg-[#0b111d] px-3 py-2 text-[11px]"
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`font-semibold ${
                      c.side === 'BSL' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {c.side} {c.isMagnet ? '· MAGNET' : ''}
                  </span>
                  <span className="font-mono-num text-slate-400">Str {c.strength}/100</span>
                </div>
                <div className="font-mono-num mt-1 text-sm font-semibold text-white">
                  {formatPrice(c.price, signal.symbol)}
                </div>
                <div className="font-mono-num mt-0.5 text-[10px] text-slate-400">
                  Dist: {c.side === 'BSL' ? '+' : '-'}
                  {formatPrice(c.distanceAbs, signal.symbol)} ({c.distancePct.toFixed(2)}%) · {c.touches} pivots
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
