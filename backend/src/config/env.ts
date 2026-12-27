import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetSymbol, InstrumentPipSpec } from '../../../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const candidateRoots = [
  path.resolve(__dirname, '../../..'),
  path.resolve(__dirname, '../../../../..'),
  process.cwd(),
  path.resolve(process.cwd(), '..'),
];
const projectRoot =
  candidateRoots.find((r) => fs.existsSync(path.join(r, 'shared', 'types.ts'))) || process.cwd();

dotenv.config({ path: path.join(projectRoot, '.env') });
dotenv.config({ path: path.join(projectRoot, 'backend', '.env') });

export interface AppConfig {
  port: number;
  nodeEnv: string;
  dbPath: string;
  paperInitialBalanceUsd: number;
  paperRiskPerTradePct: number;
  paperMaxRiskPct: number;
  paperMaxRiskUsd: number;
  paperMaxDailyLossUsd: number;
  paperMaxDrawdownPct: number;
  paperTp1ClosePct: number;
  paperTp2ClosePct: number;
  defaultSlPips: number;
  defaultTp1Pips: number;
  defaultTp2Pips: number;
  defaultTp3Pips: number;
  xauPipSize: number;
  btcPipSizeDefault: number;
  btcProviderPipSizes: Record<string, number>;
  dataDelayedMs: number;
  dataDisconnectedMs: number;
  /** Backend-only API credentials — never serialize to clients */
  credentials: {
    twelveDataApiKey: string;
    finnhubApiKey: string;
    oandaApiKey: string;
    oandaEnv: 'practice' | 'live';
  };
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativePct(raw: string | undefined, fallback: number, max = 100): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback;
}

function parseProviderPipMap(raw: string | undefined): Record<string, number> {
  const defaults: Record<string, number> = {
    coinbase: 10.0,
    binance: 10.0,
    kraken: 10.0,
    bybit: 10.0,
    twelvedata: 10.0,
  };
  if (!raw) return defaults;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) defaults[k.toLowerCase()] = n;
    }
  } catch {
    // ignore malformed override JSON, retain defaults
  }
  return defaults;
}

export function loadConfig(): AppConfig {
  const isVercel = Boolean(process.env.VERCEL);
  const defaultDb = isVercel
    ? path.join(os.tmpdir(), 'terminal.db')
    : path.join(projectRoot, 'backend', 'data', 'terminal.db');
  const rawDb = process.env.DB_PATH?.trim();
  const dbPath = rawDb
    ? path.isAbsolute(rawDb)
      ? rawDb
      : path.resolve(projectRoot, 'backend', rawDb)
    : defaultDb;

  const initialBalance = parsePositiveNumber(process.env.PAPER_INITIAL_BALANCE, 100_000);
  const riskPerTrade = Math.min(parsePositiveNumber(process.env.PAPER_RISK_PER_TRADE_PCT, 1.0), 2.0);
  const maxRiskPct = Math.min(parsePositiveNumber(process.env.PAPER_MAX_RISK_PCT, 2.0), 5.0);
  const maxRiskUsd = parsePositiveNumber(
    process.env.PAPER_MAX_RISK_USD,
    Math.round(initialBalance * (Math.min(riskPerTrade, maxRiskPct) / 100))
  );
  const maxDailyLossUsd = parsePositiveNumber(
    process.env.PAPER_MAX_DAILY_LOSS_USD,
    Math.round(initialBalance * 0.03)
  );
  const maxDrawdownPct = parsePositiveNumber(process.env.PAPER_MAX_DRAWDOWN_PCT, 10.0);

  let tp1ClosePct = parseNonNegativePct(process.env.PAPER_TP1_CLOSE_PCT, 40, 80);
  let tp2ClosePct = parseNonNegativePct(process.env.PAPER_TP2_CLOSE_PCT, 35, 80);
  if (tp1ClosePct + tp2ClosePct >= 100) {
    tp1ClosePct = 40;
    tp2ClosePct = 35;
  }

  return {
    port: Math.floor(parsePositiveNumber(process.env.PORT, 4000)),
    nodeEnv: process.env.NODE_ENV?.trim() || 'development',
    dbPath,
    paperInitialBalanceUsd: initialBalance,
    paperRiskPerTradePct: Math.min(riskPerTrade, maxRiskPct),
    paperMaxRiskPct: maxRiskPct,
    paperMaxRiskUsd: maxRiskUsd,
    paperMaxDailyLossUsd: maxDailyLossUsd,
    paperMaxDrawdownPct: maxDrawdownPct,
    paperTp1ClosePct: tp1ClosePct,
    paperTp2ClosePct: tp2ClosePct,
    defaultSlPips: Math.round(parsePositiveNumber(process.env.PAPER_SL_PIPS, 150)),
    defaultTp1Pips: Math.round(parsePositiveNumber(process.env.PAPER_TP1_PIPS, 200)),
    defaultTp2Pips: Math.round(parsePositiveNumber(process.env.PAPER_TP2_PIPS, 300)),
    defaultTp3Pips: Math.round(parsePositiveNumber(process.env.PAPER_TP3_PIPS, 500)),
    xauPipSize: parsePositiveNumber(process.env.XAUUSD_PIP_SIZE, 0.1),
    btcPipSizeDefault: parsePositiveNumber(process.env.BTCUSD_PIP_SIZE, 10.0),
    btcProviderPipSizes: parseProviderPipMap(process.env.BTCUSD_PROVIDER_PIP_MAP),
    dataDelayedMs: parsePositiveNumber(process.env.DATA_DELAYED_MS, 18_000),
    dataDisconnectedMs: parsePositiveNumber(process.env.DATA_DISCONNECTED_MS, 45_000),
    credentials: {
      twelveDataApiKey: process.env.TWELVEDATA_API_KEY?.trim() || '',
      finnhubApiKey: process.env.FINNHUB_API_KEY?.trim() || '',
      oandaApiKey: process.env.OANDA_API_KEY?.trim() || '',
      oandaEnv: process.env.OANDA_ENV?.trim() === 'live' ? 'live' : 'practice',
    },
  };
}

export const config: AppConfig = loadConfig();

/**
 * Resolves instrument-specific pip convention.
 * - XAUUSD: configured $0.10 per pip with $0.01 price precision.
 * - BTCUSD: configurable per active provider and instrument specification.
 */
export function getInstrumentPipSpec(
  symbol: AssetSymbol,
  providerName = '',
  customPipOverride?: number
): InstrumentPipSpec {
  if (symbol === 'XAUUSD') {
    const pipSize = customPipOverride && customPipOverride > 0 ? customPipOverride : config.xauPipSize;
    return {
      symbol: 'XAUUSD',
      pipSize,
      pointSize: 0.01,
      pricePrecision: 2,
      providerRule: `$${pipSize.toFixed(2)}/pip · $0.01/pt ($0.01 precision)`,
    };
  }

  const lower = providerName.toLowerCase();
  const matchedKey = Object.keys(config.btcProviderPipSizes).find((k) => lower.includes(k));
  const pipSize =
    customPipOverride && customPipOverride > 0
      ? customPipOverride
      : matchedKey
        ? config.btcProviderPipSizes[matchedKey]
        : config.btcPipSizeDefault;

  return {
    symbol: 'BTCUSD',
    pipSize,
    pointSize: 1.0,
    pricePrecision: 2,
    providerRule: `$${pipSize.toFixed(2)}/pip · $1.00/pt (${matchedKey ? `${matchedKey} spec` : 'configured spec'})`,
  };
}

export function getSafeCredentialFlags(): {
  twelveDataConfigured: boolean;
  finnhubConfigured: boolean;
  oandaConfigured: boolean;
} {
  return {
    twelveDataConfigured: config.credentials.twelveDataApiKey.length > 0,
    finnhubConfigured: config.credentials.finnhubApiKey.length > 0,
    oandaConfigured: config.credentials.oandaApiKey.length > 0,
  };
}
