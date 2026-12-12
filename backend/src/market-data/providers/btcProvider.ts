import WebSocket from 'ws';
import type { Candle, LiveQuote, Timeframe } from '../../../../shared/types.js';
import { aggregateCandles } from '../candleEngine.js';

export interface MarketProviderCallbacks {
  onQuote: (quote: LiveQuote) => void;
  onStatusLog: (level: 'INFO' | 'WARN' | 'ERROR', msg: string) => void;
  onReconnect: () => void;
  onRateLimit: () => void;
}

/**
 * Dedicated BTCUSD Market Data Provider:
 * - Primary WebSocket: Coinbase Exchange (`BTC-USD` ticker channel, native USD spot)
 * - Fallback WebSocket: Binance (`btcusdt@bookTicker`)
 * - Historical OHLCV: Coinbase Exchange REST `/products/BTC-USD/candles`
 *   with Binance `/api/v3/klines` and Kraken `/0/public/OHLC` fallbacks.
 */
export class BtcProvider {
  private ws: WebSocket | null = null;
  private fallbackWs: WebSocket | null = null;
  private restPollTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private backoffMs = 1500;
  private activeSource = 'Coinbase BTC-USD';
  private activeTransport: 'WS' | 'REST' = 'WS';

  constructor(private readonly callbacks: MarketProviderCallbacks) {}

  start(): void {
    this.closed = false;
    this.connectCoinbaseWs();
    // Lightweight REST safety poll every 12s only if WS hasn't emitted recently
    this.restPollTimer = setInterval(() => {
      void this.pollRestFallback();
    }, 12_000);
  }

  stop(): void {
    this.closed = true;
    if (this.restPollTimer) clearInterval(this.restPollTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.fallbackWs?.close();
  }

  getSourceInfo(): { primarySource: string; activeTransport: 'WS' | 'REST' } {
    return { primarySource: this.activeSource, activeTransport: this.activeTransport };
  }

  private lastWsQuoteAt = 0;

  private connectCoinbaseWs(): void {
    if (this.closed) return;
    try {
      const ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
      this.ws = ws;

      ws.on('open', () => {
        this.backoffMs = 1500;
        this.activeSource = 'Coinbase Exchange (BTC-USD)';
        this.activeTransport = 'WS';
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            product_ids: ['BTC-USD'],
            channels: ['ticker'],
          })
        );
        this.callbacks.onStatusLog('INFO', 'Connected to Coinbase Exchange WebSocket for BTC-USD');
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            product_id?: string;
            price?: string;
            best_bid?: string;
            best_ask?: string;
            time?: string;
          };
          if (msg.type === 'ticker' && msg.product_id === 'BTC-USD') {
            const bid = Number(msg.best_bid || msg.price);
            const ask = Number(msg.best_ask || msg.price);
            const price = Number(msg.price);
            if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return;
            const mid = Number.isFinite(price) && price > 0 ? price : (bid + ask) / 2;
            const rawTs = msg.time ? Date.parse(msg.time) : Date.now();
            const now = Date.now();
            // Clamp slightly-older trade timestamp on pure BBO updates so valid WS ticks are not dropped as stale
            const ts = Number.isFinite(rawTs) ? Math.max(rawTs, now - 1000) : now;
            this.lastWsQuoteAt = now;
            this.activeTransport = 'WS';
            this.activeSource = 'Coinbase Exchange (BTC-USD)';
            this.callbacks.onQuote({
              symbol: 'BTCUSD',
              bid,
              ask,
              mid,
              spread: Math.max(0, ask - bid),
              timestamp: ts,
              source: 'Coinbase Exchange BTC-USD',
              transport: 'WS',
            });
          }
        } catch {
          // Ignore malformed frame
        }
      });

      ws.on('error', (err) => {
        this.callbacks.onStatusLog('WARN', `Coinbase WS error: ${err.message}`);
      });

      ws.on('close', () => {
        if (this.closed) return;
        this.callbacks.onReconnect();
        this.callbacks.onStatusLog('WARN', `Coinbase WS closed; switching to fallback & reconnecting in ${this.backoffMs}ms`);
        this.connectBinanceWsFallback();
        this.reconnectTimer = setTimeout(() => {
          this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
          this.connectCoinbaseWs();
        }, this.backoffMs);
      });
    } catch (err) {
      this.callbacks.onStatusLog('ERROR', `Coinbase WS connect exception: ${(err as Error).message}`);
      this.connectBinanceWsFallback();
    }
  }

  private connectBinanceWsFallback(): void {
    if (this.closed || (this.fallbackWs && this.fallbackWs.readyState === WebSocket.OPEN)) return;
    try {
      const ws = new WebSocket('wss://stream.binance.com:9443/ws/btcusdt@bookTicker');
      this.fallbackWs = ws;
      ws.on('message', (raw) => {
        if (Date.now() - this.lastWsQuoteAt < 4_000) return; // Primary Coinbase WS healthy
        try {
          const msg = JSON.parse(raw.toString()) as { b?: string; a?: string };
          const bid = Number(msg.b);
          const ask = Number(msg.a);
          if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0) return;
          this.activeSource = 'Binance Fallback (BTCUSDT)';
          this.activeTransport = 'WS';
          this.callbacks.onQuote({
            symbol: 'BTCUSD',
            bid,
            ask,
            mid: (bid + ask) / 2,
            spread: Math.max(0, ask - bid),
            timestamp: Date.now(),
            source: 'Binance Fallback BTCUSDT',
            transport: 'WS',
          });
        } catch {
          // ignore
        }
      });
      ws.on('error', () => {
        // Silent fallback error; REST safety covers it
      });
    } catch {
      // ignore
    }
  }

  async pollOnce(): Promise<void> {
    await this.pollRestFallback(true);
  }

  private async pollRestFallback(force = false): Promise<void> {
    if (this.closed || (!force && Date.now() - this.lastWsQuoteAt < 10_000)) return;
    try {
      const res = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/ticker', {
        headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 429) {
        this.callbacks.onRateLimit();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { bid?: string; ask?: string; price?: string; time?: string };
      const bid = Number(data.bid || data.price);
      const ask = Number(data.ask || data.price);
      const price = Number(data.price);
      if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0) {
        this.activeSource = 'Coinbase REST Fallback (BTC-USD)';
        this.activeTransport = 'REST';
        this.callbacks.onQuote({
          symbol: 'BTCUSD',
          bid,
          ask,
          mid: Number.isFinite(price) && price > 0 ? price : (bid + ask) / 2,
          spread: Math.max(0, ask - bid),
          timestamp: data.time ? Date.parse(data.time) : Date.now(),
          source: 'Coinbase REST BTC-USD',
          transport: 'REST',
        });
      }
    } catch {
      // Try Kraken REST ticker
      try {
        const res = await fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', {
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return;
        const j = (await res.json()) as {
          result?: { XXBTZUSD?: { b?: string[]; a?: string[]; c?: string[] } };
        };
        const t = j.result?.XXBTZUSD;
        if (t?.b?.[0] && t?.a?.[0]) {
          const bid = Number(t.b[0]);
          const ask = Number(t.a[0]);
          this.activeSource = 'Kraken REST Fallback (XBTUSD)';
          this.activeTransport = 'REST';
          this.callbacks.onQuote({
            symbol: 'BTCUSD',
            bid,
            ask,
            mid: (bid + ask) / 2,
            spread: Math.max(0, ask - bid),
            timestamp: Date.now(),
            source: 'Kraken REST XBTUSD',
            transport: 'REST',
          });
        }
      } catch {
        // Will trigger DELAYED/DISCONNECTED monitor automatically
      }
    }
  }

  async fetchHistoricalBundle(fastMode = false): Promise<Partial<Record<Timeframe, Candle[]>>> {
    const batchCount = fastMode ? 1 : 2;
    // Fetch native intervals cleanly (30m & 4h fetched natively from Binance/Kraken when Coinbase lacks them,
    // giving 350-500 full higher-timeframe candles across all 7 timeframes).
    const [m1, m5, m15, m30, h1, h4, d1] = await Promise.all([
      this.fetchHistoricalSingle('1m', batchCount),
      this.fetchHistoricalSingle('5m', batchCount),
      this.fetchHistoricalSingle('15m', batchCount),
      this.fetchHistoricalSingle('30m', 1),
      this.fetchHistoricalSingle('1h', batchCount),
      this.fetchHistoricalSingle('4h', 1),
      this.fetchHistoricalSingle('1d', batchCount),
    ]);
    return {
      '1m': m1,
      '5m': m5,
      '15m': m15,
      '30m': m30.length >= 40 ? m30 : aggregateCandles(m15, '30m'),
      '1h': h1,
      '4h': h4.length >= 40 ? h4 : aggregateCandles(h1, '4h'),
      '1d': d1,
    };
  }

  async fetchHistorical(timeframe: Timeframe): Promise<Candle[]> {
    if (timeframe === '30m') {
      const m30 = await this.fetchHistoricalSingle('30m', 1);
      if (m30.length >= 40) return m30;
      const m15 = await this.fetchHistoricalSingle('15m', 2);
      if (m15.length > 0) return aggregateCandles(m15, '30m');
    }
    if (timeframe === '4h') {
      const h4 = await this.fetchHistoricalSingle('4h', 1);
      if (h4.length >= 40) return h4;
      const h1 = await this.fetchHistoricalSingle('1h', 2);
      if (h1.length > 0) return aggregateCandles(h1, '4h');
    }
    return this.fetchHistoricalSingle(timeframe, 2);
  }

  private async fetchHistoricalSingle(timeframe: Timeframe, batchCount = 2): Promise<Candle[]> {
    const granMap: Partial<Record<Timeframe, number>> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '1d': 86400,
    };
    const gran = granMap[timeframe];
    if (gran) {
      // Request 1 primary batch from Coinbase to avoid 429 bursts, and supplement via Binance 500 bars if shorter
      const cb = await this.fetchCoinbaseCandles(gran, timeframe, 1);
      if (cb.length >= 250) return cb;
      if (batchCount > 1 && cb.length > 0) {
        const bn = await this.fetchBinanceKlines(timeframe, 500);
        if (bn.length > cb.length) return bn;
        return cb;
      }
      if (cb.length > 0) return cb;
    }

    const binanceBars = await this.fetchBinanceKlines(timeframe, 500);
    if (binanceBars.length > 0) return binanceBars;
    return this.fetchKrakenOhlc(timeframe);
  }

  private async fetchBinanceKlines(timeframe: Timeframe, limit = 500): Promise<Candle[]> {
    const binanceInterval: Record<Timeframe, string> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1h': '1h',
      '4h': '4h',
      '1d': '1d',
    };
    try {
      const res = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${binanceInterval[timeframe]}&limit=${limit}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (res.status === 429) {
        this.callbacks.onRateLimit();
        return [];
      }
      if (!res.ok) return [];
      const rows = (await res.json()) as Array<[number, string, string, string, string, string]>;
      return rows.map((r) => ({
        symbol: 'BTCUSD',
        timeframe,
        time: r[0],
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
        isClosed: false,
        source: 'Binance BTCUSDT',
      }));
    } catch {
      return [];
    }
  }

  private async fetchKrakenOhlc(timeframe: Timeframe): Promise<Candle[]> {
    const intervalMap: Record<Timeframe, number> = {
      '1m': 1,
      '5m': 5,
      '15m': 15,
      '30m': 30,
      '1h': 60,
      '4h': 240,
      '1d': 1440,
    };
    try {
      const res = await fetch(
        `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${intervalMap[timeframe]}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (!res.ok) return [];
      const j = (await res.json()) as {
        result?: { XXBTZUSD?: Array<[number, string, string, string, string, string, string, number]> };
      };
      const rows = j.result?.XXBTZUSD || [];
      return rows.map((r) => ({
        symbol: 'BTCUSD' as const,
        timeframe,
        time: r[0] * 1000,
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[6]),
        isClosed: false,
        source: 'Kraken OHLC XBTUSD',
      }));
    } catch {
      return [];
    }
  }

  private async fetchCoinbaseCandles(granularity: number, tf: Timeframe, batchCount = 2): Promise<Candle[]> {
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const batchSpan = granularity * 300;
      const batches: Array<[number, number]> = [];
      for (let b = 0; b < batchCount; b++) {
        batches.push([nowSec - batchSpan * (b + 1), nowSec - batchSpan * b]);
      }
      const results = await Promise.all(
        batches.map(async ([startSec, endSec]) => {
          const url = `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=${granularity}&start=${new Date(
            startSec * 1000
          ).toISOString()}&end=${new Date(endSec * 1000).toISOString()}`;
          const res = await fetch(url, {
            headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (res.status === 429) {
            this.callbacks.onRateLimit();
            return [] as Candle[];
          }
          if (!res.ok) return [] as Candle[];
          const rows = (await res.json()) as Array<[number, number, number, number, number, number]>;
          return rows.map((r) => ({
            symbol: 'BTCUSD' as const,
            timeframe: tf,
            time: r[0] * 1000,
            open: r[3],
            high: r[2],
            low: r[1],
            close: r[4],
            volume: r[5],
            isClosed: false,
            source: 'Coinbase Exchange BTC-USD',
          }));
        })
      );
      return results.flat().sort((a, b) => a.time - b.time);
    } catch {
      return [];
    }
  }
}
