import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { TIMEFRAME_MS, type PaperTrade, type Timeframe } from '../../../shared/types';

class TradeZonesRenderer implements IPrimitivePaneRenderer {
  constructor(
    private readonly series: ISeriesApi<SeriesType, Time>,
    private readonly chart: IChartApi,
    private readonly trade: PaperTrade,
    private readonly timeframe: Timeframe
  ) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const t = this.trade;
    const yEntry = this.series.priceToCoordinate(t.entryPrice);
    const ySl = this.series.priceToCoordinate(t.stopLoss);
    const yTp3 = this.series.priceToCoordinate(t.tp3);

    if (yEntry === null || ySl === null || yTp3 === null) return;

    const tfMs = TIMEFRAME_MS[this.timeframe];
    const snappedSec = Math.floor((Math.floor(t.openedAt / tfMs) * tfMs) / 1000) as Time;
    const xStartRaw = this.chart.timeScale().timeToCoordinate(snappedSec);

    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const startX =
        xStartRaw !== null
          ? Math.max(0, Math.min(xStartRaw, mediaSize.width - 48))
          : 0;
      const width = Math.max(40, mediaSize.width - startX);

      // 1. Risk Zone (Entry -> Stop Loss): clean Red
      const riskTop = Math.min(yEntry, ySl);
      const riskHeight = Math.max(2, Math.abs(ySl - yEntry));
      context.fillStyle = 'rgba(239, 68, 68, 0.22)';
      context.fillRect(startX, riskTop, width, riskHeight);

      // 2. Reward Zone (Entry -> TP3): clean Green
      const rewardTop = Math.min(yEntry, yTp3);
      const rewardHeight = Math.max(2, Math.abs(yTp3 - yEntry));
      context.fillStyle = 'rgba(16, 185, 129, 0.20)';
      context.fillRect(startX, rewardTop, width, rewardHeight);
    });
  }
}

class TradeZonesPaneView implements IPrimitivePaneView {
  constructor(private readonly primitive: TradeZonesPrimitive) {}

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.primitive.createRenderer();
  }
}

export class TradeZonesPrimitive implements ISeriesPrimitive<Time> {
  private trade: PaperTrade | null = null;
  private timeframe: Timeframe = '15m';
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private chart: IChartApi | null = null;
  private requestUpdate?: () => void;
  private readonly view = new TradeZonesPaneView(this);

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = undefined;
  }

  setTrade(trade: PaperTrade | null, timeframe: Timeframe): void {
    this.trade = trade;
    this.timeframe = timeframe;
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  createRenderer(): IPrimitivePaneRenderer | null {
    if (!this.series || !this.chart || !this.trade) return null;
    return new TradeZonesRenderer(this.series, this.chart, this.trade, this.timeframe);
  }
}
