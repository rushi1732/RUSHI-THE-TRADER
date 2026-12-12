import type {
  Candle,
  Direction,
  StrategyOutput,
  Timeframe,
  TradingSessionName,
} from '../../../shared/types.js';
import { computeAtrSeries, roundPrice } from './indicators.js';

interface ZonedParts {
  hour: number;
  minute: number;
  dateKey: string;
}

const ZONED_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getZoneParts(utcMs: number, timeZone: string): ZonedParts {
  let fmt = ZONED_FORMATTERS.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    ZONED_FORMATTERS.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(new Date(utcMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hourNum = Number(get('hour')) % 24;
  return {
    hour: hourNum,
    minute: Number(get('minute')),
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/**
 * DST-aware ICT Session & Killzone classifier using America/New_York & Europe/London IANA zones.
 * Automatically honors US EDT/EST and UK BST/GMT transitions without fixed UTC offsets.
 */
export function classifyIctSession(utcMs: number): {
  session: TradingSessionName;
  inKillzone: boolean;
  nyTimeLabel: string;
  londonTimeLabel: string;
} {
  const ny = getZoneParts(utcMs, 'America/New_York');
  const ldn = getZoneParts(utcMs, 'Europe/London');
  const nyMin = ny.hour * 60 + ny.minute;
  const ldnMin = ldn.hour * 60 + ldn.minute;

  const pad = (n: number) => String(n).padStart(2, '0');
  const nyTimeLabel = `${pad(ny.hour)}:${pad(ny.minute)} NY`;
  const londonTimeLabel = `${pad(ldn.hour)}:${pad(ldn.minute)} LDN`;

  // ICT Killzones in America/New_York local clock (automatically DST-adjusted):
  // Asian Killzone: 20:00 - 00:00 NY
  if (nyMin >= 20 * 60) {
    return { session: 'ASIAN_KILLZONE', inKillzone: true, nyTimeLabel, londonTimeLabel };
  }
  // London Open Killzone: 02:00 - 05:00 NY
  if (nyMin >= 2 * 60 && nyMin < 5 * 60) {
    return { session: 'LONDON_OPEN_KILLZONE', inKillzone: true, nyTimeLabel, londonTimeLabel };
  }
  // NY AM Killzone: 07:00 - 10:00 NY
  if (nyMin >= 7 * 60 && nyMin < 10 * 60) {
    return { session: 'NY_AM_KILLZONE', inKillzone: true, nyTimeLabel, londonTimeLabel };
  }
  // London Close Killzone: 10:00 - 12:00 NY
  if (nyMin >= 10 * 60 && nyMin < 12 * 60) {
    return { session: 'LONDON_CLOSE_KILLZONE', inKillzone: true, nyTimeLabel, londonTimeLabel };
  }
  // Regular London Session (outside killzone): 08:00 - 16:30 London
  if (ldnMin >= 8 * 60 && ldnMin < 16 * 60 + 30) {
    return { session: 'LONDON_SESSION', inKillzone: false, nyTimeLabel, londonTimeLabel };
  }
  // Regular NY PM Session: 13:00 - 16:30 NY
  if (nyMin >= 13 * 60 && nyMin < 16 * 60 + 30) {
    return { session: 'NY_PM_SESSION', inKillzone: false, nyTimeLabel, londonTimeLabel };
  }
  return { session: 'OFF_SESSION', inKillzone: false, nyTimeLabel, londonTimeLabel };
}

function getBroadSessionBucket(utcMs: number): 'ASIAN' | 'LONDON' | 'NEW_YORK' {
  const ny = getZoneParts(utcMs, 'America/New_York');
  const h = ny.hour;
  if (h >= 19 || h < 2) return 'ASIAN';
  if (h >= 2 && h < 7) return 'LONDON';
  return 'NEW_YORK';
}

/**
 * Strategy 3: ICT Killzones & Sessions (DST-aware)
 * - Asian, London, New York session detection
 * - Session opening ranges & previous session High / Low
 * - Session-based volatility ratio vs baseline ATR
 */
export function analyzeKillzones(candles: Candle[], timeframe: Timeframe): StrategyOutput {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 10;
  const sessionInfo = classifyIctSession(nowTs);

  if (candles.length < 20) {
    return {
      id: 'ict_killzones',
      name: 'ICT Killzones & Sessions',
      direction: 'NEUTRAL',
      confirmed: false,
      weight,
      scoreContribution: 0,
      evidence: [`Active window: ${sessionInfo.session} (${sessionInfo.nyTimeLabel})`],
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        session: sessionInfo.session,
        inKillzone: sessionInfo.inKillzone,
        nyTime: sessionInfo.nyTimeLabel,
        londonTime: sessionInfo.londonTimeLabel,
      },
    };
  }

  // Group completed prior sessions & current session opening range
  let prevSessionHigh: number | null = null;
  let prevSessionLow: number | null = null;
  let currentSessionOpen: number | null = null;
  let currentOpeningRangeHigh: number | null = null;
  let currentOpeningRangeLow: number | null = null;

  const currentBucket = getBroadSessionBucket(nowTs);
  let curStartIdx = candles.length - 1;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (getBroadSessionBucket(candles[i].time) !== currentBucket) {
      curStartIdx = i + 1;
      break;
    }
    if (i === 0) curStartIdx = 0;
  }

  const curSessionBars = candles.slice(curStartIdx);
  if (curSessionBars.length > 0) {
    currentSessionOpen = curSessionBars[0].open;
    const orBars = curSessionBars.slice(0, Math.min(4, curSessionBars.length));
    currentOpeningRangeHigh = Math.max(...orBars.map((b) => b.high));
    currentOpeningRangeLow = Math.min(...orBars.map((b) => b.low));
  }

  if (curStartIdx > 0) {
    const prevBucket = getBroadSessionBucket(candles[curStartIdx - 1].time);
    const prevBars: Candle[] = [];
    for (let i = curStartIdx - 1; i >= 0; i--) {
      if (getBroadSessionBucket(candles[i].time) !== prevBucket) break;
      prevBars.push(candles[i]);
    }
    if (prevBars.length > 0) {
      prevSessionHigh = Math.max(...prevBars.map((b) => b.high));
      prevSessionLow = Math.min(...prevBars.map((b) => b.low));
    }
  }

  const atr = computeAtrSeries(candles, 14);
  const baselineAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const curBarRange = lastCandle.high - lastCandle.low;
  const sessionVolRatio = curBarRange / baselineAtr;

  const price = lastCandle.close;
  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  const evidence: string[] = [
    `Session: ${sessionInfo.session} (${sessionInfo.nyTimeLabel} | ${sessionInfo.londonTimeLabel})`,
  ];

  // Opening range breakout + previous session H/L reaction
  if (currentOpeningRangeHigh !== null && currentOpeningRangeLow !== null && currentSessionOpen !== null) {
    if (price > currentOpeningRangeHigh && price > currentSessionOpen) {
      direction = 'BULLISH';
      confirmed = sessionInfo.inKillzone || sessionVolRatio >= 0.8;
      evidence.push(`Bullish expansion above session opening range high (${roundPrice(currentOpeningRangeHigh)})`);
    } else if (price < currentOpeningRangeLow && price < currentSessionOpen) {
      direction = 'BEARISH';
      confirmed = sessionInfo.inKillzone || sessionVolRatio >= 0.8;
      evidence.push(`Bearish expansion below session opening range low (${roundPrice(currentOpeningRangeLow)})`);
    }
  }

  if (prevSessionLow !== null && lastCandle.low <= prevSessionLow && lastCandle.close > prevSessionLow) {
    direction = 'BULLISH';
    confirmed = true;
    evidence.push(`Reclaimed previous session low (${roundPrice(prevSessionLow)})`);
  } else if (prevSessionHigh !== null && lastCandle.high >= prevSessionHigh && lastCandle.close < prevSessionHigh) {
    direction = 'BEARISH';
    confirmed = true;
    evidence.push(`Rejected previous session high (${roundPrice(prevSessionHigh)})`);
  }

  if (prevSessionHigh !== null && prevSessionLow !== null) {
    evidence.push(`Prev Session H/L: ${roundPrice(prevSessionHigh)} / ${roundPrice(prevSessionLow)}`);
  }
  evidence.push(`Volatility ratio: ${sessionVolRatio.toFixed(2)}x ATR (${sessionInfo.inKillzone ? 'Killzone Active' : 'Outside Killzone'})`);

  const scoreContribution = confirmed
    ? sessionInfo.inKillzone
      ? weight
      : Math.round(weight * 0.7)
    : sessionInfo.inKillzone
      ? Math.round(weight * 0.4)
      : 0;

  return {
    id: 'ict_killzones',
    name: 'ICT Killzones & Sessions',
    direction,
    confirmed,
    weight,
    scoreContribution,
    evidence,
    timeframe,
    signalTimestamp: nowTs,
    metrics: {
      session: sessionInfo.session,
      inKillzone: sessionInfo.inKillzone,
      nyTime: sessionInfo.nyTimeLabel,
      londonTime: sessionInfo.londonTimeLabel,
      prevSessionHigh: prevSessionHigh ? roundPrice(prevSessionHigh) : null,
      prevSessionLow: prevSessionLow ? roundPrice(prevSessionLow) : null,
      openingRangeHigh: currentOpeningRangeHigh ? roundPrice(currentOpeningRangeHigh) : null,
      openingRangeLow: currentOpeningRangeLow ? roundPrice(currentOpeningRangeLow) : null,
      volatilityRatio: Number(sessionVolRatio.toFixed(2)),
    },
  };
}
