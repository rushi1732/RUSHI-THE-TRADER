import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import { Lock, Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  FIXED_TRADE_PIPS,
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_MS,
  type AssetSymbol,
  type Candle,
  type LiveQuote,
  type PaperTrade,
  type ProviderStatus,
  type Timeframe,
} from '../../../shared/types';
import { fetchCandles } from '../services/apiClient';
import { formatPrice } from '../utils/format';
import { TradeZonesPrimitive } from './TradeZonesPrimitive';

interface CandlestickChartPanelProps {
  symbol: AssetSymbol;
  title: string;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  quote: LiveQuote | null;
  providerStatus: ProviderStatus;
  activeTrade: PaperTrade | null;
  closedTrades: PaperTrade[];
  latestTickCandle: Candle | null;
}

function toChartCandle(c: Candle): CandlestickData<Time> {
  return {
    time: Math.floor(c.time / 1000) as Time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  };
}

export function CandlestickChartPanel({
  symbol,
  title,
  timeframe,
  onChangeTimeframe,
  quote,
  providerStatus,
  activeTrade,
  closedTrades,
  latestTickCandle,
}: CandlestickChartPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const zonePrimitiveRef = useRef<TradeZonesPrimitive | null>(null);
  const tradeLinesRef = useRef<IPriceLine[]>([]);
  const loadedTimeframeRef = useRef<Timeframe | null>(null);
  const lastSeriesTimeSecRef = useRef<number>(0);
  const activeTradeRef = useRef<PaperTrade | null>(activeTrade);
  activeTradeRef.current = activeTrade;

  const [candles, setCandles] = useState<Candle[]>([]);
  const [hoverOhlc, setHoverOhlc] = useState<Candle | null>(null);
  const [loading, setLoading] = useState(true);

  // 1. Initialize Lightweight Chart once per chart panel
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#070b13' },
        textColor: '#94a3b8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#111a2b' },
        horzLines: { color: '#111a2b' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#3b4e70', labelBackgroundColor: '#1a263b' },
        horzLine: { color: '#3b4e70', labelBackgroundColor: '#1a263b' },
      },
      rightPriceScale: {
        borderColor: '#1c283d',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: '#1c283d',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
      handleScroll: true,
      handleScale: true,
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceLineVisible: true,
      lastValueVisible: true,
      priceFormat: {
        type: 'price',
        precision: 2,
        minMove: 0.01,
      },
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        const t = activeTradeRef.current;
        if (!res || !res.priceRange || !t || t.symbol !== symbol) return res;
        const levels = [t.stopLoss, t.entryPrice, t.tp1, t.tp2, t.tp3].filter(Number.isFinite);
        if (levels.length === 0) return res;
        return {
          ...res,
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...levels),
            maxValue: Math.max(res.priceRange.maxValue, ...levels),
          },
        };
      },
    });

    const markersPlugin = createSeriesMarkers(series, []);
    const zonesPrimitive = new TradeZonesPrimitive();
    series.attachPrimitive(zonesPrimitive);

    chartRef.current = chart;
    seriesRef.current = series;
    markersRef.current = markersPlugin;
    zonePrimitiveRef.current = zonesPrimitive;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoverOhlc(null);
        return;
      }
      const bar = param.seriesData.get(series) as CandlestickData<Time> | undefined;
      if (bar) {
        setHoverOhlc({
          symbol,
          timeframe,
          time: Number(bar.time) * 1000,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: 0,
          isClosed: true,
          source: providerStatus.primarySource,
        });
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      zonePrimitiveRef.current = null;
    };
  }, [symbol]);

  // 2. Load historical candles whenever symbol or timeframe changes
  useEffect(() => {
    let active = true;
    loadedTimeframeRef.current = null;
    lastSeriesTimeSecRef.current = 0;
    setLoading(true);
    fetchCandles(symbol, timeframe, 400)
      .then((res) => {
        if (!active) return;
        // Deduplicate by timestamp and enforce strict ascending order for lightweight-charts
        const byTime = new Map<number, Candle>();
        for (const c of res.candles) byTime.set(c.time, c);
        const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
        setCandles(sorted);
        if (seriesRef.current && sorted.length > 0) {
          seriesRef.current.setData(sorted.map(toChartCandle));
          lastSeriesTimeSecRef.current = Math.floor(sorted[sorted.length - 1].time / 1000);
          loadedTimeframeRef.current = timeframe;
          chartRef.current?.timeScale().fitContent();
        }
      })
      .catch(() => {
        // Handled via providerStatus
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [symbol, timeframe]);

  // 3. Stream live candle ticks directly into chart series
  useEffect(() => {
    if (!latestTickCandle || latestTickCandle.symbol !== symbol || latestTickCandle.timeframe !== timeframe) {
      return;
    }
    if (!seriesRef.current || loadedTimeframeRef.current !== timeframe) return;
    const tickSec = Math.floor(latestTickCandle.time / 1000);
    if (tickSec < lastSeriesTimeSecRef.current) return;

    seriesRef.current.update(toChartCandle(latestTickCandle));
    lastSeriesTimeSecRef.current = tickSec;
    setCandles((prev) => {
      if (prev.length === 0) return [latestTickCandle];
      const last = prev[prev.length - 1];
      if (last.time === latestTickCandle.time) {
        return [...prev.slice(0, -1), latestTickCandle];
      }
      if (latestTickCandle.time > last.time) {
        return [...prev, latestTickCandle];
      }
      return prev;
    });
  }, [latestTickCandle, symbol, timeframe]);

  // 4. Trade Visualization: Entry, SL, TP1, TP2, TP3 price lines + Entry/Risk/Reward zones + preserved historical markers
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;

    // Clear prior price lines cleanly
    for (const line of tradeLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // ignore already removed
      }
    }
    tradeLinesRef.current = [];

    if (activeTrade && activeTrade.symbol === symbol) {
      const remPct =
        activeTrade.positionUnits > 0
          ? Math.round((activeTrade.remainingUnits / activeTrade.positionUnits) * 100)
          : 0;
      const tradeSlPips = activeTrade.slPips || FIXED_TRADE_PIPS.SL;
      const tradeTp1Pips = activeTrade.tp1Pips || tradeSlPips * 2;
      const tradeTp2Pips = activeTrade.tp2Pips || tradeSlPips * 3;
      const tradeTp3Pips = activeTrade.tp3Pips || tradeSlPips * 4;
      const lines: Array<{ price: number; color: string; title: string; style: LineStyle; width: 1 | 2 }> = [
        {
          price: activeTrade.entryPrice,
          color: '#d4a84f',
          title: `ENTRY ${formatPrice(activeTrade.entryPrice, symbol)} (${remPct}% rem)`,
          style: LineStyle.Solid,
          width: 2,
        },
        {
          price: activeTrade.stopLoss,
          color: '#ef4444',
          title: `STOP LOSS - ${tradeSlPips} PIPS ${formatPrice(activeTrade.stopLoss, symbol)}`,
          style: LineStyle.Dashed,
          width: 2,
        },
        {
          price: activeTrade.tp1,
          color: activeTrade.tp1HitAt ? '#34d399' : '#10b981',
          title: `TP1 +${tradeTp1Pips} PIPS${activeTrade.tp1HitAt ? ' [HIT]' : ''} ${formatPrice(activeTrade.tp1, symbol)}`,
          style: LineStyle.Dotted,
          width: 1,
        },
        {
          price: activeTrade.tp2,
          color: activeTrade.tp2HitAt ? '#34d399' : '#10b981',
          title: `TP2 +${tradeTp2Pips} PIPS${activeTrade.tp2HitAt ? ' [HIT]' : ''} ${formatPrice(activeTrade.tp2, symbol)}`,
          style: LineStyle.Dotted,
          width: 1,
        },
        {
          price: activeTrade.tp3,
          color: '#10b981',
          title: `TP3 +${tradeTp3Pips} PIPS${activeTrade.tp3HitAt ? ' [HIT]' : ''} ${formatPrice(activeTrade.tp3, symbol)}`,
          style: LineStyle.Dashed,
          width: 2,
        },
      ];

      for (const spec of lines) {
        const pl = series.createPriceLine({
          price: spec.price,
          color: spec.color,
          lineWidth: spec.width,
          lineStyle: spec.style,
          axisLabelVisible: true,
          title: spec.title,
        });
        tradeLinesRef.current.push(pl);
      }
      zonePrimitiveRef.current?.setTrade(activeTrade, timeframe);
      chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
    } else {
      zonePrimitiveRef.current?.setTrade(null, timeframe);
    }

    // Preserved closed trade markers (concise, non-cluttered: entry + exit snapped to candle boundary)
    if (markersRef.current && candles.length > 0) {
      const tfMs = TIMEFRAME_MS[timeframe];
      const snapSec = (ms: number) => Math.floor((Math.floor(ms / tfMs) * tfMs) / 1000) as Time;
      const minTimeSec = Math.floor(candles[0].time / 1000);
      const markers: SeriesMarker<Time>[] = [];
      const assetClosed = closedTrades
        .filter((t) => t.symbol === symbol && Math.floor(t.openedAt / 1000) >= minTimeSec)
        .slice(0, 12);

      for (const t of assetClosed) {
        markers.push({
          time: snapSec(t.openedAt),
          position: t.side === 'BUY' ? 'belowBar' : 'aboveBar',
          color: t.side === 'BUY' ? '#10b981' : '#ef4444',
          shape: t.side === 'BUY' ? 'arrowUp' : 'arrowDown',
          text: `${t.side} @ ${formatPrice(t.entryPrice, symbol)}`,
        });
        if (t.closedAt && t.exitPrice !== null) {
          markers.push({
            time: snapSec(t.closedAt),
            position: t.exitReason === 'TP3_HIT' ? 'aboveBar' : 'belowBar',
            color: t.exitReason === 'TP3_HIT' ? '#34d399' : '#f87171',
            shape: 'circle',
            text: `${t.exitReason === 'TP3_HIT' ? 'TP3' : 'SL'} @ ${formatPrice(t.exitPrice, symbol)}`,
          });
        }
      }

      markers.sort((a, b) => Number(a.time) - Number(b.time));
      markersRef.current.setMarkers(markers);
    }
  }, [activeTrade, closedTrades, candles, symbol, timeframe]);

  const latestBar = hoverOhlc || candles[candles.length - 1] || null;
  const markPrice = quote?.mid ?? latestBar?.close ?? activeTrade?.entryPrice ?? null;
  const pipSize = providerStatus.pipSpec.pipSize || (symbol === 'XAUUSD' ? 0.1 : 10.0);
  const tradeSlPips = activeTrade?.slPips || FIXED_TRADE_PIPS.SL;
  const tradeTp1Pips = activeTrade?.tp1Pips || tradeSlPips * 2;
  const tradeTp2Pips = activeTrade?.tp2Pips || tradeSlPips * 3;
  const tradeTp3Pips = activeTrade?.tp3Pips || tradeSlPips * 4;
  const remPct =
    activeTrade && activeTrade.positionUnits > 0
      ? Math.round((activeTrade.remainingUnits / activeTrade.positionUnits) * 100)
      : 0;
  const livePipsFromEntry =
    activeTrade && markPrice !== null
      ? Math.round(
          ((activeTrade.side === 'BUY' ? markPrice - activeTrade.entryPrice : activeTrade.entryPrice - markPrice) /
            pipSize) *
            10
        ) / 10
      : null;
  const livePipsToLevel = (targetPrice: number): number | null => {
    if (markPrice === null) return null;
    return Math.round((Math.abs(targetPrice - markPrice) / pipSize) * 10) / 10;
  };

  return (
    <section
      aria-label={`${title} Chart`}
      className="flex flex-col border border-[#1c283d] bg-[#0b111d]"
    >
      {/* Chart Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-3 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold tracking-wider text-[#e9c273] uppercase">{symbol}</span>
            <span className="text-xs font-medium text-slate-300">{title}</span>
          </div>

          {latestBar && (
            <div className="font-mono-num hidden items-center gap-2.5 text-[11px] text-slate-400 xl:flex">
              <span>O <strong className="text-slate-200">{formatPrice(latestBar.open, symbol)}</strong></span>
              <span>H <strong className="text-emerald-400">{formatPrice(latestBar.high, symbol)}</strong></span>
              <span>L <strong className="text-rose-400">{formatPrice(latestBar.low, symbol)}</strong></span>
              <span>C <strong className="text-white">{formatPrice(latestBar.close, symbol)}</strong></span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex border border-[#1c283d] bg-[#070b13] p-0.5" role="group" aria-label={`${symbol} Timeframes`}>
            {SUPPORTED_TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onChangeTimeframe(tf)}
                className={`px-2 py-1 text-[11px] font-semibold uppercase transition-colors ${
                  timeframe === tf
                    ? 'bg-[#d4a84f] text-[#060910]'
                    : 'text-slate-400 hover:bg-[#131d31] hover:text-slate-100'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => chartRef.current?.timeScale().fitContent()}
            title="Fit visible candles"
            className="border border-[#1c283d] bg-[#070b13] p-1.5 text-slate-400 hover:border-[#334669] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Active Trade Levels Legend Strip */}
      {activeTrade && activeTrade.symbol === symbol && (
        <div className="font-mono-num flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[#182336] bg-[#080d17] px-3 py-2 text-[11px]">
          <span className="inline-flex items-center gap-1 border border-[#d4a84f]/50 bg-[#d4a84f]/15 px-1.5 py-0.5 font-semibold text-[#f3d48c]">
            <Lock className="h-3 w-3" />
            LOCKED UNTIL SL OR TP3 · {activeTrade.side} ({activeTrade.state}) · {remPct}% REM
          </span>
          <span className="text-slate-300">
            ENTRY {formatPrice(activeTrade.entryPrice, symbol)}
            {livePipsFromEntry !== null && (
              <span className={livePipsFromEntry >= 0 ? ' text-emerald-400' : ' text-rose-400'}>
                {' '}({livePipsFromEntry >= 0 ? '+' : ''}{livePipsFromEntry}p)
              </span>
            )}
          </span>
          <span className="text-rose-400">
            STOP LOSS - {tradeSlPips} PIPS {formatPrice(activeTrade.stopLoss, symbol)}
            {livePipsToLevel(activeTrade.stopLoss) !== null && ` (${livePipsToLevel(activeTrade.stopLoss)}p away)`}
          </span>
          <span className={activeTrade.tp1HitAt ? 'font-semibold text-emerald-300' : 'text-emerald-400'}>
            TP1 +{tradeTp1Pips} PIPS {formatPrice(activeTrade.tp1, symbol)}
            {activeTrade.tp1HitAt
              ? ' [HIT]'
              : livePipsToLevel(activeTrade.tp1) !== null
                ? ` (${livePipsToLevel(activeTrade.tp1)}p away)`
                : ''}
          </span>
          <span className={activeTrade.tp2HitAt ? 'font-semibold text-emerald-300' : 'text-emerald-400'}>
            TP2 +{tradeTp2Pips} PIPS {formatPrice(activeTrade.tp2, symbol)}
            {activeTrade.tp2HitAt
              ? ' [HIT]'
              : livePipsToLevel(activeTrade.tp2) !== null
                ? ` (${livePipsToLevel(activeTrade.tp2)}p away)`
                : ''}
          </span>
          <span className={activeTrade.tp3HitAt ? 'font-semibold text-emerald-300' : 'text-emerald-300'}>
            TP3 +{tradeTp3Pips} PIPS {formatPrice(activeTrade.tp3, symbol)}
            {activeTrade.tp3HitAt
              ? ' [HIT]'
              : livePipsToLevel(activeTrade.tp3) !== null
                ? ` (${livePipsToLevel(activeTrade.tp3)}p away)`
                : ''}
          </span>
        </div>
      )}

      {/* Lightweight Charts Canvas */}
      <div className="relative h-[380px] w-full sm:h-[440px]">
        <div ref={containerRef} className="h-full w-full" />
        {loading && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#070b13]/70 text-xs text-slate-300">
            Loading {symbol} {timeframe} historical OHLCV...
          </div>
        )}
        {!providerStatus.entryAllowed && (
          <div className="pointer-events-none absolute top-2 left-2 border border-rose-500/40 bg-rose-950/85 px-2.5 py-1 text-[11px] font-semibold text-rose-200">
            {providerStatus.health === 'DELAYED' ? 'DATA DELAYED' : 'DATA DISCONNECTED'} — Entries Locked
          </div>
        )}
        {quote && (
          <div className="pointer-events-none absolute bottom-2 left-2 bg-[#070b13]/85 px-2 py-0.5 text-[10px] text-slate-400">
            Source: {quote.source} · {quote.transport}
          </div>
        )}
      </div>
    </section>
  );
}
