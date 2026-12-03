import WebSocket from 'ws';
import type { Candle, LiveQuote, Timeframe } from '../../../../shared/types.js';
import { config } from '../../config/env.js';
import { aggregateCandles } from '../candleEngine.js';
import type { MarketProviderCallbacks } from './btcProvider.js';

function formatCnbcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

/**
 * Dedicated XAUUSD (Gold Spot) Market Data Provider:
 * - Optional Twelve Data WebSocket + REST when TWELVEDATA_API_KEY is set on backend
 * - Optional OANDA Practice/Live REST when OANDA_API_KEY is set on backend
 * - Zero-config production feeds:
 *   * Live spot ticks: Swissquote Institutional BBO Feed (XAU/USD) every 2.5s
 *     with Gold-API + GoldBroker fallback
 *   * Historical OHLCV: CNBC Spot Gold (`XAU=`) + GoldBroker intraday 1m ticks
 */
export class XauProvider {
  private pollTimer: NodeJS.Timeout | null = null;
  private tdWs: WebSocket | null = null;
  private closed = false;
  private activeSource = 'Swissquote BBO (XAU/USD)';
  private activeTransport: 'WS' | 'REST' = 'REST';
  private lastWsQuoteAt = 0;

  constructor(private readonly callbacks: MarketProviderCallbacks) {}

  start(): void {
    this.closed = false;
    if (config.credentials.twelveDataApiKey) {
      this.connectTwelveDataWs();
    }
    void this.pollLiveQuote();
    this.pollTimer = setInterval(() => {
      void this.pollLiveQuote();
    }, 2500);
  }

  stop(): void {
    this.closed = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.tdWs?.close();
  }

  getSourceInfo(): { primarySource: string; activeTransport: 'WS' | 'REST' } {
    return { primarySource: this.activeSource, activeTransport: this.activeTransport };
  }

  private connectTwelveDataWs(): void {
    if (this.closed || !config.credentials.twelveDataApiKey) return;
    try {
      const ws = new WebSocket(
        `wss://ws.twelvedata.com/v1/quotes/price?apikey=${encodeURIComponent(config.credentials.twelveDataApiKey)}`
      );
      this.tdWs = ws;
      ws.on('open', () => {
        ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: 'XAU/USD' } }));
        this.activeSource = 'TwelveData WS (XAU/USD)';
        this.activeTransport = 'WS';
        this.callbacks.onStatusLog('INFO', 'Connected to TwelveData WebSocket for XAU/USD');
      });
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { event?: string; symbol?: string; price?: number; timestamp?: number };
          if (msg.event === 'price' && msg.symbol === 'XAU/USD' && typeof msg.price === 'number') {
            this.lastWsQuoteAt = Date.now();
            this.activeSource = 'TwelveData WS (XAU/USD)';
            this.activeTransport = 'WS';
            const spread = 0.35;
            this.callbacks.onQuote({
              symbol: 'XAUUSD',
              bid: msg.price - spread / 2,
              ask: msg.price + spread / 2,
              mid: msg.price,
              spread,
              timestamp: msg.timestamp ? msg.timestamp * 1000 : Date.now(),
              source: 'TwelveData WS XAU/USD',
              transport: 'WS',
            });
          }
        } catch {
          // ignore
        }
      });
      ws.on('close', () => {
        if (!this.closed && config.credentials.twelveDataApiKey) {
          this.callbacks.onReconnect();
          setTimeout(() => this.connectTwelveDataWs(), 5000);
        }
      });
    } catch {
      // Fallback polling stays active
    }
  }

  private async pollLiveQuote(): Promise<void> {
    if (this.closed || Date.now() - this.lastWsQuoteAt < 5000) return;

    // 1. Swissquote Institutional Spot XAU/USD BBO feed
    try {
      const res = await fetch(
        'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD',
        {
          headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' },
          signal: AbortSignal.timeout(4500),
        }
      );
      if (res.status === 429) {
        this.callbacks.onRateLimit();
      } else if (res.ok) {
        const payload = (await res.json()) as Array<{
          spreadProfilePrices?: Array<{ spreadProfile: string; bid: number; ask: number }>;
          ts?: number;
        }>;
        const profiles = payload?.[0]?.spreadProfilePrices;
        const elite =
          profiles?.find((p) => p.spreadProfile === 'elite') ||
          profiles?.find((p) => p.spreadProfile === 'prime') ||
          profiles?.[0];
        if (elite && Number.isFinite(elite.bid) && Number.isFinite(elite.ask) && elite.bid > 0) {
          this.activeSource = 'Swissquote Spot BBO (XAU/USD)';
          this.activeTransport = 'REST';
          this.callbacks.onQuote({
            symbol: 'XAUUSD',
            bid: elite.bid,
            ask: elite.ask,
            mid: (elite.bid + elite.ask) / 2,
            spread: Math.max(0, elite.ask - elite.bid),
            timestamp: payload[0]?.ts || Date.now(),
            source: 'Swissquote XAU/USD',
            transport: 'REST',
          });
          return;
        }
      }
    } catch {
      // Fall through to secondary spot source
    }

    // 2. Fallback: Gold-API Spot XAU
    try {
      const res = await fetch('https://api.gold-api.com/price/XAU', {
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const data = (await res.json()) as { price?: number; updatedAt?: string };
        if (typeof data.price === 'number' && data.price > 0) {
          const spread = 0.45;
          this.activeSource = 'Gold-API Spot Fallback (XAU/USD)';
          this.activeTransport = 'REST';
          this.callbacks.onQuote({
            symbol: 'XAUUSD',
            bid: data.price - spread / 2,
            ask: data.price + spread / 2,
            mid: data.price,
            spread,
            timestamp: data.updatedAt ? Date.parse(data.updatedAt) : Date.now(),
            source: 'Gold-API XAU/USD',
            transport: 'REST',
          });
          return;
        }
      }
    } catch {
      // Fall through to GoldBroker
    }

    // 3. Fallback: GoldBroker latest 1m spot price
    try {
      const res = await fetch(
        'https://www.goldbroker.com/api/spot-prices?metal=XAU&currency=USD&weight_unit=oz',
        { headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' }, signal: AbortSignal.timeout(5000) }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        _embedded?: { items?: Array<{ date: string; bid: number; ask: number; mid: number }> };
      };
      const items = data._embedded?.items;
      const latest = items?.[items.length - 1];
      if (latest && latest.mid > 0) {
        this.activeSource = 'GoldBroker Spot Fallback (XAU/USD)';
        this.activeTransport = 'REST';
        this.callbacks.onQuote({
          symbol: 'XAUUSD',
          bid: latest.bid,
          ask: latest.ask,
          mid: latest.mid,
          spread: Math.max(0, latest.ask - latest.bid),
          timestamp: Date.parse(latest.date),
          source: 'GoldBroker XAU/USD',
          transport: 'REST',
        });
      }
    } catch {
      // Freshness monitor marks DELAYED / DISCONNECTED automatically
    }
  }

  async fetchHistorical(timeframe: Timeframe): Promise<Candle[]> {
    // Optional backend TwelveData provider if configured
    if (config.credentials.twelveDataApiKey) {
      const td = await this.fetchTwelveDataCandles(timeframe);
      if (td.length > 0) return td;
    }

    // CNBC Spot Gold (`XAU=`) multi-timeframe historical spot bars + aggregation
    if (timeframe === '15m') {
      const m5 = await this.fetchCnbcBars('5M', 14, '5m');
      if (m5.length > 0) return aggregateCandles(m5, '15m');
    }
    if (timeframe === '4h') {
      const h1 = await this.fetchCnbcBars('1H', 120, '1h');
      if (h1.length > 0) return aggregateCandles(h1, '4h');
    }

    const cnbcMap: Partial<Record<Timeframe, { code: string; days: number }>> = {
      '1m': { code: '1M', days: 3 },
      '5m': { code: '5M', days: 12 },
      '30m': { code: '30M', days: 35 },
      '1h': { code: '1H', days: 120 },
      '1d': { code: '1D', days: 550 },
    };
    const spec = cnbcMap[timeframe];
    if (spec) {
      const bars = await this.fetchCnbcBars(spec.code, spec.days, timeframe);
      if (bars.length > 0) return bars;
    }

    // Fallback: GoldBroker intraday 1m snapshots aggregated to target timeframe
    return this.fetchGoldBrokerFallback(timeframe);
  }

  private async fetchCnbcBars(tfCode: string, lookbackDays: number, targetTf: Timeframe): Promise<Candle[]> {
    try {
      const end = new Date(Date.now() + 86_400_000);
      const start = new Date(Date.now() - lookbackDays * 86_400_000);
      const url = `https://ts-api.cnbc.com/harmony/app/bars/XAU%3D/${tfCode}/${formatCnbcStamp(
        start
      )}/${formatCnbcStamp(end)}/adjusted/UTC.json`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429) {
        this.callbacks.onRateLimit();
        return [];
      }
      if (!res.ok) return [];
      const data = (await res.json()) as {
        barData?: {
          priceBars?: Array<{
            open: string;
            high: string;
            low: string;
            close: string;
            volume: number;
            tradeTimeinMills: number;
          }>;
        };
      };
      const rawBars = data.barData?.priceBars || [];
      return rawBars
        .map((b) => ({
          symbol: 'XAUUSD' as const,
          timeframe: targetTf,
          time: Number(b.tradeTimeinMills),
          open: Number(b.open),
          high: Number(b.high),
          low: Number(b.low),
          close: Number(b.close),
          volume: Number(b.volume) || 0,
          isClosed: false,
          source: 'CNBC Spot XAU=',
        }))
        .filter((c) => Number.isFinite(c.open) && c.open > 0 && Number.isFinite(c.time));
    } catch {
      return [];
    }
  }

  private async fetchGoldBrokerFallback(timeframe: Timeframe): Promise<Candle[]> {
    try {
      const res = await fetch(
        'https://www.goldbroker.com/api/spot-prices?metal=XAU&currency=USD&weight_unit=oz',
        { headers: { 'User-Agent': 'InstitutionalQuantTerminal/1.0' }, signal: AbortSignal.timeout(6000) }
      );
      if (!res.ok) return [];
      const data = (await res.json()) as {
        _embedded?: { items?: Array<{ date: string; mid: number }> };
      };
      const m1: Candle[] = (data._embedded?.items || []).map((it) => ({
        symbol: 'XAUUSD',
        timeframe: '1m',
        time: Date.parse(it.date),
        open: it.mid,
        high: it.mid,
        low: it.mid,
        close: it.mid,
        volume: 0,
        isClosed: false,
        source: 'GoldBroker Spot XAU',
      }));
      return timeframe === '1m' ? m1 : aggregateCandles(m1, timeframe);
    } catch {
      return [];
    }
  }

  private async fetchTwelveDataCandles(timeframe: Timeframe): Promise<Candle[]> {
    const tfMap: Record<Timeframe, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '30m': '30min',
      '1h': '1h',
      '4h': '4h',
      '1d': '1day',
    };
    try {
      const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${tfMap[timeframe]}&outputsize=500&timezone=UTC&apikey=${encodeURIComponent(
        config.credentials.twelveDataApiKey
      )}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.status === 429) {
        this.callbacks.onRateLimit();
        return [];
      }
      if (!res.ok) return [];
      const data = (await res.json()) as {
        values?: Array<{ datetime: string; open: string; high: string; low: string; close: string }>;
      };
      if (!Array.isArray(data.values)) return [];
      return data.values
        .map((v) => ({
          symbol: 'XAUUSD' as const,
          timeframe,
          time: Date.parse(`${v.datetime.replace(' ', 'T')}Z`),
          open: Number(v.open),
          high: Number(v.high),
          low: Number(v.low),
          close: Number(v.close),
          volume: 0,
          isClosed: false,
          source: 'TwelveData XAU/USD',
        }))
        .reverse();
    } catch {
      return [];
    }
  }
}
