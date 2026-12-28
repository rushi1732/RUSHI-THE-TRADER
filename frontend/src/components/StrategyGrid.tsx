import { AlertCircle, Check, Clock, Compass, Minus } from 'lucide-react';
import {
  ANALYSIS_TIMEFRAMES_DESC,
  type ConfluenceSignal,
  type DataQualityStatus,
  type StrategyOutput,
} from '../../../shared/types';
import { formatUtcTime } from '../utils/format';

interface StrategyGridProps {
  signal: ConfluenceSignal;
}

function directionClass(dir: string): string {
  if (dir === 'BULLISH') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  if (dir === 'BEARISH') return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
  if (dir === 'MIXED') return 'border-amber-500/45 bg-amber-500/15 text-amber-200';
  return 'border-[#223049] bg-[#080d17] text-slate-400';
}

function dqClass(dq: DataQualityStatus): string {
  if (dq === 'GOOD') return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
  if (dq === 'LIMITED') return 'border-amber-500/35 bg-amber-500/10 text-amber-300';
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

function StrategyMetricRows({ strat }: { strat: StrategyOutput }) {
  if (strat.id === 'smc_structure') {
    return (
      <div className="grid grid-cols-2 gap-1.5 border border-[#172235] bg-[#080d17] p-2 text-[10px]">
        <div>
          <span className="block text-slate-500 uppercase">BOS / CHoCH</span>
          <span className="font-mono-num font-semibold text-slate-200">
            {String(strat.metrics.bosChochLabel || 'NONE')}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">Structure</span>
          <span className="font-mono-num font-semibold text-slate-200">
            {String(strat.metrics.regime || 'CONSOLIDATION').replace(/_/g, ' ')}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">Swing Sequence</span>
          <span className="font-mono-num font-semibold text-[#e9c273]">
            {String(strat.metrics.swingSequence || 'N/A')}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">Last High / Low</span>
          <span className="font-mono-num text-slate-200">
            {strat.metrics.lastSwingHigh ?? '—'} / {strat.metrics.lastSwingLow ?? '—'}
          </span>
        </div>
      </div>
    );
  }

  if (strat.id === 'ob_fvg') {
    return (
      <div className="grid grid-cols-2 gap-1.5 border border-[#172235] bg-[#080d17] p-2 text-[10px]">
        <div>
          <span className="block text-slate-500 uppercase">Order Block</span>
          <span className="font-mono-num font-semibold text-slate-200">
            {String(strat.metrics.obStatus || 'NONE')}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">FVG / Fill %</span>
          <span className="font-mono-num font-semibold text-slate-200">
            {String(strat.metrics.fvgStatus || 'NONE')}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">OB + FVG Confluence</span>
          <span
            className={`font-semibold ${
              strat.metrics.hasObFvgConfluence ? 'text-emerald-400' : 'text-slate-400'
            }`}
          >
            {strat.metrics.hasObFvgConfluence ? 'ACTIVE OVERLAP' : 'NONE'}
          </span>
        </div>
        <div>
          <span className="block text-slate-500 uppercase">Zones (Fresh / Mit.)</span>
          <span className="font-mono-num text-slate-200">
            OB {String(strat.metrics.freshObs ?? 0)}F/{String(strat.metrics.mitigatedObs ?? 0)}M · FVG {String(strat.metrics.freshFvgs ?? 0)}F
          </span>
        </div>
      </div>
    );
  }

  const rsiVal = strat.metrics.rsi14;
  const divStatus = String(strat.metrics.divergenceStatus || 'NONE');
  const divClass = String(strat.metrics.divergenceClass || 'NONE');
  const divKind = String(strat.metrics.divergenceKind || 'NONE');
  const isInv = Boolean(strat.metrics.invalidated);

  return (
    <div className="grid grid-cols-2 gap-1.5 border border-[#172235] bg-[#080d17] p-2 text-[10px]">
      <div>
        <span className="block text-slate-500 uppercase">RSI(14) Value</span>
        <span className="font-mono-num font-semibold text-slate-100">
          {rsiVal !== null && rsiVal !== undefined ? Number(rsiVal).toFixed(2) : '—'}{' '}
          <span className="text-[9px] text-slate-400">
            ({String(strat.metrics.rsiZone || '50')})
          </span>
        </span>
      </div>
      <div>
        <span className="block text-slate-500 uppercase">Regular / Hidden</span>
        <span
          className={`font-semibold ${
            isInv
              ? 'text-amber-300'
              : divKind === 'BULLISH'
                ? 'text-emerald-400'
                : divKind === 'BEARISH'
                  ? 'text-rose-400'
                  : 'text-slate-400'
          }`}
        >
          {divClass !== 'NONE' && divKind !== 'NONE'
            ? `${divClass} ${divKind}`
            : divStatus}
        </span>
      </div>
      <div>
        <span className="block text-slate-500 uppercase">Price Swing Points</span>
        <span className="font-mono-num text-slate-200">
          {String(strat.metrics.priceSwings || 'N/A')}
        </span>
      </div>
      <div>
        <span className="block text-slate-500 uppercase">RSI Swing Points</span>
        <span className="font-mono-num text-[#e9c273]">
          {String(strat.metrics.rsiSwings || 'N/A')}
        </span>
      </div>
    </div>
  );
}

export function StrategyGrid({ signal }: StrategyGridProps) {
  return (
    <section
      aria-label="Three Institutional Strategy Matrix"
      className="border border-[#1c283d] bg-[#0b111d]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            THREE INSTITUTIONAL STRATEGY MATRIX ({signal.symbol})
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">
          Closed-Candle Non-Repainting · Entry TF {signal.timeframe.toUpperCase()} · {signal.activeStrategyCount}/3 Active
        </span>
      </div>

      {signal.strategies.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-slate-400">
          Awaiting sufficient closed candles to evaluate enabled institutional strategy modules...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-3">
          {signal.strategies.map((strat) =>
            !strat.enabled ? (
              <article
                key={strat.id}
                className="flex flex-col justify-between space-y-3 border border-[#172235] bg-[#070b13] p-4 opacity-75"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#151e30] pb-2.5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-400">{strat.name}</h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                          DISABLED
                        </span>
                        <span className="border border-[#1e2c44] bg-[#080d17] px-2 py-0.5 text-[10px] text-slate-500 uppercase">
                          EXCLUDED FROM CONFLUENCE
                        </span>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9px] uppercase text-slate-500">Weight</span>
                      <span className="font-mono-num text-xs font-semibold text-slate-500">
                        0 / {strat.weight}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-400">{strat.explanation}</p>
                </div>
                <div className="flex items-center justify-between border-t border-[#151e30] pt-2 text-[10px] text-slate-500">
                  <span>Dynamic Strategy Control</span>
                  <span>Re-enable above to include</span>
                </div>
              </article>
            ) : (
            <article
              key={strat.id}
              className="flex flex-col justify-between space-y-3 border border-[#1c283d] bg-[#090f1a] p-4"
            >
              <div className="space-y-3">
                {/* Header: Strategy Name + Final Direction + Confirmed Direction + Data Quality */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#172235] pb-2.5">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{strat.name}</h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-block border px-2 py-0.5 text-[10px] font-semibold ${directionClass(
                          strat.finalDirection
                        )}`}
                      >
                        FINAL: {strat.finalDirection}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold ${
                          strat.confirmed && strat.confirmedDirection !== 'NONE'
                            ? directionClass(strat.confirmedDirection)
                            : 'border-[#243451] bg-[#080d17] text-slate-400'
                        }`}
                      >
                        {strat.confirmed ? <Check className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                        CONFIRMED: {strat.confirmedDirection}
                      </span>
                      <span
                        className={`inline-block border px-1.5 py-0.5 text-[10px] font-semibold ${dqClass(
                          strat.dataQuality
                        )}`}
                      >
                        DQ: {strat.dataQuality}
                      </span>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="block text-[9px] uppercase text-slate-500">Score</span>
                    <span className="font-mono-num text-xs font-bold text-[#e9c273]">
                      {strat.scoreContribution} / {strat.weight}
                    </span>
                  </div>
                </div>

                {/* Key Strategy Metrics */}
                <StrategyMetricRows strat={strat} />

                {/* Timeframe Evidence Strip (1D -> 1M) */}
                <div>
                  <span className="mb-1.5 block text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Timeframe Evidence (1D–1M)
                  </span>
                  <div className="grid grid-cols-7 gap-1">
                    {ANALYSIS_TIMEFRAMES_DESC.map((tf) => {
                      const cellVote = signal.timeframeMatrix?.[tf]?.strategiesSummary?.[strat.id];
                      const voteDir = cellVote?.direction ?? 'NEUTRAL';
                      const isConf = Boolean(cellVote?.confirmed);
                      const pillCls =
                        voteDir === 'BULLISH'
                          ? isConf
                            ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200 font-bold'
                            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300/85'
                          : voteDir === 'BEARISH'
                            ? isConf
                              ? 'border-rose-400/70 bg-rose-500/25 text-rose-200 font-bold'
                              : 'border-rose-500/30 bg-rose-500/10 text-rose-300/85'
                            : voteDir === 'MIXED'
                              ? 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                              : 'border-[#1d2a42] bg-[#080d17] text-slate-500';

                      return (
                        <div
                          key={tf}
                          className={`border py-1 text-center text-[9px] uppercase ${pillCls}`}
                          title={`${strat.name} on ${tf.toUpperCase()}: ${voteDir}${isConf ? ' (Confirmed)' : ''}`}
                        >
                          {tf}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Separated Current Candle vs Historical Evidence */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="border border-sky-500/25 bg-sky-500/[0.04] p-2">
                    <span className="block text-[9px] font-semibold tracking-wider text-sky-300 uppercase">
                      Current Candle Evidence
                    </span>
                    <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-300">
                      {strat.currentCandleEvidence.length > 0 ? (
                        strat.currentCandleEvidence.slice(0, 3).map((ev, i) => <li key={i}>• {ev}</li>)
                      ) : (
                        <li className="text-slate-500">No closed trigger yet</li>
                      )}
                    </ul>
                  </div>
                  <div className="border border-[#1c283d] bg-[#080d17] p-2">
                    <span className="block text-[9px] font-semibold tracking-wider text-slate-400 uppercase">
                      Historical Evidence (Context Only)
                    </span>
                    <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-400">
                      {strat.historicalEvidence.length > 0 ? (
                        strat.historicalEvidence.slice(0, 3).map((ev, i) => <li key={i}>• {ev}</li>)
                      ) : (
                        <li className="text-slate-500">None recorded</li>
                      )}
                    </ul>
                  </div>
                </div>

                {/* Active Bullish & Bearish Evidence Lists */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="border border-emerald-500/20 bg-emerald-500/[0.04] p-2">
                    <span className="block text-[9px] font-semibold tracking-wider text-emerald-400 uppercase">
                      Bullish Evidence
                    </span>
                    <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-300">
                      {strat.bullishEvidence.length > 0 ? (
                        strat.bullishEvidence.slice(0, 3).map((ev, i) => <li key={i}>• {ev}</li>)
                      ) : (
                        <li className="text-slate-500">None currently</li>
                      )}
                    </ul>
                  </div>
                  <div className="border border-rose-500/20 bg-rose-500/[0.04] p-2">
                    <span className="block text-[9px] font-semibold tracking-wider text-rose-400 uppercase">
                      Bearish Evidence
                    </span>
                    <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-300">
                      {strat.bearishEvidence.length > 0 ? (
                        strat.bearishEvidence.slice(0, 3).map((ev, i) => <li key={i}>• {ev}</li>)
                      ) : (
                        <li className="text-slate-500">None currently</li>
                      )}
                    </ul>
                  </div>
                </div>

                {/* Unconfirmed Conditions */}
                {strat.unconfirmedConditions.length > 0 && (
                  <div className="border border-amber-500/25 bg-amber-500/[0.05] px-2.5 py-2">
                    <span className="flex items-center gap-1 text-[9px] font-semibold tracking-wider text-amber-300 uppercase">
                      <AlertCircle className="h-3 w-3" /> Unconfirmed Conditions
                    </span>
                    <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-300">
                      {strat.unconfirmedConditions.slice(0, 2).map((u, i) => (
                        <li key={i}>• {u}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Detailed Explanation */}
                <p className="text-[11px] leading-relaxed text-slate-300">{strat.explanation}</p>
              </div>

              {/* Latest Update Footer */}
              <div className="flex items-center justify-between border-t border-[#172235] pt-2 text-[10px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" /> Latest Update
                </span>
                <span className="font-mono-num text-slate-300">
                  {strat.timeframe.toUpperCase()} · {formatUtcTime(strat.signalTimestamp)}
                </span>
              </div>
            </article>
            )
          )}
        </div>
      )}
    </section>
  );
}
