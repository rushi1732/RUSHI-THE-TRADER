import type { TradingSessionName } from '../../../shared/types.js';

const ZONED_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getZoneParts(utcMs: number, timeZone: string): { hour: number; minute: number } {
  let fmt = ZONED_FORMATTERS.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    ZONED_FORMATTERS.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(new Date(utcMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return {
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
  };
}

/**
 * Lightweight market-session metadata tagger (for trade log / history labeling only;
 * NOT a trading strategy module). DST-aware via America/New_York & Europe/London.
 */
export function getMarketSessionLabel(utcMs: number): TradingSessionName {
  const ny = getZoneParts(utcMs, 'America/New_York');
  const ldn = getZoneParts(utcMs, 'Europe/London');
  const nyMin = ny.hour * 60 + ny.minute;
  const ldnMin = ldn.hour * 60 + ldn.minute;

  if (nyMin >= 20 * 60) return 'ASIAN_KILLZONE';
  if (nyMin >= 2 * 60 && nyMin < 5 * 60) return 'LONDON_OPEN_KILLZONE';
  if (nyMin >= 7 * 60 && nyMin < 10 * 60) return 'NY_AM_KILLZONE';
  if (nyMin >= 10 * 60 && nyMin < 12 * 60) return 'LONDON_CLOSE_KILLZONE';
  if (ldnMin >= 8 * 60 && ldnMin < 16 * 60 + 30) return 'LONDON_SESSION';
  if (nyMin >= 13 * 60 && nyMin < 16 * 60 + 30) return 'NY_PM_SESSION';
  return 'OFF_SESSION';
}
