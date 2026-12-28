import {
  DEFAULT_ENABLED_STRATEGIES,
  PAPER_EXECUTION_TIMEFRAME,
  STRATEGY_DISPLAY_NAMES,
  SUPPORTED_ASSETS,
  SUPPORTED_TIMEFRAMES,
  getAvailableStrategyWeight,
  getEnabledStrategyIds,
  getStrategyComboKey,
  getStrategyComboLabel,
  validateEnabledStrategiesInput,
  type AssetSnapshot,
  type AssetSymbol,
  type BacktestReport,
  type Candle,
  type ConfluenceSignal,
  type EnabledStrategiesConfig,
  type LiveQuote,
  type NotificationItem,
  type PaperTrade,
  type ProviderStatus,
  type ResearchPresetConfig,
  type SystemLogItem,
  type TerminalBootstrapState,
  type Timeframe,
} from '../../shared/types.js';
import { runWalkForwardBacktest } from './backtest/backtester.js';
import { config, getInstrumentPipSpec } from './config/env.js';
import type { TerminalDatabase } from './db/database.js';
import { evaluateConfluence } from './engine/confluenceEngine.js';
import { getMarketSessionLabel } from './engine/sessionHelper.js';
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
  /** Final educational paper trading setup strictly uses 5m timeframe */
  private readonly engineTimeframe: Record<AssetSymbol, Timeframe> = {
    XAUUSD: PAPER_EXECUTION_TIMEFRAME,
    BTCUSD: PAPER_EXECUTION_TIMEFRAME,
  };
  private readonly lastDecisionLogKey: Record<AssetSymbol, string> = {
    XAUUSD: '',
    BTCUSD: '',
  };
  private readonly enabledStrategiesBySymbol: Record<AssetSymbol, EnabledStrategiesConfig>;
  private sink: BroadcastSink = { broadcast: () => {} };
  private evalTimer: NodeJS.Timeout | null = null;
  private serverlessBootPromise: Promise<void> | null = null;

  constructor(public readonly db: TerminalDatabase) {
    this.notifications = new NotificationService(db);
    this.enabledStrategiesBySymbol = {
      XAUUSD: this.db.getStrategyConfig('XAUUSD'),
      BTCUSD: this.db.getStrategyConfig('BTCUSD'),
    };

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
        this.evaluateSymbol(symbol, status.entryAllowed && this.backtestValidated[symbol]);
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
    this.db.insertLog(
      'INFO',
      'SYSTEM',
      'Orchestrator',
      'Starting RUSHI THE TRADER 3-Strategy (7-TF / 5M Paper) Terminal...'
    );
    await this.marketData.start();
    this.runStartupBacktestsAndArm();

    this.evalTimer = setInterval(() => {
      for (const sym of SUPPORTED_ASSETS) {
        this.evaluateSymbol(sym, true);
      }
    }, 15_000);
  }

  async ensureServerlessReady(): Promise<void> {
    if (!this.serverlessBootPromise) {
      this.serverlessBootPromise = (async () => {
        this.db.insertLog(
          'INFO',
          'SYSTEM',
          'Orchestrator',
          'Initializing Vercel Serverless 3-Strategy Terminal...'
        );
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

  private collectClosedCandlesByTf(symbol: AssetSymbol, limit = 600): Record<Timeframe, Candle[]> {
    const out = {} as Record<Timeframe, Candle[]>;
    for (const tf of SUPPORTED_TIMEFRAMES) {
      out[tf] = this.marketData.getClosedCandles(symbol, tf, limit);
    }
    return out;
  }

  private getCurrentResearchPreset(): ResearchPresetConfig {
    const riskState = this.paperEngine.getRiskProtectionState();
    return {
      slPips: riskState.slPips,
      tp1Pips: riskState.tp1Pips,
      tp2Pips: riskState.tp2Pips,
      tp3Pips: riskState.tp3Pips,
    };
  }

  private runStartupBacktestsAndArm(fastMode = false): void {
    const limit = fastMode ? 180 : 450;
    const riskState = this.paperEngine.getRiskProtectionState();
    const preset = this.getCurrentResearchPreset();
    for (const symbol of SUPPORTED_ASSETS) {
      const allByTf = this.collectClosedCandlesByTf(symbol, 600);
      const candles5m = allByTf['5m'].slice(-limit);
      const pipSpec = this.marketData.getProviderStatus(symbol).pipSpec;
      const enabledStrategies = this.enabledStrategiesBySymbol[symbol];
      const report = runWalkForwardBacktest(symbol, PAPER_EXECUTION_TIMEFRAME, candles5m, {
        initialBalance: config.paperInitialBalanceUsd,
        pipSize: pipSpec.pipSize,
        tp1ClosePct: riskState.tp1ClosePct,
        tp2ClosePct: riskState.tp2ClosePct,
        maxRiskPerTradeUsd: riskState.maxRiskPerTradeUsd,
        slPips: preset.slPips,
        tp1Pips: preset.tp1Pips,
        tp2Pips: preset.tp2Pips,
        tp3Pips: preset.tp3Pips,
        enabledStrategies,
        candlesByTf: allByTf,
      });
      this.db.saveBacktest(report);
      this.backtestValidated[symbol] = true;
      this.db.insertLog(
        'INFO',
        symbol,
        'Backtester',
        `Startup 5M [${report.strategyConfigLabel}] (${preset.slPips}/${preset.tp1Pips}/${preset.tp2Pips}/${preset.tp3Pips}p) validation complete (${report.candlesTested} bars, ${report.totalTrades} trades, PF ${report.profitFactor}) — paper engine armed`
      );
      this.evaluateSymbol(symbol, true);
    }
  }

  resetPaperAccount(initialBalanceUsd: number): void {
    this.paperEngine.resetAccount(initialBalanceUsd);
  }

  stop(): void {
    if (this.evalTimer) clearInterval(this.evalTimer);
    this.marketData.stop();
  }

  getEngineTimeframe(symbol: AssetSymbol): Timeframe {
    return this.engineTimeframe[symbol];
  }

  /** Educational Paper Trading engine strictly evaluates on 5M after analyzing all 7 timeframes */
  setEngineTimeframe(symbol: AssetSymbol, _tf: Timeframe): ConfluenceSignal {
    this.engineTimeframe[symbol] = PAPER_EXECUTION_TIMEFRAME;
    this.db.insertLog(
      'INFO',
      symbol,
      'Orchestrator',
      'Paper signal engine locked to 5M closed-candle evaluation (analyzing all 7 timeframes)'
    );
    return this.evaluateSymbol(symbol, true);
  }

  getStrategyConfig(symbol: AssetSymbol): EnabledStrategiesConfig {
    return { ...this.enabledStrategiesBySymbol[symbol] };
  }

  updateStrategyConfig(symbol: AssetSymbol, rawConfig: unknown): {
    enabledStrategies: EnabledStrategiesConfig;
    signal: ConfluenceSignal;
    latestBacktest: BacktestReport | null;
    backtestHistory: BacktestReport[];
  } {
    const check = validateEnabledStrategiesInput(rawConfig);
    if (!check.ok) {
      throw new Error(check.error);
    }
    const saved = this.db.saveStrategyConfig(symbol, check.config);
    this.enabledStrategiesBySymbol[symbol] = saved;
    this.lastDecisionLogKey[symbol] = '';

    const label = getStrategyComboLabel(saved);
    this.db.insertLog('INFO', symbol, 'DynamicStrategy', `Strategy selection saved: ${label}`);
    const signal = this.evaluateSymbol(symbol, false);

    // Ensure a dedicated backtest exists for this strategy combination (never mixing combos)
    const comboKey = getStrategyComboKey(saved);
    let latestBacktest = this.db.getLatestBacktest(symbol, comboKey);
    if (!latestBacktest) {
      const closed5m = this.marketData.getClosedCandles(symbol, PAPER_EXECUTION_TIMEFRAME, 600);
      if (closed5m.length >= 55) {
        latestBacktest = this.runManualBacktest(symbol, PAPER_EXECUTION_TIMEFRAME, undefined, saved);
      }
    } else {
      this.sink.broadcast('backtest:completed', latestBacktest);
    }

    this.sink.broadcast('strategyConfig:updated', {
      symbol,
      enabledStrategies: saved,
      signal,
    });

    return {
      enabledStrategies: saved,
      signal,
      latestBacktest,
      backtestHistory: this.db.getBacktestHistory(symbol, 12),
    };
  }

  resetStrategyConfig(symbol: AssetSymbol) {
    return this.updateStrategyConfig(symbol, { ...DEFAULT_ENABLED_STRATEGIES });
  }

  private buildInitialWaitingSignal(symbol: AssetSymbol): ConfluenceSignal {
    const pipSpec = getInstrumentPipSpec(symbol);
    const preset = this.getCurrentResearchPreset();
    const enabledStrategies = this.enabledStrategiesBySymbol?.[symbol] ?? { ...DEFAULT_ENABLED_STRATEGIES };
    const enabledIds = getEnabledStrategyIds(enabledStrategies);
    const availableScore = getAvailableStrategyWeight(enabledStrategies);
    const enabledNames = enabledIds.map((id) => STRATEGY_DISPLAY_NAMES[id]);
    const now = Date.now();
    return {
      symbol,
      action: 'WAITING',
      signalStatus: 'WAITING',
      statusLabel: 'WAITING',
      reasonForSignal: 'Awaiting closed candles across all 7 timeframes before generating a 5M paper analysis.',
      whyNoTrade: {
        blocked: true,
        decision: 'WAITING',
        headline: 'NO TRADE — WAITING for closed candles across all 7 timeframes',
        reasons: ['Insufficient closed candle history loaded on initialization'],
        missingConfirmations: enabledNames,
        conflicts: [],
        historicalVsCurrentNote:
          'Historical swings, unmitigated Order Blocks/FVGs, and past divergence pivots provide background context only — they NEVER trigger a BUY or SELL without current closed-candle confirmation.',
      },
      strategyConfirmationSummary: `0/${enabledIds.length} Enabled Confirmed (WAITING)`,
      alternativeConfirmationEvidence: null,
      enabledStrategies,
      activeStrategyCount: enabledIds.length,
      availableScore,
      earnedScore: 0,
      confirmationPct: 0,
      enabledStrategyNames: enabledNames,
      confluenceScore: 0,
      scoreDisclaimer:
        'Educational score (0-100) measures 3-strategy closed-candle alignment intensity only — it does NOT represent win probability or guarantee profit.',
      direction: 'NEUTRAL',
      timeframe: PAPER_EXECUTION_TIMEFRAME,
      htfBias: 'NEUTRAL',
      mtfSetup: 'NEUTRAL',
      ltfTrigger: 'NEUTRAL',
      supplementary1m: 'NEUTRAL',
      hasTimeframeConflict: false,
      conflictDetails: null,
      marketStructure: 'CONSOLIDATION',
      activeSession: getMarketSessionLabel(now),
      signalTime: now,
      entryPrice: null,
      entryZoneLow: null,
      entryZoneHigh: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pipSize: pipSpec.pipSize,
      slPips: preset.slPips,
      tp1Pips: preset.tp1Pips,
      tp2Pips: preset.tp2Pips,
      tp3Pips: preset.tp3Pips,
      rrTp1: Number((preset.tp1Pips / Math.max(1, preset.slPips)).toFixed(2)),
      rrTp2: Number((preset.tp2Pips / Math.max(1, preset.slPips)).toFixed(2)),
      rrTp3: Number((preset.tp3Pips / Math.max(1, preset.slPips)).toFixed(2)),
      riskRewardRatio: null,
      positionUnits: null,
      riskAmountUsd: null,
      strategies: [],
      gates: [],
      priceSource: 'Initializing...',
    };
  }

  private handleTick(quote: LiveQuote, updatedCandles: Candle[], status: ProviderStatus): void {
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

    if (closedCandles.some((c) => c.timeframe === '5m' || c.timeframe === '1m')) {
      this.evaluateSymbol(symbol, true);
    }
  }

  evaluateSymbol(symbol: AssetSymbol, allowNewEntry: boolean): ConfluenceSignal {
    const providerStatus = this.marketData.getProviderStatus(symbol);
    const quote = this.marketData.getLatestQuote(symbol);
    const primaryTf = PAPER_EXECUTION_TIMEFRAME;

    const closedByTf = {} as Record<Timeframe, Candle[]>;
    for (const tf of SUPPORTED_TIMEFRAMES) {
      closedByTf[tf] = this.marketData.getClosedCandles(symbol, tf, 350);
    }

    if (closedByTf[primaryTf].length < 25 && !hasEnoughBarsForAnalysis(closedByTf)) {
      const waiting = this.buildInitialWaitingSignal(symbol);
      waiting.timeframe = primaryTf;
      waiting.priceSource = providerStatus.primarySource;
      waiting.statusLabel = providerStatus.entryAllowed
        ? 'WAITING'
        : providerStatus.health === 'DELAYED'
          ? 'DATA DELAYED'
          : 'DATA DISCONNECTED';
      waiting.reasonForSignal = providerStatus.entryAllowed
        ? 'Insufficient closed candle history on 5M timeframe to run 3-strategy evaluation.'
        : providerStatus.entryBlockedReason || 'Market data unavailable.';
      this.latestSignals[symbol] = waiting;
      return waiting;
    }

    const account = this.db.getAccountState();
    const riskProtection = this.paperEngine.getRiskProtectionState();
    const enabledStrategies = this.enabledStrategiesBySymbol[symbol];
    const signal = evaluateConfluence({
      symbol,
      closedCandlesByTf: closedByTf,
      primaryTimeframe: primaryTf,
      providerStatus,
      accountBalanceUsd: account.balanceUsd,
      spread: quote?.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0),
      riskProtection,
      researchPreset: this.getCurrentResearchPreset(),
      enabledStrategies,
      lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
      referenceNowMs: Date.now(),
    });

    // Log every distinct analysis decision (per closed 5m bar or status change)
    const decisionKey = `${signal.signalTime}|${signal.signalStatus}|${signal.direction}|${signal.confluenceScore}`;
    if (this.lastDecisionLogKey[symbol] !== decisionKey) {
      this.lastDecisionLogKey[symbol] = decisionKey;
      this.db.insertLog(
        signal.signalStatus === 'BUY' || signal.signalStatus === 'SELL' ? 'SIGNAL' : 'INFO',
        symbol,
        'ThreeStrategyEngine',
        `5M Decision [${signal.signalStatus}] (Score ${signal.confluenceScore}/100, HTF=${signal.htfBias}, MTF=${signal.mtfSetup}, 1M=${signal.supplementary1m}) — ${signal.reasonForSignal}`
      );
    }

    this.latestSignals[symbol] = signal;
    this.sink.broadcast('signal:updated', {
      symbol,
      signal,
      tradeState: this.paperEngine.getTradeState(symbol),
    });

    // Strict single-active-trade entry ONLY from confirmed 5M setup (never on WAITING or CONFLICT)
    const active = this.paperEngine.getActiveTrade(symbol);
    let chosenSignal = signal;
    if (!active) {
      if (allowNewEntry && this.backtestValidated[symbol] && providerStatus.entryAllowed && quote) {
        if (chosenSignal.action !== 'WAITING') {
          const execPrice =
            chosenSignal.action === 'BUY' ? quote.ask || quote.mid : quote.bid || quote.mid;
          const opened = this.paperEngine.tryOpenTradeFromSignal(symbol, chosenSignal, execPrice);
          if (!opened) {
            chosenSignal = {
              ...chosenSignal,
              action: 'WAITING',
              signalStatus: 'WAITING',
              statusLabel: 'WAITING',
              reasonForSignal:
                'Hypothetical 5M setup skipped by paper risk guardrail, duplicate-bar guard, or execution-price drift check.',
              entryPrice: null,
              stopLoss: null,
              tp1: null,
              tp2: null,
              tp3: null,
              riskRewardRatio: null,
              positionUnits: null,
              riskAmountUsd: null,
            };
            this.latestSignals[symbol] = chosenSignal;
            this.sink.broadcast('signal:updated', {
              symbol,
              signal: chosenSignal,
              tradeState: this.paperEngine.getTradeState(symbol),
            });
          }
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

  analyzeForView(symbol: AssetSymbol, _timeframe: Timeframe): ConfluenceSignal {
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
      primaryTimeframe: PAPER_EXECUTION_TIMEFRAME,
      providerStatus,
      accountBalanceUsd: account.balanceUsd,
      spread: quote?.spread ?? (symbol === 'XAUUSD' ? 0.35 : 4.0),
      riskProtection,
      researchPreset: this.getCurrentResearchPreset(),
      enabledStrategies: this.enabledStrategiesBySymbol[symbol],
      lastEmittedSignalBarTime: this.paperEngine.getLastSignalBarTime(symbol),
      referenceNowMs: Date.now(),
    });
  }

  runManualBacktest(
    symbol: AssetSymbol,
    timeframe: Timeframe,
    presetOverride?: Partial<ResearchPresetConfig>,
    strategyOverride?: EnabledStrategiesConfig
  ): BacktestReport {
    const allByTf = this.collectClosedCandlesByTf(symbol, 600);
    const candles = allByTf[timeframe];
    const riskState = this.paperEngine.getRiskProtectionState();
    const pipSpec = this.marketData.getProviderStatus(symbol).pipSpec;
    const slPips = presetOverride?.slPips ?? riskState.slPips;
    const tp1Pips = presetOverride?.tp1Pips ?? riskState.tp1Pips;
    const tp2Pips = presetOverride?.tp2Pips ?? riskState.tp2Pips;
    const tp3Pips = presetOverride?.tp3Pips ?? riskState.tp3Pips;
    const enabledStrategies = strategyOverride ?? this.enabledStrategiesBySymbol[symbol];
    const report = runWalkForwardBacktest(symbol, timeframe, candles, {
      initialBalance: config.paperInitialBalanceUsd,
      pipSize: pipSpec.pipSize,
      tp1ClosePct: riskState.tp1ClosePct,
      tp2ClosePct: riskState.tp2ClosePct,
      maxRiskPerTradeUsd: riskState.maxRiskPerTradeUsd,
      slPips,
      tp1Pips,
      tp2Pips,
      tp3Pips,
      enabledStrategies,
      candlesByTf: allByTf,
    });
    this.db.saveBacktest(report);
    this.db.insertLog(
      'INFO',
      symbol,
      'Backtester',
      `Manual ${timeframe} [${report.strategyConfigLabel}] (${slPips}/${tp1Pips}/${tp2Pips}/${tp3Pips}p) backtest completed: ${report.totalTrades} trades, WR ${report.winRatePct}%, TP1 ${report.tp1HitRatePct}%, SL ${report.slHitRatePct}%, PF ${report.profitFactor}`
    );
    this.sink.broadcast('backtest:completed', report);
    return report;
  }

  getAssetSnapshot(symbol: AssetSymbol): AssetSnapshot {
    return {
      symbol,
      quote: this.marketData.getLatestQuote(symbol),
      providerStatus: this.marketData.getProviderStatus(symbol),
      enabledStrategies: this.getStrategyConfig(symbol),
      signal: this.latestSignals[symbol],
      activeTrade: this.paperEngine.getActiveTrade(symbol),
      tradeState: this.paperEngine.getTradeState(symbol),
    };
  }

  getBootstrapState(): TerminalBootstrapState {
    const latestBacktests: Partial<Record<AssetSymbol, BacktestReport>> = {};
    const backtestHistory: Partial<Record<AssetSymbol, BacktestReport[]>> = {};
    for (const sym of SUPPORTED_ASSETS) {
      const comboKey = getStrategyComboKey(this.enabledStrategiesBySymbol[sym]);
      const bt = this.db.getLatestBacktest(sym, comboKey);
      if (bt) latestBacktests[sym] = bt;
      backtestHistory[sym] = this.db.getBacktestHistory(sym, 12);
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
      backtestHistory,
    };
  }

  getLogs(): SystemLogItem[] {
    return this.db.getLogs(120);
  }

  getHistory(): PaperTrade[] {
    return this.db.getTradeHistory(100);
  }
}
