import type { AssetSymbol, TradingSessionName } from '../../../shared/types';

export function formatPrice(value: number | null | undefined, _symbol?: AssetSymbol): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatUsd(value: number | null | undefined, signed = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return `${value >= 0 ? '+' : '-'}$${abs}`;
  }
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

export function formatUtcTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatShortTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  return new Date(ms).toISOString().slice(11, 19) + 'Z';
}

export function formatSessionLabel(session: TradingSessionName): string {
  const map: Record<TradingSessionName, string> = {
    ASIAN_KILLZONE: 'Asian Killzone',
    LONDON_OPEN_KILLZONE: 'London Open Killzone',
    LONDON_SESSION: 'London Session',
    NY_AM_KILLZONE: 'NY AM Killzone',
    LONDON_CLOSE_KILLZONE: 'London Close Killzone',
    NY_PM_SESSION: 'NY PM Session',
    OFF_SESSION: 'Off-Peak / Inter-Session',
  };
  return map[session] || session;
}
