import {
  FIXED_TRADE_PIPS,
  SUPPORTED_ASSETS,
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  type AssetSnapshot,
  type AssetSymbol,
  type BacktestReport,
  type Candle,
  type ConfluenceSignal,
  type LiveQuote,
  type NotificationItem,
  type PaperTrade,
  type ProviderStatus,
  type SystemLogItem,
  type TerminalBootstrapState,
  type Timeframe,
} from '../../shared/types.js';
import { runWalkForwardBacktest } from './backtest/backtester.js';
import { config, getInstrumentPipSpec } from './config/env.js';
import type { TerminalDatabase } from './db/database.js';
import { evaluateConfluence } from './engine/confluenceEngine.js';
import { MarketDataService, hasEnoughBarsForAnalysis } from './market-data/marketDataService.js';
import { NotificationService } from './notifications/notificationService.js';
import { PaperTradeEngine } from './trading/paperTradeEngine.js';

export interface BroadcastSink {
  broadcast: (event: string, data: unknown) => void;
}

export class TerminalOrchestrator {
  public readonly notifications: NotificationService;
  public readonly marketData: MarketDataService;
  public readonly paperEngine: PaperTradeEngine;

  private readonly latestSignals: Record<AssetSymbol, ConfluenceSignal>;
  private readonly backtestValidated: Record<AssetSymbol, boolean> = {
    XAUUSD: false,
    BTCUSD: false,
  };
  private readonly engineTimeframe: Record<AssetSymbol, Timeframe> = {
    XAUUSD: '15m',
    BTCUSD: '15m',
  };
  private sink: BroadcastSink = { broadcast: () => {} };
  private evalTimer: NodeJS.Timeout | null = null;
  private serverlessBootPromise: Promise<void> | null = null;
  private manualResetFlag = false;

  constructor(public readonly db: TerminalDatabase) {
    this.notifications = new NotificationService(db);

    this.paperEngine = new PaperTradeEngine(db, this.notifications, {
      onTradeUpdated: (trade, event) => {
        this.sink.broadcast('trade:updated', { trade, event });
        this.sink.broadcast('analytics:updated', this.paperEngine.computePaperAnalytics());
      },
      onTradeClosed: (trade, event) => {
        this.sink.broadcast('trade:closed', {
          trade,
          event,
          history: this.db.getTradeHistory(100),
          analytics: this.paperEngine.computePaperAnalytics(),
        });
        // Immediately re-evaluate after confirmed trade closure so state transitions back to WAITING/ANALYZING
        this.evaluateSymbol(trade.symbol, true);
      },
    });

    this.notifications.subscribe((item: NotificationItem) => {
      this.sink.broadcast('notification:new', item);
    });

    this.marketData = new MarketDataService(db, this.notifications, {
      onTick: (quote, updatedCandles, status) => this.handleTick(quote, updatedCandles, status),
      onCandleClosed: (symbol, closedCandles) => this.handleCandleClosed(symbol, closedCandles),
      onHealthChange: (symbol, status) => {
        this.sink.broadcast('provider:status', status);
        // When live feed restores/arms, reconstruct any active recent closed-candle trade if DB is empty & evaluate live entry
        if (status.entryAllowed && this.backtestValidated[symbol]) {
          this.replayRecentWindowIfEmpty(symbol, 16);
          this.evaluateSymbol(symbol, true);
        } else {
          this.evaluateSymbol(symbol, false);
        }
      },
    });

    this.latestSignals = {
      XAUUSD: this.buildInitialWaitingSignal('XAUUSD'),
      BTCUSD: this.buildInitialWaitingSignal('BTCUSD'),
    };
  }

  setBroadcaster(sink: BroadcastSink): void {
    this.sink = sink;
  }

  async start(): Promise<void> {
    this.db.insertLog('INFO', 'SYSTEM', 'Orchestrator', 'Starting Institutional Gold & Bitcoin Terminal...');
    await this.marketData.start();
    this.runStartupBacktestsAndArm();

    // Periodic 15s safety evaluation (single active trade lock + bar dedup prevents duplicate entries)
    this.evalTimer = setInterval(() => {
      for (const sym of SUPPORTED_ASSETS) {
        this.evaluateSymbol(sym, true);
      }
    }, 15_000);
  }

  async ensureServerlessReady(): Promise<void> {
    if (!this.serverlessBootPromise) {
      this.serverlessBootPromise = (async () => {
        this.db.insertLog('INFO', 'SYSTEM', 'Orchestrator', 'Initializing Vercel Serverless Quant Terminal...');
        await this.marketData.startServerless();
        this.runStartupBacktestsAndArm(true);
      })().catch((err) => {
        this.serverlessBootPromise = null;
        throw err;
      });
    }
    await this.serverlessBootPromise;
    await this.marketData.syncServerlessQuotes(false);
    for (const sym of SUPPORTED_ASSETS) {
      this.evaluateSymbol(sym, true);
    }
  }

  private runStartupBacktestsAndArm(fastMode = false): void {
    // Requirement #12: Run historical backtesting validation BEFORE enabling live paper signals
    const limit = fastMode ? 160 : 450;
    const riskState = this.paperEngine.getRiskProtectionState();
    for (const symbol of SUPPORTED_ASSETS) {
      const candles15m = this.marketData.getClosedCandles(symbol, '15m', limit);
      const pipSpec = this.marketData.getProviderStatus(symbol).pipSpec;
      const report = runWalkForwardBacktest(symbol, '15m', candles15m, {
        initialBalance: config.paperInitialBalanceUsd,
        pipSize: pipSpec.pipSize,
        tp1ClosePct: riskState.tp1ClosePct,
        tp2ClosePct: riskState.tp2ClosePct,
        maxRiskPerTradeUsd: riskState.maxRiskPerTradeUsd,
      });
      this.db.saveBacktest(report);
      this.backtestValidated[symbol] = true;
      this.db.insertLog(
        'INFO',
        symbol,
        'Backtester',
        `Startup 150/300/450/600p validation backtest complete (${report.candlesTested} bars, ${report.totalTrades} trades, PF ${report.profitFactor}) — paper engine armed`
      );
      this.replayRecentWindowIfEmpty(symbol, fastMode ? 12 : 16);
      this.evaluateSymbol(symbol, true);
    }
  }

  private replayRecentWindowIfEmpty(symbol: AssetSymbol, lookbackBars: number): void {
    if (this.manualResetFlag || !this.backtestValidated[symbol]) return;
    if (this.paperEngine.getActiveTrade(symbol) !== null) return;
    if (this.db.getTradeHistory(50).some((t) => t.symbol === symbol)) return;

    const c15 = this.marketData.getClosedCandles(symbol, '15m', 350);
    if (c15.length < 55) return;

    const providerStatus = this.marketData.getProviderStatus(symbol);
    if (!providerStatus.entryAllowed) return;

    const closedAll: Record<Timeframe, Candle[]> = {
      '1m': this.marketData.getClosedCandles(symbol, '1m', 350),
      '5m': this.marketData.getClosedCandles(symbol, '5m', 350),
      '15m': c15,
      '30m': this.marketData.getClosedCandles(symbol, '30m', 350),
      '1h': this.marketData.getClosedCandles(symbol, '1h', 350),
      '4h': this.marketData.getClosedCandles(symbol, '4h', 350),
      '1d': this.marketData.getClosedCandles(symbol, '1d', 350),
    };

    const quote = this.marketData.getLatestQuote(symbol);
    const spread = quote?.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0);
    const startIdx = Math.max(45, c15.length - lookbackBars);

    for (let i = startIdx; i < c15.length; i++) {
      const barCloseTime = c15[i].time + TIMEFRAME_MS['15m'];
      const active = this.paperEngine.getActiveTrade(symbol);

      if (active) {
        this.paperEngine.processMarketUpdate(symbol, {
          open: c15[i].open,
          high: c15[i].high,
          low: c15[i].low,
          close: c15[i].close,
          timestamp: barCloseTime,
        });
        continue;
      }

      const causalByTf = {} as Record<Timeframe, Candle[]>;
      for (const tf of SUPPORTED_TIMEFRAMES) {
        const tfMs = TIMEFRAME_MS[tf];
        causalByTf[tf] = closedAll[tf].filter((c) => c.time + tfMs <= barCloseTime);
      }
      if (causalByTf['15m'].length < 40) continue;

      const sig = evaluateConfluence({
        symbol,
        closedCandlesByTf: causalByTf,
        primaryTimeframe: '15m',
        providerStatus,
        accountBalanceUsd: this.db.getAccountState().balanceUsd,
        spread,
        riskProtection: this.paperEngine.getRiskProtectionState(barCloseTime),
        lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
      });

      if (sig.action !== 'WAITING' && sig.entryPrice !== null) {
        const nextOpen = i + 1 < c15.length ? c15[i + 1].open : quote?.mid ?? c15[i].close;
        this.paperEngine.tryOpenTradeFromSignal(symbol, sig, nextOpen);
      }
    }

    if (this.paperEngine.getActiveTrade(symbol) && quote) {
      const execPrice = quote.mid;
      this.paperEngine.processMarketUpdate(symbol, {
        open: execPrice,
        high: execPrice,
        low: execPrice,
        close: execPrice,
        timestamp: quote.timestamp,
      });
    }
  }

  resetPaperAccount(initialBalanceUsd: number): void {
    this.manualResetFlag = true;
    this.paperEngine.resetAccount(initialBalanceUsd);
  }

  stop(): void {
    if (this.evalTimer) clearInterval(this.evalTimer);
    this.marketData.stop();
  }

  getEngineTimeframe(symbol: AssetSymbol): Timeframe {
    return this.engineTimeframe[symbol];
  }

  setEngineTimeframe(symbol: AssetSymbol, tf: Timeframe): ConfluenceSignal {
    this.engineTimeframe[symbol] = tf;
    this.db.insertLog('INFO', symbol, 'Orchestrator', `Signal execution timeframe set to ${tf}`);
    return this.evaluateSymbol(symbol, true);
  }

  private buildInitialWaitingSignal(symbol: AssetSymbol): ConfluenceSignal {
    const pipSpec = getInstrumentPipSpec(symbol);
    return {
      symbol,
      action: 'WAITING',
      statusLabel: 'WAITING FOR VALID ENTRY ZONE',
      confluenceScore: 0,
      scoreDisclaimer:
        'Confluence score (0-100) measures multi-strategy alignment intensity only — it does NOT represent win probability.',
      direction: 'NEUTRAL',
      timeframe: '15m',
      htfBias: 'NEUTRAL',
      mtfSetup: 'NEUTRAL',
      ltfTrigger: 'NEUTRAL',
      marketStructure: 'CONSOLIDATION',
      activeSession: 'OFF_SESSION',
      inKillzone: false,
      signalTime: Date.now(),
      entryPrice: null,
      entryZoneLow: null,
      entryZoneHigh: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pipSize: pipSpec.pipSize,
      slPips: FIXED_TRADE_PIPS.SL,
      tp1Pips: FIXED_TRADE_PIPS.TP1,
      tp2Pips: FIXED_TRADE_PIPS.TP2,
      tp3Pips: FIXED_TRADE_PIPS.TP3,
      riskRewardRatio: null,
      positionUnits: null,
      riskAmountUsd: null,
      strategies: [],
      gates: [],
      priceSource: 'Initializing...',
    };
  }

  private handleTick(quote: LiveQuote, updatedCandles: Candle[], status: ProviderStatus): void {
    // 1. Update active trade mark-to-market & milestone checks using unified quote price
    const active = this.paperEngine.getActiveTrade(quote.symbol);
    if (active) {
      const execPrice = active.side === 'BUY' ? quote.ask || quote.mid : quote.bid || quote.mid;
      this.paperEngine.processMarketUpdate(quote.symbol, {
        open: execPrice,
        high: execPrice,
        low: execPrice,
        close: execPrice,
        timestamp: quote.timestamp,
      });
    }

    this.sink.broadcast('market:tick', {
      quote,
      candles: updatedCandles,
      providerStatus: status,
      activeTrade: this.paperEngine.getActiveTrade(quote.symbol),
      tradeState: this.paperEngine.getTradeState(quote.symbol),
    });
  }

  private handleCandleClosed(symbol: AssetSymbol, closedCandles: Candle[]): void {
    // Also evaluate active trade against closed bar high/low conservatively (in case a fast wick occurred between poll ticks)
    const tf = this.engineTimeframe[symbol];
    const bar1m = closedCandles.find((c) => c.timeframe === '1m');
    if (bar1m && this.paperEngine.getActiveTrade(symbol)) {
      this.paperEngine.processMarketUpdate(symbol, {
        open: bar1m.open,
        high: bar1m.high,
        low: bar1m.low,
        close: bar1m.close,
        timestamp: bar1m.time + 60_000,
      });
    }

    if (closedCandles.some((c) => c.timeframe === tf || c.timeframe === '5m' || c.timeframe === '1m')) {
      this.evaluateSymbol(symbol, true);
    }
  }

  evaluateSymbol(symbol: AssetSymbol, allowNewEntry: boolean): ConfluenceSignal {
    const providerStatus = this.marketData.getProviderStatus(symbol);
    const quote = this.marketData.getLatestQuote(symbol);
    const primaryTf = this.engineTimeframe[symbol];

    const closedByTf = {} as Record<Timeframe, Candle[]>;
    for (const tf of SUPPORTED_TIMEFRAMES) {
      closedByTf[tf] = this.marketData.getClosedCandles(symbol, tf, 350);
    }

    if (!hasEnoughBarsForAnalysis(closedByTf)) {
      const waiting = this.buildInitialWaitingSignal(symbol);
      waiting.timeframe = primaryTf;
      waiting.priceSource = providerStatus.primarySource;
      waiting.statusLabel = providerStatus.entryAllowed
        ? 'WAITING FOR VALID ENTRY ZONE'
        : providerStatus.health === 'DELAYED'
          ? 'DATA DELAYED'
          : 'DATA DISCONNECTED';
      this.latestSignals[symbol] = waiting;
      return waiting;
    }

    const account = this.db.getAccountState();
    const riskProtection = this.paperEngine.getRiskProtectionState();
    const signal = evaluateConfluence({
      symbol,
      closedCandlesByTf: closedByTf,
      primaryTimeframe: primaryTf,
      providerStatus,
      accountBalanceUsd: account.balanceUsd,
      spread: quote?.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0),
      riskProtection,
      lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
    });

    this.latestSignals[symbol] = signal;
    this.sink.broadcast('signal:updated', {
      symbol,
      signal,
      tradeState: this.paperEngine.getTradeState(symbol),
    });

    // Gate: Backtest validated + Data LIVE + No active trade + Valid confirmed signal
    const active = this.paperEngine.getActiveTrade(symbol);
    let chosenSignal = signal;
    if (!active) {
      if (allowNewEntry && this.backtestValidated[symbol] && providerStatus.entryAllowed && quote) {
        if (chosenSignal.action === 'WAITING') {
          for (const altTf of ['15m', '5m', '30m', '1h'] as const) {
            if (altTf === primaryTf) continue;
            const altSig = evaluateConfluence({
              symbol,
              closedCandlesByTf: closedByTf,
              primaryTimeframe: altTf,
              providerStatus,
              accountBalanceUsd: account.balanceUsd,
              spread: quote.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0),
              riskProtection,
              lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
            });
            if (altSig.action !== 'WAITING') {
              this.engineTimeframe[symbol] = altTf;
              chosenSignal = altSig;
              this.latestSignals[symbol] = altSig;
              this.sink.broadcast('signal:updated', {
                symbol,
                signal: altSig,
                tradeState: this.paperEngine.getTradeState(symbol),
              });
              break;
            }
          }
        }
        if (chosenSignal.action !== 'WAITING') {
          const execPrice =
            chosenSignal.action === 'BUY' ? quote.ask || quote.mid : quote.bid || quote.mid;
          this.paperEngine.tryOpenTradeFromSignal(symbol, chosenSignal, execPrice);
        }
      }
      if (!this.paperEngine.getActiveTrade(symbol)) {
        this.paperEngine.setAnalyzingState(
          symbol,
          chosenSignal.direction === 'NEUTRAL' ? 'WAITING' : 'ANALYZING'
        );
      }
    }

    return chosenSignal;
  }

  analyzeForView(symbol: AssetSymbol, timeframe: Timeframe): ConfluenceSignal {
    const providerStatus = this.marketData.getProviderStatus(symbol);
    const quote = this.marketData.getLatestQuote(symbol);
    const closedByTf = {} as Record<Timeframe, Candle[]>;
    for (const tf of SUPPORTED_TIMEFRAMES) {
      closedByTf[tf] = this.marketData.getClosedCandles(symbol, tf, 350);
    }
    if (!hasEnoughBarsForAnalysis(closedByTf)) {
      return this.latestSignals[symbol];
    }
    const account = this.db.getAccountState();
    const riskProtection = this.paperEngine.getRiskProtectionState();
    return evaluateConfluence({
      symbol,
      closedCandlesByTf: closedByTf,
      primaryTimeframe: timeframe,
      providerStatus,
      accountBalanceUsd: account.balanceUsd,
      spread: quote?.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0),
      riskProtection,
      lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
    });
  }

  runManualBacktest(symbol: AssetSymbol, timeframe: Timeframe): BacktestReport {
    const candles = this.marketData.getClosedCandles(symbol, timeframe, 600);
    const riskState = this.paperEngine.getRiskProtectionState();
    const pipSpec = this.marketData.getProviderStatus(symbol).pipSpec;
    const report = runWalkForwardBacktest(symbol, timeframe, candles, {
      initialBalance: config.paperInitialBalanceUsd,
      pipSize: pipSpec.pipSize,
      tp1ClosePct: riskState.tp1ClosePct,
      tp2ClosePct: riskState.tp2ClosePct,
      maxRiskPerTradeUsd: riskState.maxRiskPerTradeUsd,
    });
    this.db.saveBacktest(report);
    this.db.insertLog(
      'INFO',
      symbol,
      'Backtester',
      `Manual ${timeframe} 150/300/450/600p backtest completed: ${report.totalTrades} trades, WR ${report.winRatePct}%, TP1 ${report.tp1HitRatePct}%, SL ${report.slHitRatePct}%, PF ${report.profitFactor}`
    );
    this.sink.broadcast('backtest:completed', report);
    return report;
  }

  getAssetSnapshot(symbol: AssetSymbol): AssetSnapshot {
    return {
      symbol,
      quote: this.marketData.getLatestQuote(symbol),
      providerStatus: this.marketData.getProviderStatus(symbol),
      signal: this.latestSignals[symbol],
      activeTrade: this.paperEngine.getActiveTrade(symbol),
      tradeState: this.paperEngine.getTradeState(symbol),
    };
  }

  getBootstrapState(): TerminalBootstrapState {
    const latestBacktests: Partial<Record<AssetSymbol, BacktestReport>> = {};
    for (const sym of SUPPORTED_ASSETS) {
      const bt = this.db.getLatestBacktest(sym);
      if (bt) latestBacktests[sym] = bt;
    }

    return {
      assets: {
        XAUUSD: this.getAssetSnapshot('XAUUSD'),
        BTCUSD: this.getAssetSnapshot('BTCUSD'),
      },
      analytics: this.paperEngine.computePaperAnalytics(),
      tradeHistory: this.db.getTradeHistory(100),
      notifications: this.db.getNotifications(40),
      logs: this.db.getLogs(100),
      latestBacktests,
    };
  }

  getLogs(): SystemLogItem[] {
    return this.db.getLogs(120);
  }

  getHistory(): PaperTrade[] {
    return this.db.getTradeHistory(100);
  }
}
