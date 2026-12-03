import {
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  type AssetSymbol,
  type Candle,
  type LiveQuote,
  type Timeframe,
} from '../../../shared/types.js';

export function alignTimeframe(tsMs: number, timeframe: Timeframe): number {
  const step = TIMEFRAME_MS[timeframe];
  return Math.floor(tsMs / step) * step;
}

export function isXauMarketBreakGap(prevTime: number, nextTime: number): boolean {
  const prevDate = new Date(prevTime);
  const nextDate = new Date(nextTime);
  const diffHours = (nextTime - prevTime) / 3_600_000;
  const prevDay = prevDate.getUTCDay();
  const prevHour = prevDate.getUTCHours();

  // Weekend FX/Gold market closure (Fri 21:00 UTC through Sun 23:15 UTC)
  if (
    (prevDay === 5 && prevHour >= 20) ||
    prevDay === 6 ||
    (prevDay === 0 && diffHours <= 48)
  ) {
    return true;
  }
  // Daily COMEX/OTC rollover pause (20:00–23:15 UTC)
  if (diffHours <= 3.5 && prevHour >= 20 && prevHour <= 22) {
    return true;
  }
  // Holiday / early close gap spanning <= 72h
  if (diffHours >= 40 && diffHours <= 76 && nextDate.getUTCDay() <= 1) {
    return true;
  }
  return false;
}

export function aggregateCandles(
  sourceCandles: Candle[],
  targetTimeframe: Timeframe,
  nowMs = Date.now()
): Candle[] {
  if (sourceCandles.length === 0) return [];
  const step = TIMEFRAME_MS[targetTimeframe];
  const buckets = new Map<number, Candle>();

  const sorted = [...sourceCandles].sort((a, b) => a.time - b.time);
  for (const c of sorted) {
    const bucketTime = Math.floor(c.time / step) * step;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        symbol: c.symbol,
        timeframe: targetTimeframe,
        time: bucketTime,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        isClosed: bucketTime + step <= nowMs,
        source: `${c.source}->agg(${targetTimeframe})`,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
      existing.isClosed = bucketTime + step <= nowMs;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export interface IngestTickResult {
  accepted: boolean;
  duplicate: boolean;
  updatedCandles: Candle[];
  closedCandles: Candle[];
}

export class CandleEngine {
  private readonly store = new Map<Timeframe, Map<number, Candle>>();
  private lastTick: { timestamp: number; mid: number; source: string } | null = null;
  private duplicateTicksDropped = 0;
  private missingCandlesDetected = 0;
  private readonly maxBarsPerTf = 1500;

  constructor(public readonly symbol: AssetSymbol) {
    for (const tf of SUPPORTED_TIMEFRAMES) {
      this.store.set(tf, new Map());
    }
  }

  seedHistorical(timeframe: Timeframe, rawCandles: Candle[], nowMs = Date.now()): Candle[] {
    const map = this.store.get(timeframe)!;
    const step = TIMEFRAME_MS[timeframe];

    for (const raw of rawCandles) {
      if (!Number.isFinite(raw.open) || !Number.isFinite(raw.close) || raw.open <= 0 || raw.close <= 0) {
        continue;
      }
      const aligned = alignTimeframe(raw.time, timeframe);
      const closed = aligned + step <= nowMs;
      const normalized: Candle = {
        symbol: this.symbol,
        timeframe,
        time: aligned,
        open: raw.open,
        high: Math.max(raw.high, raw.open, raw.close),
        low: Math.min(raw.low, raw.open, raw.close),
        close: raw.close,
        volume: Number.isFinite(raw.volume) && raw.volume >= 0 ? raw.volume : 0,
        isClosed: closed,
        source: raw.source,
      };
      const prev = map.get(aligned);
      if (!prev) {
        map.set(aligned, normalized);
      } else {
        // Merge safely without erasing existing intra-bar range if same bar
        map.set(aligned, {
          ...normalized,
          open: prev.open,
          high: Math.max(prev.high, normalized.high),
          low: Math.min(prev.low, normalized.low),
          close: normalized.close,
          volume: Math.max(prev.volume, normalized.volume),
          isClosed: prev.isClosed || normalized.isClosed,
        });
      }
    }

    this.pruneAndRefreshGapCount(timeframe, nowMs);
    return this.getCandles(timeframe);
  }

  ingestTick(quote: LiveQuote, nowMs = Date.now()): IngestTickResult {
    if (quote.symbol !== this.symbol) {
      return { accepted: false, duplicate: false, updatedCandles: [], closedCandles: [] };
    }
    if (!Number.isFinite(quote.mid) || quote.mid <= 0 || !Number.isFinite(quote.timestamp)) {
      return { accepted: false, duplicate: false, updatedCandles: [], closedCandles: [] };
    }

    // Duplicate & out-of-order stale tick prevention
    if (this.lastTick) {
      const samePrice = Math.abs(this.lastTick.mid - quote.mid) < 1e-9;
      const sameTs = this.lastTick.timestamp === quote.timestamp;
      const olderStale = quote.timestamp < this.lastTick.timestamp - 5_000;
      if ((sameTs && samePrice) || olderStale) {
        this.duplicateTicksDropped += 1;
        return { accepted: false, duplicate: true, updatedCandles: [], closedCandles: [] };
      }
    }
    this.lastTick = { timestamp: quote.timestamp, mid: quote.mid, source: quote.source };

    const updatedCandles: Candle[] = [];
    const closedCandles: Candle[] = [];

    for (const tf of SUPPORTED_TIMEFRAMES) {
      const map = this.store.get(tf)!;
      const step = TIMEFRAME_MS[tf];
      const bucketTime = alignTimeframe(quote.timestamp, tf);

      // Seal any previously open candles whose boundary has passed
      for (const [barTime, bar] of map.entries()) {
        if (!bar.isClosed && barTime + step <= Math.max(nowMs, quote.timestamp)) {
          bar.isClosed = true;
          closedCandles.push({ ...bar });
        }
      }

      const existing = map.get(bucketTime);
      if (!existing) {
        const created: Candle = {
          symbol: this.symbol,
          timeframe: tf,
          time: bucketTime,
          open: quote.mid,
          high: quote.mid,
          low: quote.mid,
          close: quote.mid,
          volume: 0,
          isClosed: bucketTime + step <= nowMs,
          source: quote.source,
        };
        map.set(bucketTime, created);
        updatedCandles.push({ ...created });
      } else {
        existing.high = Math.max(existing.high, quote.mid);
        existing.low = Math.min(existing.low, quote.mid);
        existing.close = quote.mid;
        existing.source = quote.source;
        existing.isClosed = bucketTime + step <= nowMs;
        updatedCandles.push({ ...existing });
      }

      this.pruneOldBars(tf);
    }

    return { accepted: true, duplicate: false, updatedCandles, closedCandles };
  }

  /** Enforce time boundary closure even during quiet ticks */
  sweepClosedCandles(nowMs = Date.now()): Candle[] {
    const newlyClosed: Candle[] = [];
    for (const tf of SUPPORTED_TIMEFRAMES) {
      const map = this.store.get(tf)!;
      const step = TIMEFRAME_MS[tf];
      for (const [barTime, bar] of map.entries()) {
        if (!bar.isClosed && barTime + step <= nowMs) {
          bar.isClosed = true;
          newlyClosed.push({ ...bar });
        }
      }
    }
    return newlyClosed;
  }

  getCandles(timeframe: Timeframe, limit = 600, nowMs = Date.now()): Candle[] {
    const map = this.store.get(timeframe)!;
    const step = TIMEFRAME_MS[timeframe];
    const all = Array.from(map.values())
      .sort((a, b) => a.time - b.time)
      .map((c) => ({
        ...c,
        isClosed: c.time + step <= nowMs ? true : c.isClosed,
      }));
    return limit > 0 && all.length > limit ? all.slice(-limit) : all;
  }

  getClosedCandles(timeframe: Timeframe, limit = 500, nowMs = Date.now()): Candle[] {
    const step = TIMEFRAME_MS[timeframe];
    const closed = this.getCandles(timeframe, 0, nowMs).filter(
      (c) => c.isClosed && c.time + step <= nowMs
    );
    return limit > 0 && closed.length > limit ? closed.slice(-limit) : closed;
  }

  getLastClosedCandleTime(timeframe: Timeframe, nowMs = Date.now()): number | null {
    const closed = this.getClosedCandles(timeframe, 1, nowMs);
    return closed.length > 0 ? closed[0].time : null;
  }

  getStats(): { duplicateTicksDropped: number; missingCandlesDetected: number } {
    return {
      duplicateTicksDropped: this.duplicateTicksDropped,
      missingCandlesDetected: this.missingCandlesDetected,
    };
  }

  private pruneOldBars(tf: Timeframe): void {
    const map = this.store.get(tf)!;
    if (map.size <= this.maxBarsPerTf) return;
    const keys = Array.from(map.keys()).sort((a, b) => a - b);
    const excess = keys.length - this.maxBarsPerTf;
    for (let i = 0; i < excess; i++) {
      map.delete(keys[i]);
    }
  }

  private pruneAndRefreshGapCount(tf: Timeframe, nowMs: number): void {
    this.pruneOldBars(tf);
    if (tf !== '1h') return;
    const bars = this.getCandles(tf, 250, nowMs);
    const step = TIMEFRAME_MS[tf];
    let gaps = 0;
    for (let i = 1; i < bars.length; i++) {
      const diff = bars[i].time - bars[i - 1].time;
      if (diff > step * 1.5) {
        if (this.symbol === 'XAUUSD' && isXauMarketBreakGap(bars[i - 1].time, bars[i].time)) {
          continue;
        }
        gaps += Math.max(1, Math.round(diff / step) - 1);
      }
    }
    this.missingCandlesDetected = gaps;
  }
}
