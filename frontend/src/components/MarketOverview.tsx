import { AlertTriangle, Lock, Radio, TrendingDown, TrendingUp, WifiOff } from 'lucide-react';
import type { AssetSnapshot, AssetSymbol } from '../../../shared/types';
import { formatPrice, formatSessionLabel, formatUsd } from '../utils/format';

interface MarketOverviewProps {
  assets: Record<AssetSymbol, AssetSnapshot>;
  selectedAsset: AssetSymbol;
  onSelectAsset: (sym: AssetSymbol) => void;
}

export function MarketOverview({ assets, selectedAsset, onSelectAsset }: MarketOverviewProps) {
  return (
    <section aria-label="Market Overview" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {(['XAUUSD', 'BTCUSD'] as const).map((sym) => {
        const snap = assets[sym];
        const quote = snap.quote;
        const status = snap.providerStatus;
        const sig = snap.signal;
        const active = snap.activeTrade;
        const isSelected = selectedAsset === sym;

        const healthBadge =
          status.health === 'LIVE'
            ? { cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300', icon: Radio, label: 'LIVE' }
            : status.health === 'DELAYED'
              ? { cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300', icon: AlertTriangle, label: 'DATA DELAYED' }
              : { cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300', icon: WifiOff, label: 'DATA DISCONNECTED' };

        const HealthIcon = healthBadge.icon;

        return (
          <div
            key={sym}
            onClick={() => onSelectAsset(sym)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onSelectAsset(sym);
            }}
            className={`cursor-pointer border bg-[#0b111d] p-4 transition-colors ${
              isSelected
                ? 'border-[#d4a84f]/70 ring-1 ring-[#d4a84f]/30'
                : 'border-[#1c283d] hover:border-[#2c3f61]'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center border text-xs font-bold tracking-wider ${
                    sym === 'XAUUSD'
                      ? 'border-[#d4a84f]/50 bg-[#d4a84f]/10 text-[#e9c273]'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {sym === 'XAUUSD' ? 'XAU' : 'BTC'}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold tracking-wide text-white">
                      {sym === 'XAUUSD' ? 'GOLD / US DOLLAR (XAUUSD)' : 'BITCOIN / US DOLLAR (BTCUSD)'}
                    </h2>
                    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap border px-1.5 py-0.5 text-[10px] font-semibold ${healthBadge.cls}`}>
                      <HealthIcon className="h-3 w-3" />
                      {healthBadge.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Feed: {status.primarySource} ({status.activeTransport}) · Session: {formatSessionLabel(sig.activeSession)}
                  </p>
                </div>
              </div>

              <div className="text-left sm:text-right">
                <div className="font-mono-num text-xl font-bold tracking-tight text-white">
                  {quote ? `$${formatPrice(quote.mid, sym)}` : '—'}
                </div>
                <div className="font-mono-num text-[11px] text-slate-400">
                  Bid {quote ? formatPrice(quote.bid, sym) : '—'} / Ask {quote ? formatPrice(quote.ask, sym) : '—'} · Spd{' '}
                  {quote ? quote.spread.toFixed(2) : '—'}
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#182336] pt-3 sm:grid-cols-4">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">Signal State</span>
                <span
                  className={`mt-0.5 inline-flex items-center gap-1 text-xs font-semibold ${
                    sig.signalStatus === 'BUY'
                      ? 'text-emerald-400'
                      : sig.signalStatus === 'SELL'
                        ? 'text-rose-400'
                        : sig.signalStatus === 'CONFLICT'
                          ? 'text-amber-300'
                          : 'text-[#e9c273]'
                  }`}
                >
                  {sig.signalStatus === 'BUY' && <TrendingUp className="h-3.5 w-3.5" />}
                  {sig.signalStatus === 'SELL' && <TrendingDown className="h-3.5 w-3.5" />}
                  {sig.signalStatus === 'CONFLICT' && <AlertTriangle className="h-3.5 w-3.5" />}
                  {sig.signalStatus}
                </span>
              </div>

              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">Confluence</span>
                <span className="font-mono-num mt-0.5 block text-xs font-semibold text-slate-100">
                  {sig.confluenceScore} / 100
                </span>
              </div>

              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">Trade Lock</span>
                {active ? (
                  <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-[#e9c273]">
                    <Lock className="h-3 w-3" />
                    {active.state} ({active.side})
                  </span>
                ) : (
                  <span className="mt-0.5 block text-xs font-medium text-slate-300">
                    {snap.tradeState} · Unlocked
                  </span>
                )}
              </div>

              <div className="text-left sm:text-right">
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">Open P&amp;L</span>
                {active ? (
                  <span
                    className={`font-mono-num mt-0.5 block text-xs font-semibold ${
                      active.realizedPnlUsd + active.unrealizedPnlUsd >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {formatUsd(active.realizedPnlUsd + active.unrealizedPnlUsd, true)}
                  </span>
                ) : (
                  <span className="font-mono-num mt-0.5 block text-xs text-slate-500">$0.00</span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
