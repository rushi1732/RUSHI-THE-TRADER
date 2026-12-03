import { BarChart3, FlaskConical, Play } from 'lucide-react';
import { useState } from 'react';
import type {
  AssetSymbol,
  BacktestReport,
  PaperAnalytics,
  Timeframe,
} from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUsd, formatUtcTime } from '../utils/format';

interface PerformanceAnalyticsProps {
  analytics: PaperAnalytics;
  selectedAsset: AssetSymbol;
  latestBacktests: Partial<Record<AssetSymbol, BacktestReport>>;
  onRunBacktest: (symbol: AssetSymbol, tf: Timeframe) => Promise<void>;
}

const BACKTEST_TFS: Timeframe[] = ['5m', '15m', '30m', '1h', '4h'];

export function PerformanceAnalytics({
  analytics,
  selectedAsset,
  latestBacktests,
  onRunBacktest,
}: PerformanceAnalyticsProps) {
  const [tab, setTab] = useState<'PAPER' | 'BACKTEST'>('PAPER');
  const [btTf, setBtTf] = useState<Timeframe>('15m');
  const [runningBt, setRunningBt] = useState(false);

  const bt = latestBacktests[selectedAsset] || null;

  const handleRun = async () => {
    setRunningBt(true);
    try {
      await onRunBacktest(selectedAsset, btTf);
    } finally {
      setRunningBt(false);
    }
  };

  return (
    <section aria-label="Performance Analytics" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Performance Analytics
          </h2>
        </div>

        <div className="inline-flex border border-[#223049] bg-[#080d17] p-0.5" role="tablist">
          <button
            type="button"
            onClick={() => setTab('PAPER')}
            className={`px-3 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'PAPER'
                ? 'bg-[#d4a84f] text-[#060910]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            LIVE PAPER TRADING
          </button>
          <button
            type="button"
            onClick={() => setTab('BACKTEST')}
            className={`inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold transition-colors ${
              tab === 'BACKTEST'
                ? 'bg-[#d4a84f] text-[#060910]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FlaskConical className="h-3 w-3" />
            HISTORICAL BACKTEST (SIMULATED)
          </button>
        </div>
      </div>

      {tab === 'PAPER' ? (
        <div className="space-y-4 p-4">
          {/* Paper Portfolio Summary KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Balance</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-white">
                {formatUsd(analytics.balanceUsd)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Equity</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-[#e9c273]">
                {formatUsd(analytics.equityUsd)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Win Rate</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.winRatePct.toFixed(1)}%
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">W / L</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                <span className="text-emerald-400">{analytics.wins}</span> /{' '}
                <span className="text-rose-400">{analytics.losses}</span>
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Profit Factor</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.profitFactor.toFixed(2)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Max Drawdown</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-rose-400">
                {analytics.maxDrawdownPct.toFixed(2)}%
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Avg Planned R:R</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                1 : {analytics.averageRiskReward.toFixed(2)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <span className="block text-[10px] uppercase text-slate-400">Avg Realized R</span>
              <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                {analytics.averageRMultiple.toFixed(2)}R
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Strategy Attribution */}
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                Live Paper Strategy Performance
              </h3>
              {analytics.byStrategy.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No closed paper trades yet to attribute by strategy.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1c283d] text-[10px] text-slate-400 uppercase">
                        <th className="py-1.5">Strategy</th>
                        <th className="py-1.5 text-right">Trades</th>
                        <th className="py-1.5 text-right">Win %</th>
                        <th className="py-1.5 text-right">Avg R</th>
                        <th className="py-1.5 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e30]">
                      {analytics.byStrategy.map((r) => (
                        <tr key={r.strategyId}>
                          <td className="py-1.5 text-slate-200">{r.strategyName}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.trades}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.winRatePct}%</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.avgR}R</td>
                          <td
                            className={`font-mono-num py-1.5 text-right font-semibold ${
                              r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatUsd(r.netPnlUsd, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Session Attribution */}
            <div className="border border-[#182336] bg-[#080d17] p-3">
              <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
                Live Paper Session Performance
              </h3>
              {analytics.bySession.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No closed paper trades yet to attribute by trading session.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1c283d] text-[10px] text-slate-400 uppercase">
                        <th className="py-1.5">Session</th>
                        <th className="py-1.5 text-right">Trades</th>
                        <th className="py-1.5 text-right">Win %</th>
                        <th className="py-1.5 text-right">Avg R</th>
                        <th className="py-1.5 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e30]">
                      {analytics.bySession.map((r) => (
                        <tr key={r.session}>
                          <td className="py-1.5 text-slate-200">{formatSessionLabel(r.session)}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.trades}</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.winRatePct}%</td>
                          <td className="font-mono-num py-1.5 text-right text-slate-300">{r.avgR}R</td>
                          <td
                            className={`font-mono-num py-1.5 text-right font-semibold ${
                              r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {formatUsd(r.netPnlUsd, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-4">
          {/* Historical Walk-Forward Controls + Separation Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 border border-[#d4a84f]/30 bg-[#d4a84f]/5 px-3 py-2.5">
            <div className="text-xs">
              <span className="font-semibold text-[#f0cf88]">
                HISTORICAL WALK-FORWARD SIMULATION ({selectedAsset})
              </span>
              <p className="text-[11px] text-slate-400">
                Strictly causal bar-by-bar simulation (zero look-ahead, closed candles only, next-bar open execution, realistic spread &amp; slippage). Distinct from live paper balance.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex border border-[#223049] bg-[#080d17] p-0.5">
                {BACKTEST_TFS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setBtTf(tf)}
                    className={`px-2 py-1 text-[10px] font-semibold uppercase ${
                      btTf === tf ? 'bg-[#d4a84f] text-[#060910]' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={runningBt}
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 border border-[#d4a84f]/60 bg-[#d4a84f] px-3 py-1.5 text-xs font-semibold text-[#060910] hover:bg-[#e1b862] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {runningBt ? 'Running...' : 'Run Walk-Forward'}
              </button>
            </div>
          </div>

          {!bt ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No backtest run yet for {selectedAsset}. Click Run Walk-Forward to test historical bars.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Candles Tested</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-white">
                    {bt.candlesTested} ({bt.timeframe})
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Sim Trades</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-white">
                    {bt.totalTrades} ({bt.tradesPerDay}/day)
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Win Rate</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                    {bt.winRatePct.toFixed(1)}%
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Profit Factor</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                    {bt.profitFactor.toFixed(2)}
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Max DD</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-rose-400">
                    {bt.maxDrawdownPct.toFixed(2)}%
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Avg R-Multiple</span>
                  <span className="font-mono-num mt-1 block text-sm font-bold text-slate-100">
                    {bt.averageRMultiple.toFixed(2)}R
                  </span>
                </div>
                <div className="border border-[#182336] bg-[#080d17] p-3">
                  <span className="block text-[10px] uppercase text-slate-400">Net Sim P&amp;L</span>
                  <span
                    className={`font-mono-num mt-1 block text-sm font-bold ${
                      bt.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatUsd(bt.netPnlUsd, true)}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-400">
                Assumptions: Spread {formatPrice(bt.assumedSpread, bt.symbol)} · Slippage{' '}
                {formatPrice(bt.assumedSlippage, bt.symbol)} · Window {formatUtcTime(bt.startTime)} to{' '}
                {formatUtcTime(bt.endTime)}
              </div>

              {/* Strategy-by-Strategy Backtest Table */}
              <div className="overflow-x-auto border border-[#182336] bg-[#080d17]">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1c283d] text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="px-3 py-2">Standalone Strategy</th>
                      <th className="px-3 py-2 text-right">Trades</th>
                      <th className="px-3 py-2 text-right">Win %</th>
                      <th className="px-3 py-2 text-right">Profit Factor</th>
                      <th className="px-3 py-2 text-right">Max DD %</th>
                      <th className="px-3 py-2 text-right">Avg R</th>
                      <th className="px-3 py-2 text-right">Freq / Day</th>
                      <th className="px-3 py-2 text-right">Net Return %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#151e30]">
                    {bt.strategyBreakdown.map((s) => (
                      <tr key={s.strategyId}>
                        <td className="px-3 py-2 font-medium text-slate-200">{s.strategyName}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.trades}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.winRatePct}%</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.profitFactor}</td>
                        <td className="font-mono-num px-3 py-2 text-right text-rose-400">{s.maxDrawdownPct}%</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-300">{s.avgRMultiple}R</td>
                        <td className="font-mono-num px-3 py-2 text-right text-slate-400">{s.tradesPerDay}</td>
                        <td
                          className={`font-mono-num px-3 py-2 text-right font-semibold ${
                            s.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {s.netReturnPct >= 0 ? '+' : ''}
                          {s.netReturnPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
