import type {
  Candle,
  Direction,
  LiquidityCluster,
  StrategyOutput,
  Timeframe,
} from '../../../shared/types.js';
import { computeAtrSeries, detectConfirmedSwings, roundPrice } from './indicators.js';

/**
 * Strategy 8: Liquidity Heatmap (OHLCV-Based Estimated Clusters)
 * IMPORTANT: Explicitly labeled as OHLCV-based liquidity estimates.
 * Never presented as actual institutional order-book depth.
 */
export function analyzeLiquidityHeatmap(
  candles: Candle[],
  timeframe: Timeframe
): { output: StrategyOutput; clusters: LiquidityCluster[] } {
  const lastCandle = candles[candles.length - 1];
  const nowTs = lastCandle ? lastCandle.time : Date.now();
  const weight = 8;

  if (candles.length < 25) {
    return {
      output: {
        id: 'liquidity_heatmap',
        name: 'Liquidity Heatmap (OHLCV Est.)',
        direction: 'NEUTRAL',
        confirmed: false,
        weight,
        scoreContribution: 0,
        evidence: ['Insufficient OHLCV history for estimated liquidity clustering'],
        timeframe,
        signalTimestamp: nowTs,
        metrics: { dataBasis: 'OHLCV_ESTIMATED_NOT_ORDERBOOK', clustersDetected: 0 },
        zones: { liquidityClusters: [] },
      },
      clusters: [],
    };
  }

  const atr = computeAtrSeries(candles, 14);
  const currentAtr = Math.max(atr[atr.length - 1] || 1, 1e-6);
  const binTolerance = currentAtr * 0.3;
  const price = lastCandle.close;
  const { highs, lows } = detectConfirmedSwings(candles, 2, 2);

  interface Bucket {
    side: 'BSL' | 'SSL';
    prices: number[];
    totalVol: number;
  }

  const clusterPoints = (points: Array<{ price: number; vol: number }>, side: 'BSL' | 'SSL'): LiquidityCluster[] => {
    const buckets: Bucket[] = [];
    for (const pt of points) {
      const found = buckets.find((b) => {
        const avg = b.prices.reduce((a, x) => a + x, 0) / b.prices.length;
        return Math.abs(avg - pt.price) <= binTolerance;
      });
      if (found) {
        found.prices.push(pt.price);
        found.totalVol += pt.vol;
      } else {
        buckets.push({ side, prices: [pt.price], totalVol: pt.vol });
      }
    }

    return buckets
      .map((b) => {
        const avg = b.prices.reduce((a, x) => a + x, 0) / b.prices.length;
        const touches = b.prices.length;
        const zoneHalf = binTolerance * 0.5;
        const distanceAbs = Math.abs(avg - price);
        const distancePct = (distanceAbs / price) * 100;
        const strength = Math.min(100, Math.round(touches * 26 + Math.min(35, b.totalVol > 0 ? 20 : 12)));
        const isMagnet = strength >= 45 && distanceAbs <= currentAtr * 8;
        return {
          side,
          price: roundPrice(avg),
          zoneLow: roundPrice(avg - zoneHalf),
          zoneHigh: roundPrice(avg + zoneHalf),
          strength,
          touches,
          distanceAbs: roundPrice(distanceAbs),
          distancePct: Number(distancePct.toFixed(3)),
          label: `${side} ${touches >= 2 ? 'EQ Cluster' : 'Swing Stop Zone'} (OHLCV Est.)`,
          isMagnet,
          estimatedFromOhlcv: true as const,
        };
      })
      .filter((c) => (side === 'BSL' ? c.price > price : c.price < price))
      .sort((a, b) => a.distanceAbs - b.distanceAbs)
      .slice(0, 5);
  };

  const bslPoints = highs.map((h) => ({ price: h.price, vol: candles[h.index]?.volume || 0 }));
  const sslPoints = lows.map((l) => ({ price: l.price, vol: candles[l.index]?.volume || 0 }));

  const bslClusters = clusterPoints(bslPoints, 'BSL');
  const sslClusters = clusterPoints(sslPoints, 'SSL');
  const allClusters = [...bslClusters, ...sslClusters];

  const topBsl = bslClusters[0] || null;
  const topSsl = sslClusters[0] || null;

  // Directional magnet logic: strongest high-probability liquidity magnet within reach
  let direction: Direction = 'NEUTRAL';
  let confirmed = false;
  const evidence: string[] = [
    'Source Disclosure: Estimated from historical OHLCV swing/equal clusters (not L2 order book).',
  ];

  const bestBslMagnet = [...bslClusters].sort((a, b) => b.strength - a.strength)[0] || null;
  const bestSslMagnet = [...sslClusters].sort((a, b) => b.strength - a.strength)[0] || null;

  if (bestBslMagnet && (!bestSslMagnet || bestBslMagnet.strength > bestSslMagnet.strength + 8)) {
    direction = 'BULLISH';
    confirmed = bestBslMagnet.isMagnet;
    evidence.push(
      `Primary BSL magnet above @ ${bestBslMagnet.price} (+${bestBslMagnet.distanceAbs}, +${bestBslMagnet.distancePct}%)`
    );
  } else if (bestSslMagnet && (!bestBslMagnet || bestSslMagnet.strength > bestBslMagnet.strength + 8)) {
    direction = 'BEARISH';
    confirmed = bestSslMagnet.isMagnet;
    evidence.push(
      `Primary SSL magnet below @ ${bestSslMagnet.price} (-${bestSslMagnet.distanceAbs}, -${bestSslMagnet.distancePct}%)`
    );
  } else if (topBsl && topSsl) {
    evidence.push(
      `Balanced estimated pools: BSL @ ${topBsl.price} (+${topBsl.distancePct}%) vs SSL @ ${topSsl.price} (-${topSsl.distancePct}%)`
    );
  }

  return {
    output: {
      id: 'liquidity_heatmap',
      name: 'Liquidity Heatmap (OHLCV Est.)',
      direction,
      confirmed,
      weight,
      scoreContribution: confirmed ? weight : direction !== 'NEUTRAL' ? Math.round(weight * 0.5) : 0,
      evidence,
      timeframe,
      signalTimestamp: nowTs,
      metrics: {
        dataBasis: 'OHLCV_ESTIMATED_NOT_ORDERBOOK',
        bslClusters: bslClusters.length,
        sslClusters: sslClusters.length,
        nearestBsl: topBsl ? topBsl.price : null,
        nearestBslDist: topBsl ? topBsl.distanceAbs : null,
        nearestSsl: topSsl ? topSsl.price : null,
        nearestSslDist: topSsl ? topSsl.distanceAbs : null,
      },
      zones: {
        liquidityClusters: allClusters,
      },
    },
    clusters: allClusters,
  };
}
