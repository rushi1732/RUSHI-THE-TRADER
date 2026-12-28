import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AssetSymbol,
  BacktestReport,
  Candle,
  ConfluenceSignal,
  EnabledStrategiesConfig,
  LiveQuote,
  NotificationItem,
  PaperAnalytics,
  PaperTrade,
  ProviderStatus,
  SystemLogItem,
  TerminalBootstrapState,
  Timeframe,
} from '../../shared/types';
import { ActiveTradePanel } from './components/ActiveTradePanel';
import { CandlestickChartPanel } from './components/CandlestickChartPanel';
import { ConfluencePanel } from './components/ConfluencePanel';
import { DynamicStrategyControl } from './components/DynamicStrategyControl';
import { HeaderBar } from './components/HeaderBar';
import { MarketOverview } from './components/MarketOverview';
import { MultiTimeframeTable } from './components/MultiTimeframeTable';
import { PerformanceAnalytics, type BacktestPresetOverride } from './components/PerformanceAnalytics';
import { ProviderStatusPanel } from './components/ProviderStatusPanel';
import { SignalPanel } from './components/SignalPanel';
import { StrategyGrid } from './components/StrategyGrid';
import { SystemLogsPanel } from './components/SystemLogsPanel';
import { TradeHistoryTable } from './components/TradeHistoryTable';
import { WhyNoTradePanel } from './components/WhyNoTradePanel';
import { alertAudio } from './services/alertAudio';
import {
  fetchBootstrap,
  fetchCandles,
  fetchLogs,
  resetPaperAccount,
  resetStrategyConfig,
  runBacktest,
  setSignalTimeframe,
  updateRiskConfig,
  updateStrategyConfig,
  type RiskConfigPayload,
  type StrategyConfigResponse,
} from './services/apiClient';
import { TerminalWsClient } from './services/wsClient';

export function App() {
  const [state, setState] = useState<TerminalBootstrapState | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<AssetSymbol>('XAUUSD');
  const [chartLayout, setChartLayout] = useState<'SINGLE' | 'SPLIT'>('SPLIT');
  const [chartTimeframes, setChartTimeframes] = useState<Record<AssetSymbol, Timeframe>>({
    XAUUSD: '5m',
    BTCUSD: '5m',
  });
  const [latestTickCandles, setLatestTickCandles] = useState<Record<string, Candle | null>>({});
  const [wsConnected, setWsConnected] = useState(false);
  const [httpSyncLive, setHttpSyncLive] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const wsRef = useRef<TerminalWsClient | null>(null);
  const chartTimeframesRef = useRef(chartTimeframes);
  chartTimeframesRef.current = chartTimeframes;

  const applyBootstrap = useCallback((boot: TerminalBootstrapState) => {
    setState((prev) => {
      if (prev) {
        const seen = new Set(prev.notifications.map((n) => n.dedupKey));
        for (const n of boot.notifications) {
          if (!seen.has(n.dedupKey)) alertAudio.dispatch(n);
        }
      } else {
        alertAudio.seedExisting(boot.notifications);
      }
      return boot;
    });
    setHttpSyncLive(true);
    setLoadError(null);
  }, []);

  useEffect(() => {
    fetchBootstrap()
      .then(applyBootstrap)
      .catch((err) => setLoadError((err as Error).message));

    const client = new TerminalWsClient(
      (event, data) => {
        if (event === 'bootstrap') {
          applyBootstrap(data as TerminalBootstrapState);
          return;
        }
        if (event === 'market:tick') {
          const payload = data as {
            quote: LiveQuote;
            candles: Candle[];
            providerStatus: ProviderStatus;
            activeTrade: PaperTrade | null;
            tradeState: TerminalBootstrapState['assets']['XAUUSD']['tradeState'];
          };
          const sym = payload.quote.symbol;
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [sym]: {
                  ...prev.assets[sym],
                  quote: payload.quote,
                  providerStatus: payload.providerStatus,
                  activeTrade: payload.activeTrade,
                  tradeState: payload.tradeState,
                },
              },
            };
          });
          if (payload.candles.length > 0) {
            setLatestTickCandles((prev) => {
              const next = { ...prev };
              for (const c of payload.candles) {
                next[`${c.symbol}:${c.timeframe}`] = c;
              }
              return next;
            });
          }
          return;
        }
        if (event === 'provider:status') {
          const st = data as ProviderStatus;
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [st.symbol]: {
                  ...prev.assets[st.symbol],
                  providerStatus: st,
                },
              },
            };
          });
          return;
        }
        if (event === 'signal:updated') {
          const payload = data as {
            symbol: AssetSymbol;
            signal: ConfluenceSignal;
            tradeState: TerminalBootstrapState['assets']['XAUUSD']['tradeState'];
          };
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [payload.symbol]: {
                  ...prev.assets[payload.symbol],
                  signal: payload.signal,
                  tradeState: payload.tradeState,
                },
              },
            };
          });
          return;
        }
        if (event === 'trade:updated') {
          const payload = data as { trade: PaperTrade };
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [payload.trade.symbol]: {
                  ...prev.assets[payload.trade.symbol],
                  activeTrade: payload.trade,
                  tradeState: payload.trade.state,
                },
              },
            };
          });
          return;
        }
        if (event === 'trade:closed') {
          const payload = data as {
            trade: PaperTrade;
            history: PaperTrade[];
            analytics: PaperAnalytics;
          };
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [payload.trade.symbol]: {
                  ...prev.assets[payload.trade.symbol],
                  activeTrade: null,
                  tradeState: 'WAITING',
                },
              },
              tradeHistory: payload.history,
              analytics: payload.analytics,
            };
          });
          return;
        }
        if (event === 'analytics:updated') {
          const analytics = data as PaperAnalytics;
          setState((prev) => (prev ? { ...prev, analytics } : prev));
          return;
        }
        if (event === 'notification:new') {
          const notif = data as NotificationItem;
          alertAudio.dispatch(notif);
          setState((prev) =>
            prev ? { ...prev, notifications: [notif, ...prev.notifications].slice(0, 50) } : prev
          );
          return;
        }
        if (event === 'backtest:completed') {
          const report = data as BacktestReport;
          setState((prev) => {
            if (!prev) return prev;
            const existingHist = prev.backtestHistory?.[report.symbol] ?? [];
            const nextHist = [
              report,
              ...existingHist.filter(
                (item) =>
                  item.id !== report.id &&
                  (item.strategyConfigKey !== report.strategyConfigKey || item.timeframe !== report.timeframe)
              ),
            ].slice(0, 12);
            return {
              ...prev,
              latestBacktests: { ...prev.latestBacktests, [report.symbol]: report },
              backtestHistory: {
                ...(prev.backtestHistory ?? {}),
                [report.symbol]: nextHist,
              },
            };
          });
          return;
        }
        if (event === 'strategyConfig:updated') {
          const payload = data as {
            symbol: AssetSymbol;
            enabledStrategies: EnabledStrategiesConfig;
            signal: ConfluenceSignal;
          };
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: {
                ...prev.assets,
                [payload.symbol]: {
                  ...prev.assets[payload.symbol],
                  enabledStrategies: payload.enabledStrategies,
                  signal: payload.signal,
                },
              },
            };
          });
        }
      },
      setWsConnected
    );

    wsRef.current = client;
    client.connect();

    const logPoll = window.setInterval(() => {
      fetchLogs()
        .then((res) => {
          setState((prev) => (prev ? { ...prev, logs: res.logs as SystemLogItem[] } : prev));
        })
        .catch(() => {});
    }, 10_000);

    return () => {
      window.clearInterval(logPoll);
      client.disconnect();
    };
  }, [applyBootstrap]);

  // Automatic REST Live Sync fallback when running on serverless hosts (e.g. Vercel without WebSocket)
  useEffect(() => {
    if (wsConnected) return;
    const syncTimer = window.setInterval(async () => {
      try {
        const boot = await fetchBootstrap();
        applyBootstrap(boot);
        const tfs = chartTimeframesRef.current;
        const [xauRes, btcRes] = await Promise.all([
          fetchCandles('XAUUSD', tfs.XAUUSD, 5),
          fetchCandles('BTCUSD', tfs.BTCUSD, 5),
        ]);
        const nextUpdates: Record<string, Candle | null> = {};
        if (xauRes.candles.length > 0) {
          nextUpdates[`XAUUSD:${tfs.XAUUSD}`] = xauRes.candles[xauRes.candles.length - 1];
        }
        if (btcRes.candles.length > 0) {
          nextUpdates[`BTCUSD:${tfs.BTCUSD}`] = btcRes.candles[btcRes.candles.length - 1];
        }
        setLatestTickCandles((prev) => ({ ...prev, ...nextUpdates }));
      } catch {
        setHttpSyncLive(false);
      }
    }, 3500);
    return () => window.clearInterval(syncTimer);
  }, [wsConnected, applyBootstrap]);

  const handleToggleVoice = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    alertAudio.setVoiceEnabled(next);
    if (next) {
      alertAudio.speakFemale('Voice alerts enabled for Gold and Bitcoin institutional terminal.');
    }
  };

  const handleToggleBrowserAlerts = async () => {
    const next = !browserAlertsEnabled;
    if (next) {
      await alertAudio.requestNotificationPermission();
    }
    setBrowserAlertsEnabled(next);
    alertAudio.setBrowserNotificationsEnabled(next);
  };

  const handleChangeTimeframe = (symbol: AssetSymbol, tf: Timeframe) => {
    setChartTimeframes((prev) => ({ ...prev, [symbol]: tf }));
  };

  const handleSetEngineTimeframe = async (tf: Timeframe) => {
    const res = await setSignalTimeframe(selectedAsset, tf);
    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        analytics: res.analytics,
        assets: {
          ...prev.assets,
          [selectedAsset]: {
            ...prev.assets[selectedAsset],
            signal: res.signal,
            activeTrade: res.activeTrade,
            tradeState: res.tradeState,
          },
        },
      };
    });
  };

  const handleRunBacktest = async (
    symbol: AssetSymbol,
    tf: Timeframe,
    preset?: BacktestPresetOverride
  ) => {
    const report = await runBacktest(symbol, tf, preset);
    setState((prev) => {
      if (!prev) return prev;
      const existingHist = prev.backtestHistory?.[symbol] ?? [];
      const nextHist = [
        report,
        ...existingHist.filter(
          (item) =>
            item.id !== report.id &&
            (item.strategyConfigKey !== report.strategyConfigKey || item.timeframe !== report.timeframe)
        ),
      ].slice(0, 12);
      return {
        ...prev,
        latestBacktests: { ...prev.latestBacktests, [symbol]: report },
        backtestHistory: {
          ...(prev.backtestHistory ?? {}),
          [symbol]: nextHist,
        },
      };
    });
  };

  const applyStrategyConfigResponse = (res: StrategyConfigResponse) => {
    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        assets: {
          ...prev.assets,
          [res.symbol]: {
            ...prev.assets[res.symbol],
            enabledStrategies: res.enabledStrategies,
            signal: res.signal,
          },
        },
        latestBacktests: res.latestBacktest
          ? { ...prev.latestBacktests, [res.symbol]: res.latestBacktest }
          : prev.latestBacktests,
        backtestHistory: {
          ...(prev.backtestHistory ?? {}),
          [res.symbol]: res.backtestHistory,
        },
      };
    });
  };

  const handleSaveStrategyConfig = async (
    symbol: AssetSymbol,
    enabledStrategies: EnabledStrategiesConfig
  ) => {
    const res = await updateStrategyConfig(symbol, enabledStrategies);
    applyStrategyConfigResponse(res);
  };

  const handleResetStrategyConfig = async (symbol: AssetSymbol) => {
    const res = await resetStrategyConfig(symbol);
    applyStrategyConfigResponse(res);
  };

  const handleResetPaper = async () => {
    const boot = await resetPaperAccount();
    applyBootstrap(boot);
  };

  const handleUpdateRiskConfig = async (payload: RiskConfigPayload) => {
    const res = await updateRiskConfig(payload);
    setState((prev) =>
      prev
        ? {
            ...prev,
            analytics: {
              ...prev.analytics,
              riskProtection: res.riskProtection,
            },
            assets: {
              ...prev.assets,
              XAUUSD: {
                ...prev.assets.XAUUSD,
                providerStatus: {
                  ...prev.assets.XAUUSD.providerStatus,
                  pipSpec: res.pipSpecs.XAUUSD,
                },
              },
              BTCUSD: {
                ...prev.assets.BTCUSD,
                providerStatus: {
                  ...prev.assets.BTCUSD.providerStatus,
                  pipSpec: res.pipSpecs.BTCUSD,
                },
              },
            },
          }
        : prev
    );
    // Refresh signal prices/presets immediately from backend
    fetchBootstrap()
      .then(applyBootstrap)
      .catch(() => {});
  };

  if (loadError && !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#060910] p-6 text-center">
        <div className="max-w-md border border-rose-500/40 bg-[#0b111d] p-6">
          <h1 className="text-sm font-semibold text-rose-300 uppercase">Terminal Backend Unavailable</h1>
          <p className="mt-2 text-xs text-slate-400">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#060910] p-6">
        <div className="border border-[#1c283d] bg-[#0b111d] px-6 py-4 text-xs tracking-wider text-slate-300 uppercase">
          Initializing XAUUSD &amp; BTCUSD Institutional Feeds &amp; Quantitative Engine...
        </div>
      </div>
    );
  }

  const activeSnap = state.assets[selectedAsset];
  const visibleCharts: AssetSymbol[] = chartLayout === 'SPLIT' ? ['XAUUSD', 'BTCUSD'] : [selectedAsset];

  return (
    <div className="min-h-screen bg-[#060910] text-slate-100">
      <HeaderBar
        selectedAsset={selectedAsset}
        onSelectAsset={setSelectedAsset}
        chartLayout={chartLayout}
        onChangeChartLayout={setChartLayout}
        streamMode={wsConnected ? 'WS' : httpSyncLive ? 'POLL' : 'OFFLINE'}
        voiceEnabled={voiceEnabled}
        onToggleVoice={handleToggleVoice}
        browserAlertsEnabled={browserAlertsEnabled}
        onToggleBrowserAlerts={handleToggleBrowserAlerts}
        analytics={state.analytics}
        onResetPaper={handleResetPaper}
      />

      <main className="mx-auto max-w-[1920px] space-y-4 px-3 py-4 sm:px-5">
        {/* 1. Market Overview */}
        <MarketOverview
          assets={state.assets}
          selectedAsset={selectedAsset}
          onSelectAsset={setSelectedAsset}
        />

        {/* 2 & 3. Independent Gold Chart & Bitcoin Chart */}
        <div
          className={`grid gap-4 ${
            chartLayout === 'SPLIT' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {visibleCharts.map((sym) => {
            const snap = state.assets[sym];
            const tf = chartTimeframes[sym];
            return (
              <CandlestickChartPanel
                key={sym}
                symbol={sym}
                title={sym === 'XAUUSD' ? 'Gold Spot OHLCV' : 'Bitcoin Spot OHLCV'}
                timeframe={tf}
                onChangeTimeframe={(nextTf) => handleChangeTimeframe(sym, nextTf)}
                quote={snap.quote}
                providerStatus={snap.providerStatus}
                activeTrade={snap.activeTrade}
                closedTrades={state.tradeHistory}
                latestTickCandle={latestTickCandles[`${sym}:${tf}`] || null}
              />
            );
          })}
        </div>

        {/* 5, 6, 7. Signal Panel, Confluence Engine & Active Paper Trade */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <SignalPanel
              signal={activeSnap.signal}
              activeTrade={activeSnap.activeTrade}
              pipSpec={activeSnap.providerStatus.pipSpec}
              riskProtection={state.analytics.riskProtection}
              onSelectEngineTimeframe={handleSetEngineTimeframe}
            />
          </div>
          <div className="lg:col-span-4">
            <ConfluencePanel signal={activeSnap.signal} />
          </div>
          <div className="lg:col-span-4">
            <ActiveTradePanel
              symbol={selectedAsset}
              activeTrade={activeSnap.activeTrade}
              tradeState={activeSnap.tradeState}
              currentPrice={activeSnap.quote?.mid ?? null}
              pipSpec={activeSnap.providerStatus.pipSpec}
              riskProtection={state.analytics.riskProtection}
            />
          </div>
        </div>

        {/* Dynamic Strategy Selection Control */}
        <DynamicStrategyControl
          symbol={selectedAsset}
          savedConfig={activeSnap.enabledStrategies}
          signal={activeSnap.signal}
          onSaveConfig={handleSaveStrategyConfig}
          onResetConfig={handleResetStrategyConfig}
        />

        {/* Dedicated WHY NO TRADE? Consolidated Decision Diagnostics */}
        <WhyNoTradePanel signal={activeSnap.signal} activeTrade={activeSnap.activeTrade} />

        {/* 4. Three Institutional Strategy Matrix & Multi-Timeframe Analysis Table */}
        <StrategyGrid signal={activeSnap.signal} />
        <MultiTimeframeTable signal={activeSnap.signal} />

        {/* 8. Closed Trade History */}
        <TradeHistoryTable trades={state.tradeHistory} />

        {/* 9. Performance Analytics (Live Paper vs Historical Backtest) */}
        <PerformanceAnalytics
          analytics={state.analytics}
          selectedAsset={selectedAsset}
          latestBacktests={state.latestBacktests}
          backtestHistory={state.backtestHistory}
          enabledStrategies={activeSnap.enabledStrategies}
          riskProtection={state.analytics.riskProtection}
          pipSpecs={{
            XAUUSD: state.assets.XAUUSD.providerStatus.pipSpec,
            BTCUSD: state.assets.BTCUSD.providerStatus.pipSpec,
          }}
          onRunBacktest={handleRunBacktest}
          onUpdateRiskConfig={handleUpdateRiskConfig}
        />

        {/* 10 & 11. Data Provider Status & System Logs */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="xl:col-span-5">
            <ProviderStatusPanel
              providers={{
                XAUUSD: state.assets.XAUUSD.providerStatus,
                BTCUSD: state.assets.BTCUSD.providerStatus,
              }}
            />
          </div>
          <div className="xl:col-span-7">
            <SystemLogsPanel logs={state.logs} notifications={state.notifications} />
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
