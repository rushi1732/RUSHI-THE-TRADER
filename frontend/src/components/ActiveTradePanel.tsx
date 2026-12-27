import { Lock, ShieldCheck, Target } from 'lucide-react';
import {
  FIXED_TRADE_PIPS,
  type AssetSymbol,
  type InstrumentPipSpec,
  type PaperTrade,
  type RiskProtectionState,
  type TradeState,
} from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUsd, formatUtcTime } from '../utils/format';

interface ActiveTradePanelProps {
  symbol: AssetSymbol;
  activeTrade: PaperTrade | null;
  tradeState: TradeState;
  currentPrice: number | null;
  pipSpec?: InstrumentPipSpec;
  riskProtection?: RiskProtectionState;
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
  pipSpec,
  riskProtection,
}: ActiveTradePanelProps) {
  const totalPnl = activeTrade
    ? activeTrade.realizedPnlUsd + activeTrade.unrealizedPnlUsd
    : 0;
  const pipSize = pipSpec?.pipSize ?? (symbol === 'XAUUSD' ? 0.1 : 10.0);
  const pointSize = pipSpec?.pointSize ?? (symbol === 'XAUUSD' ? 0.01 : 1.0);
  const presetSlPips = riskProtection?.slPips ?? FIXED_TRADE_PIPS.SL;
  const presetTp1Pips = riskProtection?.tp1Pips ?? FIXED_TRADE_PIPS.TP1;
  const presetTp2Pips = riskProtection?.tp2Pips ?? FIXED_TRADE_PIPS.TP2;
  const presetTp3Pips = riskProtection?.tp3Pips ?? FIXED_TRADE_PIPS.TP3;
  const tradeSlPips = activeTrade?.slPips || presetSlPips;
  const tradeTp1Pips = activeTrade?.tp1Pips || presetTp1Pips;
  const tradeTp2Pips = activeTrade?.tp2Pips || presetTp2Pips;
  const tradeTp3Pips = activeTrade?.tp3Pips || presetTp3Pips;
  const rr1 = Number((tradeTp1Pips / Math.max(1, tradeSlPips)).toFixed(2));
  const rr2 = Number((tradeTp2Pips / Math.max(1, tradeSlPips)).toFixed(2));
  const rr3 = Number((tradeTp3Pips / Math.max(1, tradeSlPips)).toFixed(2));
  const remPct =
    activeTrade && activeTrade.positionUnits > 0
      ? Math.round((activeTrade.remainingUnits / activeTrade.positionUnits) * 100)
      : 0;
  const pipsAway = (level: number) =>
    currentPrice !== null ? `${Math.round((Math.abs(level - currentPrice) / pipSize) * 10) / 10}p` : '—';
  const entryPips =
    activeTrade && currentPrice !== null
      ? Math.round(
          ((activeTrade.side === 'BUY'
            ? currentPrice - activeTrade.entryPrice
            : activeTrade.entryPrice - currentPrice) /
            pipSize) *
            10
        ) / 10
      : null;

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
            Research Preset: SL {presetSlPips}p (${(presetSlPips * pipSize).toFixed(2)}) · TP1 +{presetTp1Pips}p ({Number((presetTp1Pips / Math.max(1, presetSlPips)).toFixed(2))}R) / TP2 +{presetTp2Pips}p ({Number((presetTp2Pips / Math.max(1, presetSlPips)).toFixed(2))}R) / TP3 +{presetTp3Pips}p ({Number((presetTp3Pips / Math.max(1, presetSlPips)).toFixed(2))}R) · 1 pip = ${pipSize.toFixed(2)} · 1 pt = ${pointSize.toFixed(2)}
          </p>
          {riskProtection && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[10px]">
              <span
                className={`border px-2 py-0.5 font-semibold ${
                  riskProtection.dailyLossLocked
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                Daily P&amp;L: {formatUsd(riskProtection.dailyRealizedPnlUsd, true)} / Cap -{formatUsd(riskProtection.maxDailyLossUsd)}
              </span>
              <span
                className={`border px-2 py-0.5 font-semibold ${
                  riskProtection.drawdownLocked
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                DD: {riskProtection.currentDrawdownPct.toFixed(2)}% / Max {riskProtection.maxDrawdownPct.toFixed(2)}%
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[#1c283d] bg-[#080d17] px-3 py-2.5">
            <div>
              <span className="font-mono-num block text-[10px] text-slate-400">
                {activeTrade.id} · 1 pip = ${pipSize.toFixed(2)}
              </span>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <span
                  className={`text-sm font-bold ${
                    activeTrade.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {activeTrade.side} {activeTrade.symbol}
                </span>
                <span className="border border-[#d4a84f]/40 bg-[#d4a84f]/10 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#f0cf88]">
                  {remPct}% REM ({activeTrade.remainingUnits}/{activeTrade.positionUnits})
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
              <span className="font-mono-num block font-semibold text-[#e9c273]">
                {formatPrice(activeTrade.entryPrice, symbol)}
              </span>
              {entryPips !== null && (
                <span
                  className={`font-mono-num text-[10px] ${
                    entryPips >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {entryPips >= 0 ? '+' : ''}
                  {entryPips} pips
                </span>
              )}
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">MARK PRICE</span>
              <span className="font-mono-num block font-semibold text-white">
                {formatPrice(currentPrice, symbol)}
              </span>
              <span className="text-[10px] text-slate-400">Status: {activeTrade.state}</span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                STOP LOSS (-{tradeSlPips}p · 1R)
              </span>
              <span className="font-mono-num block font-semibold text-rose-400">
                {formatPrice(activeTrade.stopLoss, symbol)}
              </span>
              <span className="font-mono-num text-[10px] text-slate-400">
                {pipsAway(activeTrade.stopLoss)} away
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                TP1 (+{tradeTp1Pips}p · {rr1}R) {activeTrade.tp1HitAt ? '[HIT]' : ''}
              </span>
              <span className="font-mono-num block font-semibold text-emerald-400">
                {formatPrice(activeTrade.tp1, symbol)}
              </span>
              <span className="font-mono-num text-[10px] text-slate-400">
                {activeTrade.tp1HitAt ? 'Partial Closed' : `${pipsAway(activeTrade.tp1)} away`}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                TP2 (+{tradeTp2Pips}p · {rr2}R) {activeTrade.tp2HitAt ? '[HIT]' : ''}
              </span>
              <span className="font-mono-num block font-semibold text-emerald-400">
                {formatPrice(activeTrade.tp2, symbol)}
              </span>
              <span className="font-mono-num text-[10px] text-slate-400">
                {activeTrade.tp2HitAt ? 'Partial Closed' : `${pipsAway(activeTrade.tp2)} away`}
              </span>
            </div>
            <div className="border border-[#182336] bg-[#080d17] p-2.5">
              <span className="block text-[10px] text-slate-400">
                TP3 (+{tradeTp3Pips}p · {rr3}R) {activeTrade.tp3HitAt ? '[HIT]' : '(CLOSES)'}
              </span>
              <span className="font-mono-num block font-semibold text-emerald-300">
                {formatPrice(activeTrade.tp3, symbol)}
              </span>
              <span className="font-mono-num text-[10px] text-slate-400">
                {activeTrade.tp3HitAt ? 'Full Close' : `${pipsAway(activeTrade.tp3)} away`}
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
