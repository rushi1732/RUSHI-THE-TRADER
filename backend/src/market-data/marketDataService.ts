import {
  SUPPORTED_ASSETS,
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  type AssetSymbol,
  type Candle,
  type DataHealthState,
  type LiveQuote,
  type ProviderStatus,
  type Timeframe,
} from '../../../shared/types.js';
import { config, getInstrumentPipSpec } from '../config/env.js';
import type { TerminalDatabase } from '../db/database.js';
import type { NotificationService } from '../notifications/notificationService.js';
import { CandleEngine } from './candleEngine.js';
import { BtcProvider } from './providers/btcProvider.js';
import { XauProvider } from './providers/xauProvider.js';

export interface MarketDataEvents {
  onTick: (quote: LiveQuote, updatedCandles: Candle[], status: ProviderStatus) => void;
  onCandleClosed: (symbol: AssetSymbol, closedCandles: Candle[]) => void;
  onHealthChange: (symbol: AssetSymbol, status: ProviderStatus) => void;
}

interface AssetRuntime {
  engine: CandleEngine;
  latestQuote: LiveQuote | null;
  lastTickReceivedAt: number | null;
  lastQuoteTimestamp: number | null;
  latencyMs: number | null;
  tickCount: number;
  reconnectAttempts: number;
  rateLimitBackoffs: number;
  health: DataHealthState;
  errorMessage: string | null;
  disconnectEpisode: number;
  lastDisconnectNotifiedEpisode: number;
}

export class MarketDataService {
  private readonly runtimes: Record<AssetSymbol, AssetRuntime>;
  private readonly xauProvider: XauProvider;
  private readonly btcProvider: BtcProvider;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private backfillTimer: NodeJS.Timeout | null = null;
  private lastServerlessPollAt = 0;
  private readonly customPipSizes: Partial<Record<AssetSymbol, number>> = {};

  constructor(
    private readonly db: TerminalDatabase,
    private readonly notifications: NotificationService,
    private readonly events: MarketDataEvents
  ) {
    this.runtimes = {
      XAUUSD: this.createRuntime('XAUUSD'),
      BTCUSD: this.createRuntime('BTCUSD'),
    };

    this.xauProvider = new XauProvider({
      onQuote: (q) => this.handleQuote(q),
      onStatusLog: (lvl, msg) => this.db.insertLog(lvl, 'XAUUSD', 'XauProvider', msg),
      onReconnect: () => {
        this.runtimes.XAUUSD.reconnectAttempts += 1;
      },
      onRateLimit: () => {
        this.runtimes.XAUUSD.rateLimitBackoffs += 1;
        this.db.insertLog('WARN', 'XAUUSD', 'XauProvider', 'Upstream rate limit hit; backing off cleanly');
      },
    });

    this.btcProvider = new BtcProvider({
      onQuote: (q) => this.handleQuote(q),
      onStatusLog: (lvl, msg) => this.db.insertLog(lvl, 'BTCUSD', 'BtcProvider', msg),
      onReconnect: () => {
        this.runtimes.BTCUSD.reconnectAttempts += 1;
      },
      onRateLimit: () => {
        this.runtimes.BTCUSD.rateLimitBackoffs += 1;
        this.db.insertLog('WARN', 'BTCUSD', 'BtcProvider', 'Upstream rate limit hit; backing off cleanly');
      },
    });
  }

  private createRuntime(symbol: AssetSymbol): AssetRuntime {
    return {
      engine: new CandleEngine(symbol),
      latestQuote: null,
      lastTickReceivedAt: null,
      lastQuoteTimestamp: null,
      latencyMs: null,
      tickCount: 0,
      reconnectAttempts: 0,
      rateLimitBackoffs: 0,
      health: 'DISCONNECTED',
      errorMessage: 'Initializing market feed...',
      disconnectEpisode: 1,
      lastDisconnectNotifiedEpisode: 0,
    };
  }

  async start(): Promise<void> {
    await this.hydrateCacheAndHistory();

    // 3. Start live WebSocket / low-latency tick streams
    this.xauProvider.start();
    this.btcProvider.start();

    // 4. Freshness watchdog + candle boundary sweeper every 2s
    this.watchdogTimer = setInterval(() => this.runWatchdog(), 2000);
    // 5. Periodic candle reconciliation every 5 minutes
    this.backfillTimer = setInterval(() => {
      void this.refreshHistorical('XAUUSD');
      void this.refreshHistorical('BTCUSD');
    }, 300_000);
  }

  async startServerless(): Promise<void> {
    await this.hydrateCacheAndHistory(true);
    await this.syncServerlessQuotes(true);
  }

  async syncServerlessQuotes(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastServerlessPollAt < 2500) return;
    this.lastServerlessPollAt = now;
    await Promise.all([this.xauProvider.pollOnce(), this.btcProvider.pollOnce()]);
    this.runWatchdog();
  }

  private async hydrateCacheAndHistory(fastMode = false): Promise<void> {
    for (const symbol of SUPPORTED_ASSETS) {
      for (const tf of SUPPORTED_TIMEFRAMES) {
        const cached = this.db.getCandles(symbol, tf, 600);
        if (cached.length > 0) {
          this.runtimes[symbol].engine.seedHistorical(tf, cached);
        }
      }
    }
    await Promise.all([
      this.refreshHistorical('XAUUSD', fastMode),
      this.refreshHistorical('BTCUSD', fastMode),
    ]);
  }

  stop(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.backfillTimer) clearInterval(this.backfillTimer);
    this.xauProvider.stop();
    this.btcProvider.stop();
  }

  async refreshHistorical(symbol: AssetSymbol, fastMode = false): Promise<void> {
    const provider = symbol === 'XAUUSD' ? this.xauProvider : this.btcProvider;
    const rt = this.runtimes[symbol];
    try {
      const bundle = await provider.fetchHistoricalBundle(fastMode);
      let seededTotal = 0;
      for (const tf of SUPPORTED_TIMEFRAMES) {
        const candles = bundle[tf] || [];
        if (candles.length === 0) continue;
        const merged = rt.engine.seedHistorical(tf, candles);
        if (!fastMode) {
          this.db.upsertCandles(merged.slice(-300));
        }
        seededTotal += candles.length;
      }
      this.db.insertLog(
        'INFO',
        symbol,
        'MarketDataService',
        `Synchronized ${seededTotal} historical candles across 7 timeframes`
      );
    } catch (err) {
      rt.errorMessage = `Historical sync failed: ${(err as Error).message}`;
      this.db.insertLog('ERROR', symbol, 'MarketDataService', rt.errorMessage);
    }
  }

  getCandles(symbol: AssetSymbol, timeframe: Timeframe, limit = 400): Candle[] {
    return this.runtimes[symbol].engine.getCandles(timeframe, limit);
  }

  getClosedCandles(symbol: AssetSymbol, timeframe: Timeframe, limit = 350): Candle[] {
    return this.runtimes[symbol].engine.getClosedCandles(timeframe, limit);
  }

  getLatestQuote(symbol: AssetSymbol): LiveQuote | null {
    return this.runtimes[symbol].latestQuote;
  }

  setCustomPipSize(symbol: AssetSymbol, pipSize: number): void {
    if (Number.isFinite(pipSize) && pipSize > 0) {
      this.customPipSizes[symbol] = pipSize;
    }
  }

  getProviderStatus(symbol: AssetSymbol): ProviderStatus {
    const rt = this.runtimes[symbol];
    const providerInfo =
      symbol === 'XAUUSD' ? this.xauProvider.getSourceInfo() : this.btcProvider.getSourceInfo();
    const stats = rt.engine.getStats();
    const lastClosedCandleAt = {} as Record<Timeframe, number | null>;
    for (const tf of SUPPORTED_TIMEFRAMES) {
      lastClosedCandleAt[tf] = rt.engine.getLastClosedCandleTime(tf);
    }

    const entryAllowed = rt.health === 'LIVE' && rt.latestQuote !== null;
    const entryBlockedReason = entryAllowed
      ? null
      : rt.health === 'DELAYED'
        ? 'DATA DELAYED: Feed freshness exceeded delay threshold; new entries blocked.'
        : 'DATA DISCONNECTED: Live price stream unavailable; new entries blocked.';

    return {
      symbol,
      health: rt.health,
      primarySource: providerInfo.primarySource,
      activeTransport: providerInfo.activeTransport,
      lastTickAt: rt.lastTickReceivedAt,
      lastClosedCandleAt,
      latencyMs: rt.latencyMs,
      tickCount: rt.tickCount,
      duplicateTicksDropped: stats.duplicateTicksDropped,
      missingCandlesDetected: stats.missingCandlesDetected,
      reconnectAttempts: rt.reconnectAttempts,
      rateLimitBackoffs: rt.rateLimitBackoffs,
      errorMessage: rt.errorMessage,
      entryAllowed,
      entryBlockedReason,
      pipSpec: getInstrumentPipSpec(symbol, providerInfo.primarySource, this.customPipSizes[symbol]),
    };
  }

  /** Allows deterministic simulation/testing of feed drops without mocking internal timers */
  injectSyntheticDisconnectForTest(symbol: AssetSymbol, staleAgeMs: number): void {
    const rt = this.runtimes[symbol];
    const now = Date.now();
    rt.lastTickReceivedAt = now - staleAgeMs;
    rt.lastQuoteTimestamp = now - staleAgeMs;
    this.evaluateHealth(symbol, now);
  }

  handleQuote(quote: LiveQuote): void {
    const rt = this.runtimes[quote.symbol];
    const now = Date.now();
    const prevHealth = rt.health;

    // For REST poll heartbeats where upstream ts may pause for 2-3s between ticks,
    // use upstream quote.timestamp to measure actual feed staleness (e.g. weekend close)
    const upstreamAge = Math.max(0, now - quote.timestamp);
    rt.lastTickReceivedAt = now;
    rt.lastQuoteTimestamp = quote.timestamp;
    rt.latencyMs = Math.min(upstreamAge, 60_000);
    rt.latestQuote = quote;
    rt.tickCount += 1;

    const ingest = rt.engine.ingestTick(quote, now);
    if (ingest.closedCandles.length > 0) {
      this.db.upsertCandles(ingest.closedCandles);
      this.events.onCandleClosed(quote.symbol, ingest.closedCandles);
    }

    this.evaluateHealth(quote.symbol, now);
    const status = this.getProviderStatus(quote.symbol);

    if (prevHealth !== rt.health && rt.health === 'LIVE') {
      this.db.insertLog('INFO', quote.symbol, 'MarketDataService', `Feed restored LIVE via ${quote.source}`);
    }

    this.events.onTick(quote, ingest.updatedCandles, status);
  }

  private runWatchdog(): void {
    const now = Date.now();
    for (const symbol of SUPPORTED_ASSETS) {
      const rt = this.runtimes[symbol];
      const closed = rt.engine.sweepClosedCandles(now);
      if (closed.length > 0) {
        this.db.upsertCandles(closed);
        this.events.onCandleClosed(symbol, closed);
      }
      this.evaluateHealth(symbol, now);
    }
  }

  private evaluateHealth(symbol: AssetSymbol, now: number): void {
    const rt = this.runtimes[symbol];
    const prevHealth = rt.health;

    if (!rt.lastTickReceivedAt || !rt.lastQuoteTimestamp) {
      rt.health = 'DISCONNECTED';
      rt.errorMessage = 'Awaiting initial quote';
    } else {
      const localSilenceMs = now - rt.lastTickReceivedAt;
      const upstreamStalenessMs = Math.max(0, now - rt.lastQuoteTimestamp);
      // Allow brief quiet OTC ticks up to 60s if HTTP/WS transport is actively responding;
      // trigger DELAYED/DISCONNECTED immediately on transport drop OR prolonged upstream freeze (e.g. weekend close)
      const effectiveAgeMs = Math.max(
        localSilenceMs,
        upstreamStalenessMs > 60_000 ? upstreamStalenessMs : 0
      );
      if (effectiveAgeMs >= config.dataDisconnectedMs) {
        rt.health = 'DISCONNECTED';
        rt.errorMessage = `No fresh quotes for ${Math.round(effectiveAgeMs / 1000)}s`;
      } else if (effectiveAgeMs >= config.dataDelayedMs) {
        rt.health = 'DELAYED';
        rt.errorMessage = `Quote feed delayed by ${Math.round(effectiveAgeMs / 1000)}s`;
      } else {
        rt.health = 'LIVE';
        rt.errorMessage = null;
      }
    }

    if (prevHealth !== rt.health) {
      if (rt.health === 'DISCONNECTED') {
        if (rt.lastDisconnectNotifiedEpisode !== rt.disconnectEpisode) {
          rt.lastDisconnectNotifiedEpisode = rt.disconnectEpisode;
          this.notifications.notifyDataDisconnected(
            symbol,
            String(rt.disconnectEpisode),
            rt.errorMessage || 'Market data stream interrupted'
          );
          this.db.insertLog('ERROR', symbol, 'Watchdog', `DATA DISCONNECTED: ${rt.errorMessage}`);
        }
      } else if (prevHealth === 'DISCONNECTED' && rt.health === 'LIVE') {
        rt.disconnectEpisode += 1;
      } else if (rt.health === 'DELAYED') {
        this.db.insertLog('WARN', symbol, 'Watchdog', `DATA DELAYED: ${rt.errorMessage}`);
      }
      this.events.onHealthChange(symbol, this.getProviderStatus(symbol));
    }
  }
}

export function hasEnoughBarsForAnalysis(candlesByTf: Record<Timeframe, Candle[]>): boolean {
  return (
    candlesByTf['1m'].length >= 30 &&
    candlesByTf['5m'].length >= 30 &&
    candlesByTf['15m'].length >= 25 &&
    candlesByTf['1h'].length >= 25 &&
    candlesByTf['4h'].length >= 15 &&
    candlesByTf['1d'].length >= 7
  );
}

export { TIMEFRAME_MS };
