import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AssetSymbol,
  BacktestReport,
  Candle,
  NotificationItem,
  PaperTrade,
  SystemLogItem,
  Timeframe,
  TradeMilestoneEvent,
} from '../../../shared/types.js';

export class TerminalDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string, initialBalanceUsd: number) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate(initialBalanceUsd);
  }

  private migrate(initialBalanceUsd: number): void {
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

      -- Hard database guarantee: at most ONE active (unclosed) trade per instrument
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
    `);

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
    this.db.close();
  }

  getAccountState(): { initialBalanceUsd: number; balanceUsd: number; updatedAt: number } {
    const row = this.db
      .prepare('SELECT initial_balance_usd, balance_usd, updated_at FROM account_state WHERE id = 1')
      .get() as { initial_balance_usd: number; balance_usd: number; updated_at: number };
    return {
      initialBalanceUsd: row.initial_balance_usd,
      balanceUsd: row.balance_usd,
      updatedAt: row.updated_at,
    };
  }

  updateAccountBalance(balanceUsd: number): void {
    this.db
      .prepare('UPDATE account_state SET balance_usd = ?, updated_at = ? WHERE id = 1')
      .run(balanceUsd, Date.now());
  }

  resetPaperAccount(initialBalanceUsd: number): void {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.prepare('DELETE FROM trade_events').run();
      this.db.prepare('DELETE FROM trades').run();
      this.db.prepare('DELETE FROM notifications_dedup').run();
      this.db
        .prepare('UPDATE account_state SET initial_balance_usd = ?, balance_usd = ?, updated_at = ? WHERE id = 1')
        .run(initialBalanceUsd, initialBalanceUsd, Date.now());
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  upsertCandles(candles: Candle[]): void {
    if (candles.length === 0) return;
    const stmt = this.db.prepare(`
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
    this.db.exec('BEGIN IMMEDIATE;');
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
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  getCandles(symbol: AssetSymbol, timeframe: Timeframe, limit = 500): Candle[] {
    const rows = this.db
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
    const row = this.db
      .prepare('SELECT json_payload FROM trades WHERE symbol = ? AND closed_at IS NULL LIMIT 1')
      .get(symbol) as { json_payload: string } | undefined;
    return row ? (JSON.parse(row.json_payload) as PaperTrade) : null;
  }

  insertTrade(trade: PaperTrade): void {
    this.db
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
    this.db
      .prepare(
        `UPDATE trades
         SET state = ?, closed_at = ?, realized_pnl_usd = ?, json_payload = ?
         WHERE id = ?`
      )
      .run(trade.state, trade.closedAt, trade.realizedPnlUsd, JSON.stringify(trade), trade.id);
  }

  getTradeHistory(limit = 100): PaperTrade[] {
    const rows = this.db
      .prepare('SELECT json_payload FROM trades WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT ?')
      .all(limit) as Array<{ json_payload: string }>;
    return rows.map((r) => JSON.parse(r.json_payload) as PaperTrade);
  }

  getAllTrades(limit = 500): PaperTrade[] {
    const rows = this.db
      .prepare('SELECT json_payload FROM trades ORDER BY opened_at DESC LIMIT ?')
      .all(limit) as Array<{ json_payload: string }>;
    return rows.map((r) => JSON.parse(r.json_payload) as PaperTrade);
  }

  insertTradeEvent(event: TradeMilestoneEvent): void {
    this.db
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
    return this.db
      .prepare(
        `SELECT id, trade_id as tradeId, symbol, event_type as eventType, price, realized_pnl_usd as realizedPnlUsd, timestamp, note
         FROM trade_events WHERE trade_id = ? ORDER BY timestamp ASC`
      )
      .all(tradeId) as unknown as TradeMilestoneEvent[];
  }

  recordNotificationIfNew(item: NotificationItem): boolean {
    const res = this.db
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
    return this.db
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
    const res = this.db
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
    return this.db
      .prepare('SELECT id, level, symbol, module, message, timestamp FROM system_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as SystemLogItem[];
  }

  saveBacktest(report: BacktestReport): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO backtest_runs (id, symbol, timeframe, created_at, json_payload)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(report.id, report.symbol, report.timeframe, report.createdAt, JSON.stringify(report));
  }

  getLatestBacktest(symbol: AssetSymbol): BacktestReport | null {
    const row = this.db
      .prepare('SELECT json_payload FROM backtest_runs WHERE symbol = ? ORDER BY created_at DESC LIMIT 1')
      .get(symbol) as { json_payload: string } | undefined;
    return row ? (JSON.parse(row.json_payload) as BacktestReport) : null;
  }
}
