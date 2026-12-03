import crypto from 'node:crypto';
import {
  SUPPORTED_ASSETS,
  type AssetSymbol,
  type ConfluenceSignal,
  type PaperAnalytics,
  type PaperTrade,
  type SessionPerformanceRow,
  type StrategyId,
  type StrategyPerformanceRow,
  type TradeMilestoneEvent,
  type TradeState,
  type TradingSessionName,
} from '../../../shared/types.js';
import type { TerminalDatabase } from '../db/database.js';
import type { NotificationService } from '../notifications/notificationService.js';

export interface PriceBarUpdate {
  open: number;
  high: number;
  low: number;
  close: number;
  timestamp: number;
}

export interface TradeMutationHooks {
  onTradeUpdated: (trade: PaperTrade, event?: TradeMilestoneEvent) => void;
  onTradeClosed: (trade: PaperTrade, event: TradeMilestoneEvent) => void;
}

function roundUsd(val: number): number {
  return Math.round(val * 100) / 100;
}

function roundUnits(val: number, symbol: AssetSymbol): number {
  const factor = symbol === 'BTCUSD' ? 10_000 : 100;
  return Math.round(val * factor) / factor;
}

export class PaperTradeEngine {
  private readonly activeTrades: Record<AssetSymbol, PaperTrade | null>;
  private readonly tradeStates: Record<AssetSymbol, TradeState>;
  private readonly lastSignalBarBySymbol: Record<AssetSymbol, number | null>;

  constructor(
    private readonly db: TerminalDatabase,
    private readonly notifications: NotificationService,
    private readonly hooks: TradeMutationHooks
  ) {
    this.activeTrades = {
      XAUUSD: this.db.getActiveTrade('XAUUSD'),
      BTCUSD: this.db.getActiveTrade('BTCUSD'),
    };
    this.tradeStates = {
      XAUUSD: this.activeTrades.XAUUSD ? this.activeTrades.XAUUSD.state : 'WAITING',
      BTCUSD: this.activeTrades.BTCUSD ? this.activeTrades.BTCUSD.state : 'WAITING',
    };
    this.lastSignalBarBySymbol = {
      XAUUSD: this.activeTrades.XAUUSD ? this.activeTrades.XAUUSD.signalTime : null,
      BTCUSD: this.activeTrades.BTCUSD ? this.activeTrades.BTCUSD.signalTime : null,
    };

    for (const sym of SUPPORTED_ASSETS) {
      if (this.activeTrades[sym]) {
        this.db.insertLog(
          'INFO',
          sym,
          'PaperTradeEngine',
          `Recovered persisted active trade ${this.activeTrades[sym]!.id} (${this.activeTrades[sym]!.state})`
        );
      }
    }
  }

  getActiveTrade(symbol: AssetSymbol): PaperTrade | null {
    return this.activeTrades[symbol] ? { ...this.activeTrades[symbol]! } : null;
  }

  getTradeState(symbol: AssetSymbol): TradeState {
    const active = this.activeTrades[symbol];
    return active ? active.state : this.tradeStates[symbol];
  }

  getLastSignalBarTime(symbol: AssetSymbol): number | null {
    return this.lastSignalBarBySymbol[symbol];
  }

  setAnalyzingState(symbol: AssetSymbol, state: 'WAITING' | 'ANALYZING' | 'ENTRY_PENDING'): void {
    if (!this.activeTrades[symbol]) {
      this.tradeStates[symbol] = state;
    }
  }

  resetAccount(initialBalanceUsd: number): void {
    this.db.resetPaperAccount(initialBalanceUsd);
    for (const sym of SUPPORTED_ASSETS) {
      this.activeTrades[sym] = null;
      this.tradeStates[sym] = 'WAITING';
      this.lastSignalBarBySymbol[sym] = null;
    }
    this.db.insertLog('INFO', 'SYSTEM', 'PaperTradeEngine', `Paper account reset to $${initialBalanceUsd.toFixed(2)}`);
  }

  /**
   * Strict single-active-trade entry point.
   * Refuses to create a trade if ANY active trade exists for the instrument,
   * if the signal is WAITING/unconfirmed, or if the signal bar was already traded.
   */
  tryOpenTradeFromSignal(symbol: AssetSymbol, signal: ConfluenceSignal, currentExecutionPrice: number): PaperTrade | null {
    // 1. Strict Single-Active-Trade Lock (in-memory + DB double check)
    if (this.activeTrades[symbol] !== null || this.db.getActiveTrade(symbol) !== null) {
      return null;
    }

    // 2. Must be confirmed BUY or SELL with real entry, SL, TP1, TP2, TP3
    if (
      signal.action === 'WAITING' ||
      signal.entryPrice === null ||
      signal.stopLoss === null ||
      signal.tp1 === null ||
      signal.tp2 === null ||
      signal.tp3 === null ||
      signal.positionUnits === null ||
      signal.riskAmountUsd === null
    ) {
      this.tradeStates[symbol] = signal.direction === 'NEUTRAL' ? 'WAITING' : 'ANALYZING';
      return null;
    }

    // 3. Duplicate bar prevention
    if (
      this.lastSignalBarBySymbol[symbol] !== null &&
      signal.signalTime <= this.lastSignalBarBySymbol[symbol]!
    ) {
      return null;
    }

    // 4. Unified instrument pricing: use live market execution price at entry moment
    const entryPrice = Number.isFinite(currentExecutionPrice) && currentExecutionPrice > 0
      ? currentExecutionPrice
      : signal.entryPrice;

    // Validate invalidation still holds relative to live execution price (and hasn't already crossed TP1 or near-SL)
    const plannedDist = Math.abs(signal.entryPrice - signal.stopLoss);
    const execDist = Math.abs(entryPrice - signal.stopLoss);
    if (plannedDist <= 0 || execDist < plannedDist * 0.6) return null;
    if (signal.action === 'BUY' && (entryPrice <= signal.stopLoss || entryPrice >= signal.tp1)) return null;
    if (signal.action === 'SELL' && (entryPrice >= signal.stopLoss || entryPrice <= signal.tp1)) return null;

    const safeUnits = Math.min(
      signal.positionUnits,
      roundUnits(signal.riskAmountUsd / Math.max(execDist, plannedDist), symbol)
    );
    if (safeUnits <= 0) return null;

    // Explicit ENTRY_PENDING -> ACTIVE_TRADE transition
    this.tradeStates[symbol] = 'ENTRY_PENDING';

    const tradeId = `PAPER-${symbol.slice(0, 3)}-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const now = Date.now();
    const trade: PaperTrade = {
      id: tradeId,
      symbol,
      side: signal.action,
      state: 'ACTIVE_TRADE',
      timeframe: signal.timeframe,
      entryPrice,
      entryZoneLow: signal.entryZoneLow ?? entryPrice,
      entryZoneHigh: signal.entryZoneHigh ?? entryPrice,
      stopLoss: signal.stopLoss,
      tp1: signal.tp1,
      tp2: signal.tp2,
      tp3: signal.tp3,
      riskRewardPlanned: signal.riskRewardRatio ?? 2.0,
      confluenceScore: signal.confluenceScore,
      marketStructure: signal.marketStructure,
      activeSession: signal.activeSession,
      positionUnits: safeUnits,
      remainingUnits: safeUnits,
      riskAmountUsd: signal.riskAmountUsd,
      tp1HitAt: null,
      tp1FillPrice: null,
      tp2HitAt: null,
      tp2FillPrice: null,
      tp3HitAt: null,
      tp3FillPrice: null,
      slHitAt: null,
      slFillPrice: null,
      exitPrice: null,
      exitReason: null,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      rMultiple: 0,
      openedAt: now,
      closedAt: null,
      priceSource: signal.priceSource,
      signalTime: signal.signalTime,
      strategySnapshot: signal.strategies.map((s) => ({
        id: s.id,
        name: s.name,
        direction: s.direction,
        confirmed: s.confirmed,
        weight: s.weight,
      })),
    };

    this.db.insertTrade(trade);
    this.activeTrades[symbol] = trade;
    this.tradeStates[symbol] = 'ACTIVE_TRADE';
    this.lastSignalBarBySymbol[symbol] = signal.signalTime;

    const event: TradeMilestoneEvent = {
      id: `${trade.id}:ENTRY_CONFIRMED`,
      tradeId: trade.id,
      symbol,
      eventType: 'ENTRY_CONFIRMED',
      price: entryPrice,
      realizedPnlUsd: 0,
      timestamp: now,
      note: `Paper ${trade.side} opened at ${entryPrice.toFixed(2)} | SL ${trade.stopLoss.toFixed(2)}`,
    };
    this.db.insertTradeEvent(event);
    this.db.insertLog('TRADE', symbol, 'PaperTradeEngine', event.note);
    this.notifications.notifyTradeEvent(trade, 'ENTRY_CONFIRMED', entryPrice);
    this.hooks.onTradeUpdated({ ...trade }, event);

    return { ...trade };
  }

  /**
   * Process a live tick or bar update against the active trade for `symbol`.
   * Enforces conservative gap / intra-bar ordering:
   * 1. Check gap open past SL first (fills at adverse open price).
   * 2. Check SL before TP1/TP2/TP3 if bar spans both SL and targets.
   * 3. TP1 (40% scale) and TP2 (35% scale) update the existing trade ONLY.
   * 4. TP3 (25% runner) or SL (all remaining) closes the trade.
   */
  processMarketUpdate(symbol: AssetSymbol, bar: PriceBarUpdate): PaperTrade | null {
    const trade = this.activeTrades[symbol];
    if (!trade || trade.closedAt !== null) return null;

    const isBuy = trade.side === 'BUY';
    const ts = bar.timestamp || Date.now();
    const pnlForUnits = (units: number, fillPrice: number) =>
      roundUsd((isBuy ? fillPrice - trade.entryPrice : trade.entryPrice - fillPrice) * units);

    // 1. CONSERVATIVE SL CHECK FIRST (Gap open past SL, then intra-bar SL touch)
    const gappedPastSl = isBuy ? bar.open <= trade.stopLoss : bar.open >= trade.stopLoss;
    const touchedSl = isBuy ? bar.low <= trade.stopLoss : bar.high >= trade.stopLoss;

    if (gappedPastSl || touchedSl) {
      const fillPrice = gappedPastSl ? bar.open : trade.stopLoss;
      const slPnl = pnlForUnits(trade.remainingUnits, fillPrice);
      trade.realizedPnlUsd = roundUsd(trade.realizedPnlUsd + slPnl);
      trade.unrealizedPnlUsd = 0;
      trade.remainingUnits = 0;
      trade.slHitAt = ts;
      trade.slFillPrice = fillPrice;
      trade.exitPrice = fillPrice;
      trade.exitReason = 'SL_HIT';
      trade.state = 'SL_HIT';
      trade.rMultiple = Number((trade.realizedPnlUsd / Math.max(trade.riskAmountUsd, 1e-6)).toFixed(2));
      this.db.updateTrade(trade);

      const slEvent: TradeMilestoneEvent = {
        id: `${trade.id}:SL_HIT`,
        tradeId: trade.id,
        symbol,
        eventType: 'SL_HIT',
        price: fillPrice,
        realizedPnlUsd: slPnl,
        timestamp: ts,
        note: gappedPastSl
          ? `Gap Stop Loss triggered conservatively at ${fillPrice.toFixed(2)}`
          : `Stop Loss hit at ${fillPrice.toFixed(2)}`,
      };
      this.db.insertTradeEvent(slEvent);
      this.notifications.notifyTradeEvent(trade, 'SL_HIT', fillPrice);

      return this.finalizeClosure(trade, fillPrice, ts, slEvent);
    }

    // 2. SEQUENTIAL TAKE-PROFIT CHECKS (only when SL was NOT touched)
    let latestEvent: TradeMilestoneEvent | undefined;
    const tp1Hit = isBuy ? bar.high >= trade.tp1 : bar.low <= trade.tp1;
    const tp2Hit = isBuy ? bar.high >= trade.tp2 : bar.low <= trade.tp2;
    const tp3Hit = isBuy ? bar.high >= trade.tp3 : bar.low <= trade.tp3;

    if (tp1Hit && trade.tp1HitAt === null) {
      const tranche1 = Math.min(trade.remainingUnits, roundUnits(trade.positionUnits * 0.4, symbol));
      const pnl1 = pnlForUnits(tranche1, trade.tp1);
      trade.realizedPnlUsd = roundUsd(trade.realizedPnlUsd + pnl1);
      trade.remainingUnits = roundUnits(Math.max(0, trade.remainingUnits - tranche1), symbol);
      trade.tp1HitAt = ts;
      trade.tp1FillPrice = trade.tp1;
      trade.state = 'TP1_HIT';
      trade.rMultiple = Number((trade.realizedPnlUsd / Math.max(trade.riskAmountUsd, 1e-6)).toFixed(2));

      latestEvent = {
        id: `${trade.id}:TP1_HIT`,
        tradeId: trade.id,
        symbol,
        eventType: 'TP1_HIT',
        price: trade.tp1,
        realizedPnlUsd: pnl1,
        timestamp: ts,
        note: `TP1 hit at ${trade.tp1.toFixed(2)} (+$${pnl1.toFixed(2)}, 40% scaled; trade stays active)`,
      };
      this.db.insertTradeEvent(latestEvent);
      this.db.insertLog('TRADE', symbol, 'PaperTradeEngine', latestEvent.note);
      this.notifications.notifyTradeEvent(trade, 'TP1_HIT', trade.tp1);
    }

    if (tp2Hit && trade.tp2HitAt === null && trade.remainingUnits > 0) {
      const tranche2 = Math.min(trade.remainingUnits, roundUnits(trade.positionUnits * 0.35, symbol));
      const pnl2 = pnlForUnits(tranche2, trade.tp2);
      trade.realizedPnlUsd = roundUsd(trade.realizedPnlUsd + pnl2);
      trade.remainingUnits = roundUnits(Math.max(0, trade.remainingUnits - tranche2), symbol);
      trade.tp2HitAt = ts;
      trade.tp2FillPrice = trade.tp2;
      trade.state = 'TP2_HIT';
      trade.rMultiple = Number((trade.realizedPnlUsd / Math.max(trade.riskAmountUsd, 1e-6)).toFixed(2));

      latestEvent = {
        id: `${trade.id}:TP2_HIT`,
        tradeId: trade.id,
        symbol,
        eventType: 'TP2_HIT',
        price: trade.tp2,
        realizedPnlUsd: pnl2,
        timestamp: ts,
        note: `TP2 hit at ${trade.tp2.toFixed(2)} (+$${pnl2.toFixed(2)}, 35% scaled; runner stays active)`,
      };
      this.db.insertTradeEvent(latestEvent);
      this.db.insertLog('TRADE', symbol, 'PaperTradeEngine', latestEvent.note);
      this.notifications.notifyTradeEvent(trade, 'TP2_HIT', trade.tp2);
    }

    if (tp3Hit && trade.tp3HitAt === null) {
      const tranche3 = trade.remainingUnits;
      const pnl3 = pnlForUnits(tranche3, trade.tp3);
      trade.realizedPnlUsd = roundUsd(trade.realizedPnlUsd + pnl3);
      trade.unrealizedPnlUsd = 0;
      trade.remainingUnits = 0;
      trade.tp3HitAt = ts;
      trade.tp3FillPrice = trade.tp3;
      trade.exitPrice = trade.tp3;
      trade.exitReason = 'TP3_HIT';
      trade.state = 'TP3_HIT';
      trade.rMultiple = Number((trade.realizedPnlUsd / Math.max(trade.riskAmountUsd, 1e-6)).toFixed(2));
      this.db.updateTrade(trade);

      const tp3Event: TradeMilestoneEvent = {
        id: `${trade.id}:TP3_HIT`,
        tradeId: trade.id,
        symbol,
        eventType: 'TP3_HIT',
        price: trade.tp3,
        realizedPnlUsd: pnl3,
        timestamp: ts,
        note: `TP3 final target reached at ${trade.tp3.toFixed(2)} (+$${pnl3.toFixed(2)})`,
      };
      this.db.insertTradeEvent(tp3Event);
      this.notifications.notifyTradeEvent(trade, 'TP3_HIT', trade.tp3);

      return this.finalizeClosure(trade, trade.tp3, ts, tp3Event);
    }

    // Update mark-to-market unrealized P&L while trade stays active
    trade.unrealizedPnlUsd = pnlForUnits(trade.remainingUnits, bar.close);
    trade.rMultiple = Number(
      ((trade.realizedPnlUsd + trade.unrealizedPnlUsd) / Math.max(trade.riskAmountUsd, 1e-6)).toFixed(2)
    );
    this.db.updateTrade(trade);
    this.tradeStates[symbol] = trade.state;

    if (latestEvent) {
      this.hooks.onTradeUpdated({ ...trade }, latestEvent);
    }

    return { ...trade };
  }

  private finalizeClosure(
    trade: PaperTrade,
    exitPrice: number,
    closedAt: number,
    triggerEvent: TradeMilestoneEvent
  ): PaperTrade {
    trade.state = 'CLOSED';
    trade.closedAt = closedAt;
    trade.exitPrice = exitPrice;
    this.db.updateTrade(trade);

    const account = this.db.getAccountState();
    const newBalance = roundUsd(account.balanceUsd + trade.realizedPnlUsd);
    this.db.updateAccountBalance(newBalance);

    const closeEvent: TradeMilestoneEvent = {
      id: `${trade.id}:CLOSED`,
      tradeId: trade.id,
      symbol: trade.symbol,
      eventType: 'CLOSED',
      price: exitPrice,
      realizedPnlUsd: trade.realizedPnlUsd,
      timestamp: closedAt,
      note: `Trade ${trade.id} closed (${trade.exitReason}) | Realized ${
        trade.realizedPnlUsd >= 0 ? '+' : ''
      }$${trade.realizedPnlUsd.toFixed(2)} (${trade.rMultiple.toFixed(2)}R)`,
    };
    this.db.insertTradeEvent(closeEvent);
    this.db.insertLog('TRADE', trade.symbol, 'PaperTradeEngine', closeEvent.note);
    this.notifications.notifyTradeEvent(trade, 'CLOSED', exitPrice);

    this.activeTrades[trade.symbol] = null;
    this.tradeStates[trade.symbol] = 'WAITING';
    this.hooks.onTradeClosed({ ...trade }, triggerEvent);
    return { ...trade };
  }

  computePaperAnalytics(): PaperAnalytics {
    const account = this.db.getAccountState();
    const closedTrades = this.db.getTradeHistory(500);

    let totalUnrealized = 0;
    for (const sym of SUPPORTED_ASSETS) {
      if (this.activeTrades[sym]) {
        totalUnrealized += this.activeTrades[sym]!.unrealizedPnlUsd;
      }
    }

    let wins = 0;
    let losses = 0;
    let grossProfit = 0;
    let grossLoss = 0;
    let sumPlannedRr = 0;
    let sumRMultiple = 0;

    // Equity curve drawdown over closed trades chronologically
    const chrono = [...closedTrades].sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
    let runningBalance = account.initialBalanceUsd;
    let peakBalance = account.initialBalanceUsd;
    let maxDrawdownUsd = 0;
    let maxDrawdownPct = 0;

    const strategyAgg = new Map<
      StrategyId,
      { name: string; trades: number; wins: number; losses: number; pnl: number; rSum: number }
    >();
    const sessionAgg = new Map<
      TradingSessionName,
      { trades: number; wins: number; pnl: number; rSum: number }
    >();

    for (const t of chrono) {
      if (t.realizedPnlUsd > 0) {
        wins += 1;
        grossProfit += t.realizedPnlUsd;
      } else {
        losses += 1;
        grossLoss += Math.abs(t.realizedPnlUsd);
      }

      sumPlannedRr += t.riskRewardPlanned;
      sumRMultiple += t.rMultiple;

      runningBalance += t.realizedPnlUsd;
      if (runningBalance > peakBalance) peakBalance = runningBalance;
      const ddUsd = peakBalance - runningBalance;
      const ddPct = peakBalance > 0 ? (ddUsd / peakBalance) * 100 : 0;
      if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
      if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

      for (const s of t.strategySnapshot) {
        if (!s.confirmed) continue;
        const aligned =
          (t.side === 'BUY' && s.direction === 'BULLISH') ||
          (t.side === 'SELL' && s.direction === 'BEARISH');
        if (!aligned) continue;
        const row = strategyAgg.get(s.id) || {
          name: s.name,
          trades: 0,
          wins: 0,
          losses: 0,
          pnl: 0,
          rSum: 0,
        };
        row.trades += 1;
        if (t.realizedPnlUsd > 0) row.wins += 1;
        else row.losses += 1;
        row.pnl += t.realizedPnlUsd;
        row.rSum += t.rMultiple;
        strategyAgg.set(s.id, row);
      }

      const sessRow = sessionAgg.get(t.activeSession) || {
        trades: 0,
        wins: 0,
        pnl: 0,
        rSum: 0,
      };
      sessRow.trades += 1;
      if (t.realizedPnlUsd > 0) sessRow.wins += 1;
      sessRow.pnl += t.realizedPnlUsd;
      sessRow.rSum += t.rMultiple;
      sessionAgg.set(t.activeSession, sessRow);
    }

    const totalTrades = closedTrades.length;
    const totalRealized = roundUsd(account.balanceUsd - account.initialBalanceUsd);
    const profitFactor =
      grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0;

    const byStrategy: StrategyPerformanceRow[] = Array.from(strategyAgg.entries()).map(([id, r]) => ({
      strategyId: id,
      strategyName: r.name,
      trades: r.trades,
      wins: r.wins,
      losses: r.losses,
      winRatePct: r.trades > 0 ? Number(((r.wins / r.trades) * 100).toFixed(1)) : 0,
      netPnlUsd: roundUsd(r.pnl),
      avgR: r.trades > 0 ? Number((r.rSum / r.trades).toFixed(2)) : 0,
    }));

    const bySession: SessionPerformanceRow[] = Array.from(sessionAgg.entries()).map(([session, r]) => ({
      session,
      trades: r.trades,
      wins: r.wins,
      winRatePct: r.trades > 0 ? Number(((r.wins / r.trades) * 100).toFixed(1)) : 0,
      netPnlUsd: roundUsd(r.pnl),
      avgR: r.trades > 0 ? Number((r.rSum / r.trades).toFixed(2)) : 0,
    }));

    return {
      mode: 'LIVE_PAPER_TRADING',
      initialBalanceUsd: account.initialBalanceUsd,
      balanceUsd: account.balanceUsd,
      equityUsd: roundUsd(account.balanceUsd + totalUnrealized),
      totalRealizedPnlUsd: totalRealized,
      totalUnrealizedPnlUsd: roundUsd(totalUnrealized),
      totalTrades,
      wins,
      losses,
      winRatePct: totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0,
      profitFactor,
      maxDrawdownUsd: roundUsd(maxDrawdownUsd),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      averageRiskReward: totalTrades > 0 ? Number((sumPlannedRr / totalTrades).toFixed(2)) : 0,
      averageRMultiple: totalTrades > 0 ? Number((sumRMultiple / totalTrades).toFixed(2)) : 0,
      byStrategy,
      bySession,
    };
  }
}
