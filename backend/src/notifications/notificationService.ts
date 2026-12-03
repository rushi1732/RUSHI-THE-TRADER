import type {
  AssetSymbol,
  NotificationItem,
  PaperTrade,
  TradeMilestoneEvent,
} from '../../../shared/types.js';
import type { TerminalDatabase } from '../db/database.js';

export type NotificationSink = (item: NotificationItem) => void;

export class NotificationService {
  private readonly sinks: NotificationSink[] = [];

  constructor(private readonly db: TerminalDatabase) {}

  subscribe(sink: NotificationSink): () => void {
    this.sinks.push(sink);
    return () => {
      const idx = this.sinks.indexOf(sink);
      if (idx >= 0) this.sinks.splice(idx, 1);
    };
  }

  private dispatch(item: NotificationItem): boolean {
    const inserted = this.db.recordNotificationIfNew(item);
    if (!inserted) return false;
    for (const sink of this.sinks) {
      try {
        sink(item);
      } catch {
        // isolate subscriber errors
      }
    }
    return true;
  }

  notifyTradeEvent(trade: PaperTrade, eventType: TradeMilestoneEvent['eventType'], price: number): boolean {
    const assetName = trade.symbol === 'XAUUSD' ? 'Gold' : 'Bitcoin';
    const priceFmt = price.toFixed(2);
    const dedupKey = `${trade.id}:${eventType}`;
    const timestamp = Date.now();

    const copyMap: Record<
      Exclude<TradeMilestoneEvent['eventType'], 'DATA_DISCONNECTED'>,
      { title: string; message: string; voiceText: string }
    > = {
      ENTRY_CONFIRMED: {
        title: `${trade.symbol} ${trade.side} Paper Entry Confirmed`,
        message: `Trade ${trade.id} opened ${trade.side} at ${priceFmt} (SL ${trade.stopLoss.toFixed(
          2
        )}, TP1 ${trade.tp1.toFixed(2)}, TP2 ${trade.tp2.toFixed(2)}, TP3 ${trade.tp3.toFixed(2)}).`,
        voiceText: `Attention. ${assetName} ${trade.side.toLowerCase()} paper entry confirmed at ${priceFmt}.`,
      },
      TP1_HIT: {
        title: `${trade.symbol} Take Profit 1 Reached`,
        message: `Trade ${trade.id} reached TP1 at ${priceFmt}. Trade remains active for TP2/TP3.`,
        voiceText: `${assetName} take profit one reached at ${priceFmt}. Position remains open.`,
      },
      TP2_HIT: {
        title: `${trade.symbol} Take Profit 2 Reached`,
        message: `Trade ${trade.id} reached TP2 at ${priceFmt}. Runner targeting TP3.`,
        voiceText: `${assetName} take profit two reached at ${priceFmt}. Targeting final objective.`,
      },
      TP3_HIT: {
        title: `${trade.symbol} Take Profit 3 Hit — Trade Closed`,
        message: `Trade ${trade.id} hit TP3 at ${priceFmt} and closed with ${trade.realizedPnlUsd >= 0 ? '+' : ''}$${trade.realizedPnlUsd.toFixed(2)} (${trade.rMultiple.toFixed(2)}R).`,
        voiceText: `${assetName} take profit three reached at ${priceFmt}. Trade closed in profit.`,
      },
      SL_HIT: {
        title: `${trade.symbol} Stop Loss Hit — Trade Closed`,
        message: `Trade ${trade.id} hit stop loss at ${priceFmt} and closed (${trade.realizedPnlUsd >= 0 ? '+' : ''}$${trade.realizedPnlUsd.toFixed(2)}).`,
        voiceText: `${assetName} stop loss triggered at ${priceFmt}. Trade closed.`,
      },
      CLOSED: {
        title: `${trade.symbol} Paper Trade Closed`,
        message: `Trade ${trade.id} closed at ${priceFmt}. Realized P&L: $${trade.realizedPnlUsd.toFixed(2)}.`,
        voiceText: `${assetName} paper trade closed at ${priceFmt}.`,
      },
    };

    if (eventType === 'DATA_DISCONNECTED') return false;
    const copy = copyMap[eventType];
    return this.dispatch({
      dedupKey,
      symbol: trade.symbol,
      eventType,
      title: copy.title,
      message: copy.message,
      voiceText: copy.voiceText,
      timestamp,
      tradeId: trade.id,
    });
  }

  notifyDataDisconnected(symbol: AssetSymbol, episodeId: string, reason: string): boolean {
    const assetName = symbol === 'XAUUSD' ? 'Gold' : 'Bitcoin';
    return this.dispatch({
      dedupKey: `DATA_DISCONNECTED:${symbol}:${episodeId}`,
      symbol,
      eventType: 'DATA_DISCONNECTED',
      title: `${symbol} Market Data Disconnected`,
      message: `${reason}. New entries suspended until live feed integrity is restored.`,
      voiceText: `Warning. ${assetName} market data disconnected. New entries disabled.`,
      timestamp: Date.now(),
      tradeId: null,
    });
  }
}
