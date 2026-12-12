import type { Candle } from '../../../shared/types.js';

export interface SwingPoint {
  index: number;
  confirmedAtIndex: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
}

/**
 * Pure Wilder ATR(period) series on closed candles.
 * Never reads ahead of bar i.
 */
export function computeAtrSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const atr = new Array<number>(n).fill(0);
  if (n === 0) return atr;

  const tr = new Array<number>(n).fill(0);
  tr[0] = Math.max(candles[0].high - candles[0].low, 1e-6);
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    tr[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  }

  let running = 0;
  for (let i = 0; i < n; i++) {
    if (i < period) {
      running += tr[i];
      atr[i] = running / (i + 1);
    } else if (i === period) {
      running += tr[i] - tr[0];
      atr[i] = running / period;
    } else {
      atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
    }
  }
  return atr;
}

/**
 * Pure Wilder RSI(period) series on closed candles.
 */
export function computeRsiSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  const rsi = new Array<number>(n).fill(50);
  if (n <= period) return rsi;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  rsi[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      rsi[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

/**
 * Non-repainting swing fractal detector.
 * A pivot at index `i` is ONLY confirmed when `i + right < candles.length`
 * so zero future candles are ever referenced when evaluating at the current bar.
 */
export function detectConfirmedSwings(
  candles: Candle[],
  left = 3,
  right = 3
): { highs: SwingPoint[]; lows: SwingPoint[] } {
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];
  const n = candles.length;

  for (let i = left; i < n - right; i++) {
    const center = candles[i];
    let isHigh = true;
    let isLow = true;

    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= center.high) isHigh = false;
      if (candles[j].low <= center.low) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      highs.push({
        index: i,
        confirmedAtIndex: i + right,
        time: center.time,
        price: center.high,
        type: 'HIGH',
      });
    }
    if (isLow) {
      lows.push({
        index: i,
        confirmedAtIndex: i + right,
        time: center.time,
        price: center.low,
        type: 'LOW',
      });
    }
  }

  return { highs, lows };
}

export function latestAtr(candles: Candle[], period = 14): number {
  const series = computeAtrSeries(candles, period);
  return series.length > 0 ? Math.max(series[series.length - 1], 1e-6) : 1;
}

/**
 * Pure causal EMA series on closed candle closes.
 * Never references future bars beyond index i.
 */
export function computeEmaSeries(candles: Candle[], period: number): number[] {
  const n = candles.length;
  const ema = new Array<number>(n).fill(0);
  if (n === 0) return ema;

  const k = 2 / (Math.max(1, period) + 1);
  ema[0] = candles[0].close;
  for (let i = 1; i < n; i++) {
    ema[i] = candles[i].close * k + ema[i - 1] * (1 - k);
  }
  return ema;
}

export function roundPrice(price: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(price * factor) / factor;
}
