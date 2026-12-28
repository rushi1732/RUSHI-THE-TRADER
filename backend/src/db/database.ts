import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  DEFAULT_ENABLED_STRATEGIES,
  SUPPORTED_ASSETS,
  getStrategyComboKey,
  type AssetSymbol,
  type BacktestReport,
  type Candle,
  type EnabledStrategiesConfig,
  type NotificationItem,
  type PaperTrade,
  type SystemLogItem,
  type Timeframe,
  type TradeMilestoneEvent,
} from '../../../shared/types.js';

interface SqliteStatementLike {
  run: (...args: unknown[]) => { changes?: number | bigint; lastInsertRowid?: number | bigint };
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
}

interface SqliteDbLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  close: () => void;
}

const require = createRequire(import.meta.url);

function tryOpenSqlite(dbPath: string): SqliteDbLike | null {
  try {
    const mod = require('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDbLike };
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    return new mod.DatabaseSync(dbPath);
  } catch {
    return null;
  }
}

class MemoryStore {
  account: { initialBalanceUsd: number; balanceUsd: number; updatedAt: number };
  candles = new Map<string, Map<number, Candle>>();
  trades = new Map<string, PaperTrade>();
  tradeEvents = new Map<string, TradeMilestoneEvent[]>();
  notifications = new Map<string, NotificationItem>();
  logs: SystemLogItem[] = [];
  nextLogId = 1;
  backtests: BacktestReport[] = [];
  strategyConfigs: Record<AssetSymbol, EnabledStrategiesConfig> = {
    XAUUSD: { ...DEFAULT_ENABLED_STRATEGIES },
    BTCUSD: { ...DEFAULT_ENABLED_STRATEGIES },
  };

  constructor(initialBalanceUsd: number) {
    this.account = { initialBalanceUsd, balanceUsd: initialBalanceUsd, updatedAt: Date.now() };
  }
}

export class TerminalDatabase {
  private readonly db: SqliteDbLike | null;
  private readonly mem: MemoryStore | null;

  constructor(dbPath: string, initialBalanceUsd: number) {
    this.db = tryOpenSqlite(dbPath);
    if (this.db) {
      this.mem = null;
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.migrate(initialBalanceUsd);
    } else {
      this.mem = new MemoryStore(initialBalanceUsd);
    }
  }

  private migrate(initialBalanceUsd: number): void {
    if (!this.db) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS account_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        initial_balance_usd REAL NOT NULL,
        balance_usd REAL NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candles (
        symbol TEXT NOT NULL CHECK (symbol IN ('XAUUSD', 'BTCUSD')),
        timeframe TEXT NOT NULL CHECK (timeframe IN ('1m', '5m', '15m', '30m', '1h', '4h', '1d')),
        time INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL,
        is_closed INTEGER NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (symbol, timeframe, time)
      );

      CREATE INDEX IF NOT EXISTS idx_candles_lookup
        ON candles(symbol, timeframe, time DESC);

      CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL CHECK (symbol IN ('XAUUSD', 'BTCUSD')),
        side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
        state TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        realized_pnl_usd REAL NOT NULL DEFAULT 0,
        json_payload TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_trade_per_symbol
        ON trades(symbol) WHERE closed_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_trades_history
        ON trades(opened_at DESC);

      CREATE TABLE IF NOT EXISTS trade_events (
        id TEXT PRIMARY KEY,
        trade_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        event_type TEXT NOT NULL,
        price REAL NOT NULL,
        realized_pnl_usd REAL NOT NULL,
        timestamp INTEGER NOT NULL,
        note TEXT NOT NULL,
        FOREIGN KEY (trade_id) REFERENCES trades(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS notifications_dedup (
        dedup_key TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        voice_text TEXT NOT NULL,
        trade_id TEXT,
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS system_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        level TEXT NOT NULL,
        symbol TEXT NOT NULL,
        module TEXT NOT NULL,
        message TEXT NOT NULL,
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backtest_runs (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL CHECK (symbol IN ('XAUUSD', 'BTCUSD')),
        timeframe TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        json_payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategy_configs (
        symbol TEXT PRIMARY KEY CHECK (symbol IN ('XAUUSD', 'BTCUSD')),
        smc_structure INTEGER NOT NULL DEFAULT 1,
        ob_fvg INTEGER NOT NULL DEFAULT 1,
        rsi_divergence INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );
    `);

    const nowTs = Date.now();
    for (const sym of SUPPORTED_ASSETS) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO strategy_configs (symbol, smc_structure, ob_fvg, rsi_divergence, updated_at) VALUES (?, 1, 1, 1, ?)'
        )
        .run(sym, nowTs);
    }

    const row = this.db.prepare('SELECT id FROM account_state WHERE id = 1').get();
    if (!row) {
      this.db
        .prepare(
          'INSERT INTO account_state (id, initial_balance_usd, balance_usd, updated_at) VALUES (1, ?, ?, ?)'
        )
        .run(initialBalanceUsd, initialBalanceUsd, Date.now());
    }
  }

  close(): void {
    this.db?.close();
  }

  getAccountState(): { initialBalanceUsd: number; balanceUsd: number; updatedAt: number } {
    if (this.mem) return { ...this.mem.account };
    const row = this.db!
      .prepare('SELECT initial_balance_usd, balance_usd, updated_at FROM account_state WHERE id = 1')
      .get() as { initial_balance_usd: number; balance_usd: number; updated_at: number };
    return {
      initialBalanceUsd: row.initial_balance_usd,
      balanceUsd: row.balance_usd,
      updatedAt: row.updated_at,
    };
  }

  updateAccountBalance(balanceUsd: number): void {
    if (this.mem) {
      this.mem.account.balanceUsd = balanceUsd;
      this.mem.account.updatedAt = Date.now();
      return;
    }
    this.db!
      .prepare('UPDATE account_state SET balance_usd = ?, updated_at = ? WHERE id = 1')
      .run(balanceUsd, Date.now());
  }

  resetPaperAccount(initialBalanceUsd: number): void {
    if (this.mem) {
      this.mem.tradeEvents.clear();
      this.mem.trades.clear();
      this.mem.notifications.clear();
      this.mem.account = { initialBalanceUsd, balanceUsd: initialBalanceUsd, updatedAt: Date.now() };
      return;
    }
    this.db!.exec('BEGIN IMMEDIATE;');
    try {
      this.db!.prepare('DELETE FROM trade_events').run();
      this.db!.prepare('DELETE FROM trades').run();
      this.db!.prepare('DELETE FROM notifications_dedup').run();
      this.db!
        .prepare('UPDATE account_state SET initial_balance_usd = ?, balance_usd = ?, updated_at = ? WHERE id = 1')
        .run(initialBalanceUsd, initialBalanceUsd, Date.now());
      this.db!.exec('COMMIT;');
    } catch (err) {
      this.db!.exec('ROLLBACK;');
      throw err;
    }
  }

  upsertCandles(candles: Candle[]): void {
    if (candles.length === 0) return;
    if (this.mem) {
      for (const c of candles) {
        const k = `${c.symbol}:${c.timeframe}`;
        let map = this.mem.candles.get(k);
        if (!map) {
          map = new Map();
          this.mem.candles.set(k, map);
        }
        map.set(c.time, { ...c });
      }
      return;
    }
    const stmt = this.db!.prepare(`
      INSERT INTO candles (symbol, timeframe, time, open, high, low, close, volume, is_closed, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(symbol, timeframe, time) DO UPDATE SET
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        is_closed = excluded.is_closed,
        source = excluded.source
    `);
    this.db!.exec('BEGIN IMMEDIATE;');
    try {
      for (const c of candles) {
        stmt.run(
          c.symbol,
          c.timeframe,
          c.time,
          c.open,
          c.high,
          c.low,
          c.close,
          c.volume,
          c.isClosed ? 1 : 0,
          c.source
        );
      }
      this.db!.exec('COMMIT;');
    } catch (err) {
      this.db!.exec('ROLLBACK;');
      throw err;
    }
  }

  getCandles(symbol: AssetSymbol, timeframe: Timeframe, limit = 500): Candle[] {
    if (this.mem) {
      const map = this.mem.candles.get(`${symbol}:${timeframe}`);
      if (!map) return [];
      const sorted = Array.from(map.values()).sort((a, b) => a.time - b.time);
      return sorted.slice(-limit);
    }
    const rows = this.db!
      .prepare(
        `SELECT symbol, timeframe, time, open, high, low, close, volume, is_closed, source
         FROM candles
         WHERE symbol = ? AND timeframe = ?
         ORDER BY time DESC
         LIMIT ?`
      )
      .all(symbol, timeframe, limit) as Array<{
      symbol: AssetSymbol;
      timeframe: Timeframe;
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      is_closed: number;
      source: string;
    }>;

    return rows
      .reverse()
      .map((r) => ({
        symbol: r.symbol,
        timeframe: r.timeframe,
        time: r.time,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
        isClosed: r.is_closed === 1,
        source: r.source,
      }));
  }

  getActiveTrade(symbol: AssetSymbol): PaperTrade | null {
    if (this.mem) {
      for (const t of this.mem.trades.values()) {
        if (t.symbol === symbol && t.closedAt === null) return { ...t };
      }
      return null;
    }
    const row = this.db!
      .prepare('SELECT json_payload FROM trades WHERE symbol = ? AND closed_at IS NULL LIMIT 1')
      .get(symbol) as { json_payload: string } | undefined;
    return row ? (JSON.parse(row.json_payload) as PaperTrade) : null;
  }

  insertTrade(trade: PaperTrade): void {
    if (this.mem) {
      if (this.getActiveTrade(trade.symbol)) {
        throw new Error(`Active trade already exists for ${trade.symbol}`);
      }
      this.mem.trades.set(trade.id, { ...trade });
      return;
    }
    this.db!
      .prepare(
        `INSERT INTO trades (id, symbol, side, state, timeframe, opened_at, closed_at, realized_pnl_usd, json_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        trade.id,
        trade.symbol,
        trade.side,
        trade.state,
        trade.timeframe,
        trade.openedAt,
        trade.closedAt,
        trade.realizedPnlUsd,
        JSON.stringify(trade)
      );
  }

  updateTrade(trade: PaperTrade): void {
    if (this.mem) {
      this.mem.trades.set(trade.id, { ...trade });
      return;
    }
    this.db!
      .prepare(
        `UPDATE trades
         SET state = ?, closed_at = ?, realized_pnl_usd = ?, json_payload = ?
         WHERE id = ?`
      )
      .run(trade.state, trade.closedAt, trade.realizedPnlUsd, JSON.stringify(trade), trade.id);
  }

  getTradeHistory(limit = 100): PaperTrade[] {
    if (this.mem) {
      return Array.from(this.mem.trades.values())
        .filter((t) => t.closedAt !== null)
        .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
        .slice(0, limit);
    }
    const rows = this.db!
      .prepare('SELECT json_payload FROM trades WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT ?')
      .all(limit) as Array<{ json_payload: string }>;
    return rows.map((r) => JSON.parse(r.json_payload) as PaperTrade);
  }

  getAllTrades(limit = 500): PaperTrade[] {
    if (this.mem) {
      return Array.from(this.mem.trades.values())
        .sort((a, b) => b.openedAt - a.openedAt)
        .slice(0, limit);
    }
    const rows = this.db!
      .prepare('SELECT json_payload FROM trades ORDER BY opened_at DESC LIMIT ?')
      .all(limit) as Array<{ json_payload: string }>;
    return rows.map((r) => JSON.parse(r.json_payload) as PaperTrade);
  }

  insertTradeEvent(event: TradeMilestoneEvent): void {
    if (this.mem) {
      const list = this.mem.tradeEvents.get(event.tradeId) || [];
      if (!list.some((e) => e.id === event.id)) {
        list.push({ ...event });
        this.mem.tradeEvents.set(event.tradeId, list);
      }
      return;
    }
    this.db!
      .prepare(
        `INSERT OR IGNORE INTO trade_events (id, trade_id, symbol, event_type, price, realized_pnl_usd, timestamp, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.id,
        event.tradeId,
        event.symbol,
        event.eventType,
        event.price,
        event.realizedPnlUsd,
        event.timestamp,
        event.note
      );
  }

  getTradeEvents(tradeId: string): TradeMilestoneEvent[] {
    if (this.mem) {
      return [...(this.mem.tradeEvents.get(tradeId) || [])].sort((a, b) => a.timestamp - b.timestamp);
    }
    return this.db!
      .prepare(
        `SELECT id, trade_id as tradeId, symbol, event_type as eventType, price, realized_pnl_usd as realizedPnlUsd, timestamp, note
         FROM trade_events WHERE trade_id = ? ORDER BY timestamp ASC`
      )
      .all(tradeId) as unknown as TradeMilestoneEvent[];
  }

  recordNotificationIfNew(item: NotificationItem): boolean {
    if (this.mem) {
      if (this.mem.notifications.has(item.dedupKey)) return false;
      this.mem.notifications.set(item.dedupKey, { ...item });
      return true;
    }
    const res = this.db!
      .prepare(
        `INSERT OR IGNORE INTO notifications_dedup
         (dedup_key, symbol, event_type, title, message, voice_text, trade_id, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.dedupKey,
        item.symbol,
        item.eventType,
        item.title,
        item.message,
        item.voiceText,
        item.tradeId,
        item.timestamp
      );
    return Number(res.changes) > 0;
  }

  getNotifications(limit = 50): NotificationItem[] {
    if (this.mem) {
      return Array.from(this.mem.notifications.values())
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, limit);
    }
    return this.db!
      .prepare(
        `SELECT dedup_key as dedupKey, symbol, event_type as eventType, title, message, voice_text as voiceText, trade_id as tradeId, timestamp
         FROM notifications_dedup ORDER BY timestamp DESC LIMIT ?`
      )
      .all(limit) as unknown as NotificationItem[];
  }

  insertLog(
    level: SystemLogItem['level'],
    symbol: SystemLogItem['symbol'],
    module: string,
    message: string,
    timestamp = Date.now()
  ): SystemLogItem {
    if (this.mem) {
      const item: SystemLogItem = {
        id: this.mem.nextLogId++,
        level,
        symbol,
        module,
        message,
        timestamp,
      };
      this.mem.logs.unshift(item);
      if (this.mem.logs.length > 300) this.mem.logs.length = 300;
      return item;
    }
    const res = this.db!
      .prepare('INSERT INTO system_logs (level, symbol, module, message, timestamp) VALUES (?, ?, ?, ?, ?)')
      .run(level, symbol, module, message, timestamp);
    return {
      id: Number(res.lastInsertRowid),
      level,
      symbol,
      module,
      message,
      timestamp,
    };
  }

  getLogs(limit = 120): SystemLogItem[] {
    if (this.mem) return this.mem.logs.slice(0, limit);
    return this.db!
      .prepare('SELECT id, level, symbol, module, message, timestamp FROM system_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as SystemLogItem[];
  }

  saveBacktest(report: BacktestReport): void {
    if (this.mem) {
      this.mem.backtests = this.mem.backtests.filter((b) => b.id !== report.id);
      this.mem.backtests.unshift(report);
      if (this.mem.backtests.length > 60) this.mem.backtests.length = 60;
      return;
    }
    this.db!
      .prepare(
        `INSERT OR REPLACE INTO backtest_runs (id, symbol, timeframe, created_at, json_payload)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(report.id, report.symbol, report.timeframe, report.createdAt, JSON.stringify(report));
  }

  getLatestBacktest(symbol: AssetSymbol, strategyConfigKey?: string): BacktestReport | null {
    if (this.mem) {
      return (
        this.mem.backtests.find(
          (b) => b.symbol === symbol && (!strategyConfigKey || b.strategyConfigKey === strategyConfigKey)
        ) || null
      );
    }
    const rows = this.db!
      .prepare('SELECT json_payload FROM backtest_runs WHERE symbol = ? ORDER BY created_at DESC LIMIT 40')
      .all(symbol) as Array<{ json_payload: string }>;
    for (const row of rows) {
      const parsed = JSON.parse(row.json_payload) as BacktestReport;
      if (!strategyConfigKey || parsed.strategyConfigKey === strategyConfigKey) {
        return parsed;
      }
    }
    return null;
  }

  getBacktestHistory(symbol: AssetSymbol, limit = 12): BacktestReport[] {
    if (this.mem) {
      const seenCombos = new Set<string>();
      const out: BacktestReport[] = [];
      for (const b of this.mem.backtests) {
        if (b.symbol !== symbol) continue;
        const key = `${b.timeframe}:${b.strategyConfigKey || getStrategyComboKey(DEFAULT_ENABLED_STRATEGIES)}`;
        if (seenCombos.has(key)) continue;
        seenCombos.add(key);
        out.push(b);
        if (out.length >= limit) break;
      }
      return out;
    }
    const rows = this.db!
      .prepare('SELECT json_payload FROM backtest_runs WHERE symbol = ? ORDER BY created_at DESC LIMIT 50')
      .all(symbol) as Array<{ json_payload: string }>;
    const seenCombos = new Set<string>();
    const out: BacktestReport[] = [];
    for (const r of rows) {
      const b = JSON.parse(r.json_payload) as BacktestReport;
      const key = `${b.timeframe}:${b.strategyConfigKey || getStrategyComboKey(DEFAULT_ENABLED_STRATEGIES)}`;
      if (seenCombos.has(key)) continue;
      seenCombos.add(key);
      out.push(b);
      if (out.length >= limit) break;
    }
    return out;
  }

  getStrategyConfig(symbol: AssetSymbol): EnabledStrategiesConfig {
    if (this.mem) {
      return { ...this.mem.strategyConfigs[symbol] };
    }
    const row = this.db!
      .prepare(
        'SELECT smc_structure, ob_fvg, rsi_divergence FROM strategy_configs WHERE symbol = ?'
      )
      .get(symbol) as
      | { smc_structure: number; ob_fvg: number; rsi_divergence: number }
      | undefined;
    if (!row) return { ...DEFAULT_ENABLED_STRATEGIES };
    const cfg: EnabledStrategiesConfig = {
      smc_structure: row.smc_structure === 1,
      ob_fvg: row.ob_fvg === 1,
      rsi_divergence: row.rsi_divergence === 1,
    };
    if (!cfg.smc_structure && !cfg.ob_fvg && !cfg.rsi_divergence) {
      return { ...DEFAULT_ENABLED_STRATEGIES };
    }
    return cfg;
  }

  saveStrategyConfig(symbol: AssetSymbol, cfg: EnabledStrategiesConfig): EnabledStrategiesConfig {
    if (!cfg.smc_structure && !cfg.ob_fvg && !cfg.rsi_divergence) {
      throw new Error('At least one strategy must remain enabled.');
    }
    const normalized: EnabledStrategiesConfig = {
      smc_structure: Boolean(cfg.smc_structure),
      ob_fvg: Boolean(cfg.ob_fvg),
      rsi_divergence: Boolean(cfg.rsi_divergence),
    };
    if (this.mem) {
      this.mem.strategyConfigs[symbol] = normalized;
      return { ...normalized };
    }
    this.db!
      .prepare(
        `INSERT INTO strategy_configs (symbol, smc_structure, ob_fvg, rsi_divergence, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(symbol) DO UPDATE SET
           smc_structure = excluded.smc_structure,
           ob_fvg = excluded.ob_fvg,
           rsi_divergence = excluded.rsi_divergence,
           updated_at = excluded.updated_at`
      )
      .run(
        symbol,
        normalized.smc_structure ? 1 : 0,
        normalized.ob_fvg ? 1 : 0,
        normalized.rsi_divergence ? 1 : 0,
        Date.now()
      );
    return normalized;
  }
}
