import { Lock, ShieldCheck, Target } from 'lucide-react';
import type { AssetSymbol, PaperTrade, TradeState } from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUsd, formatUtcTime } from '../utils/format';

interface ActiveTradePanelProps {
  symbol: AssetSymbol;
  activeTrade: PaperTrade | null;
  tradeState: TradeState;
  currentPrice: number | null;
}

const PIPELINE_STATES: Array<{ state: TradeState; short: string }> = [
  { state: 'WAITING', short: 'WAIT' },
  { state: 'ANALYZING', short: 'ANALYZE' },
  { state: 'ENTRY_PENDING', short: 'PENDING' },
  { state: 'ACTIVE_TRADE', short: 'ACTIVE' },
  { state: 'TP1_HIT', short: 'TP1' },
  { state: 'TP2_HIT', short: 'TP2' },
  { state: 'CLOSED', short: 'CLOSED' },
];

export function ActiveTradePanel({
  symbol,
  activeTrade,
  tradeState,
  currentPrice,
}: ActiveTradePanelProps) {
  const totalPnl = activeTrade
    ? activeTrade.realizedPnlUsd + activeTrade.unrealizedPnlUsd
    : 0;

  return (
    <section aria-label="Active Paper Trade" className="border border-[#1c283d] bg-[#0b111d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Target className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            Active Paper Trade ({symbol})
          </h2>
        </div>

        <span
          className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold uppercase ${
            activeTrade
              ? 'border-[#d4a84f]/50 bg-[#d4a84f]/15 text-[#f0cf88]'
              : 'border-[#243451] bg-[#080d17] text-slate-400'
          }`}
        >
          <Lock className="h-3 w-3" />
          {activeTrade ? `LOCKED: ${activeTrade.state}` : `STATE: ${tradeState}`}
        </span>
      </div>

      {/* State Machine Strip */}
      <div className="grid grid-cols-7 border-b border-[#182336] bg-[#080d17] text-center text-[9px] font-semibold tracking-wider uppercase">
        {PIPELINE_STATES.map((item) => {
          const current = (activeTrade ? activeTrade.state : tradeState) === item.state;
          return (
            <div
              key={item.state}
              className={`border-r border-[#151e30] px-1 py-1.5 last:border-r-0 ${
                current ? 'bg-[#d4a84f]/20 text-[#f3d48c]' : 'text-slate-500'
              }`}
              title={item.state}
            >
              {item.short}
            </div>
          );
        })}
      </div>

      {!activeTrade ? (
        <div className="p-5 text-center">
          <ShieldCheck className="mx-auto h-6 w-6 text-slate-500" />
          <p className="mt-2 text-xs font-medium text-slate-300">
            No active paper position for {symbol}.
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Single-active-trade slot is open. Engine will only execute once full multi-timeframe confluence, entry zone, trigger, R:R, and live data checks pass.
          </p>
        </div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[#1c283d] bg-[#080d17] px-3 py-2.5">
            <div>
              <span className="font-mono-num block text-[10px] text-slate-400">{activeTrade.id}</span>
              <div className="mt-0.5 flex items-center gap-2">
                <span
                  className={`text-sm font-bold ${
                    activeTrade.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {activeTrade.side} {activeTrade.symbol}
                </span>
                <span className="font-mono-num text-xs text-slate-300">
                  {activeTrade.remainingUnits} / {activeTrade.positionUnits} units open
                </span>
              </div>
            </div>

            <div className="text-right">
              <span className="block text-[10px] uppercase text-slate-400">Total Live P&amp;L</span>
              <span
                className={`font-mono-num text-base font-bold ${
                  totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatUsd(totalPnl, true)} ({activeTrade.rMultiple.toFixed(2)}R)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">ENTRY</span>
              <span className="font-mono-num font-semibold text-[#e9c273]">
                {formatPrice(activeTrade.entryPrice, symbol)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">MARK PRICE</span>
              <span className="font-mono-num font-semibold text-white">
                {formatPrice(currentPrice, symbol)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">STOP LOSS</span>
              <span className="font-mono-num font-semibold text-rose-400">
                {formatPrice(activeTrade.stopLoss, symbol)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                TP1 {activeTrade.tp1HitAt ? '(HIT)' : '(40%)'}
              </span>
              <span className="font-mono-num font-semibold text-emerald-400">
                {formatPrice(activeTrade.tp1, symbol)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                TP2 {activeTrade.tp2HitAt ? '(HIT)' : '(35%)'}
              </span>
              <span className="font-mono-num font-semibold text-emerald-400">
                {formatPrice(activeTrade.tp2, symbol)}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">TP3 (CLOSES)</span>
              <span className="font-mono-num font-semibold text-emerald-300">
                {formatPrice(activeTrade.tp3, symbol)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-400">
            <span>Opened: {formatUtcTime(activeTrade.openedAt)}</span>
            <span>Session: {formatSessionLabel(activeTrade.activeSession)}</span>
            <span>Source: {activeTrade.priceSource}</span>
          </div>
        </div>
      )}
    </section>
  );
}
