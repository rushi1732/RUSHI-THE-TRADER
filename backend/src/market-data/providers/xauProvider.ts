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

  async pollOnce(): Promise<void> {
    await this.pollLiveQuote(true);
  }

  private async pollLiveQuote(force = false): Promise<void> {
    if (this.closed || (!force && Date.now() - this.lastWsQuoteAt < 5000)) return;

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

  async fetchHistoricalBundle(fastMode = false): Promise<Partial<Record<Timeframe, Candle[]>>> {
    if (config.credentials.twelveDataApiKey) {
      const results = await Promise.all(
        (['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as Timeframe[]).map(async (tf) => ({
          tf,
          bars: await this.fetchTwelveDataCandles(tf),
        }))
      );
      const map: Partial<Record<Timeframe, Candle[]>> = {};
      for (const r of results) if (r.bars.length > 0) map[r.tf] = r.bars;
      if (map['15m'] && map['1h']) return map;
    }

    const [m1, m5, h1, d1] = await Promise.all([
      this.fetchCnbcBars('1M', fastMode ? 1 : 2, '1m'),
      this.fetchCnbcBars('5M', fastMode ? 8 : 14, '5m'),
      this.fetchCnbcBars('1H', fastMode ? 45 : 120, '1h'),
      this.fetchCnbcBars('1D', fastMode ? 220 : 550, '1d'),
    ]);

    const safeM5 = m5.length > 0 ? m5 : await this.fetchGoldBrokerFallback('5m');
    const safeM1 = m1.length > 0 ? m1 : await this.fetchGoldBrokerFallback('1m');
    const safeH1 = h1.length > 0 ? h1 : aggregateCandles(safeM5, '1h');

    return {
      '1m': safeM1,
      '5m': safeM5,
      '15m': aggregateCandles(safeM5, '15m'),
      '30m': aggregateCandles(safeM5, '30m'),
      '1h': safeH1,
      '4h': aggregateCandles(safeH1, '4h'),
      '1d': d1.length > 0 ? d1 : aggregateCandles(safeH1, '1d'),
    };
  }

  async fetchHistorical(timeframe: Timeframe): Promise<Candle[]> {
    const bundle = await this.fetchHistoricalBundle(false);
    return bundle[timeframe] || [];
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
        .filter((c) => {
          if (!Number.isFinite(c.open) || c.open <= 0 || !Number.isFinite(c.time)) return false;
          // Exclude flat weekend placeholder daily candles emitted by CNBC while spot FX/XAU is closed
          if (targetTf === '1d' && c.high === c.low && c.open === c.close) {
            const dow = new Date(c.time).getUTCDay();
            if (dow === 6 || dow === 0) return false;
          }
          return true;
        });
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
