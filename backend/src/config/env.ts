import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

  const riskPerTrade = Math.min(parsePositiveNumber(process.env.PAPER_RISK_PER_TRADE_PCT, 1.0), 2.0);
  const maxRisk = Math.min(parsePositiveNumber(process.env.PAPER_MAX_RISK_PCT, 2.0), 5.0);

  return {
    port: Math.floor(parsePositiveNumber(process.env.PORT, 4000)),
    nodeEnv: process.env.NODE_ENV?.trim() || 'development',
    dbPath,
    paperInitialBalanceUsd: parsePositiveNumber(process.env.PAPER_INITIAL_BALANCE, 100_000),
    paperRiskPerTradePct: Math.min(riskPerTrade, maxRisk),
    paperMaxRiskPct: maxRisk,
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
