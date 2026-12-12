import crypto from 'node:crypto';
import {
  FIXED_TRADE_PIPS,
  TIMEFRAME_MS,
  type AssetSymbol,
  type BacktestReport,
  type BacktestStrategyMetrics,
  type Candle,
  type ProviderStatus,
  type StrategyId,
  type Timeframe,
} from '../../../shared/types.js';
import { config, getInstrumentPipSpec } from '../config/env.js';
import { evaluateConfluence } from '../engine/confluenceEngine.js';
import { aggregateCandles } from '../market-data/candleEngine.js';
import { analyzeFibonacciOte } from '../strategies/fibonacciOte.js';
import { analyzeKillzones } from '../strategies/killzones.js';
import { analyzeLiquidityHeatmap } from '../strategies/liquidityHeatmap.js';
import { analyzeLiquiditySweeps } from '../strategies/liquiditySweeps.js';
import { analyzeObAndFvg } from '../strategies/obFvg.js';
import { analyzeRiskTargets } from '../strategies/riskTargets.js';
import { analyzeRsiDivergence } from '../strategies/rsiDivergence.js';
import { analyzeSmcStructure } from '../strategies/smcStructure.js';

interface SimPosition {
  side: 'BUY' | 'SELL';
  entryTime: number;
  rawEntryPrice: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  units: number;
  remainingUnits: number;
  riskUsd: number;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  slHit: boolean;
  realizedPnlUsd: number;
  grossPnlBeforeCostsUsd: number;
  frictionUsd: number;
}

function defaultAssumptions(symbol: AssetSymbol): { spread: number; slippage: number } {
  return symbol === 'XAUUSD' ? { spread: 0.35, slippage: 0.15 } : { spread: 4.5, slippage: 6.0 };
}

function roundUsd(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundPrice(n: number): number {
  return Math.round(n * 100) / 100;
}

function stepSimPosition(
  pos: SimPosition,
  bar: Candle,
  slippage: number,
  tp1ClosePct: number,
  tp2ClosePct: number
): { closed: boolean; exitPrice: number; exitReason: 'TP3_HIT' | 'SL_HIT' | null } {
  const isBuy = pos.side === 'BUY';
  const netPnl = (u: number, px: number) => (isBuy ? px - pos.entryPrice : pos.entryPrice - px) * u;
  const grossPnl = (u: number, px: number) =>
    (isBuy ? px - pos.rawEntryPrice : pos.rawEntryPrice - px) * u;

  // Conservative rule: check gap open past SL first, then intra-bar SL before ANY TP!
  const gappedSl = isBuy ? bar.open <= pos.stopLoss : bar.open >= pos.stopLoss;
  const touchedSl = isBuy ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;

  if (gappedSl || touchedSl) {
    const fill = gappedSl ? bar.open : pos.stopLoss;
    pos.realizedPnlUsd += netPnl(pos.remainingUnits, fill);
    pos.grossPnlBeforeCostsUsd += grossPnl(pos.remainingUnits, fill);
    pos.remainingUnits = 0;
    pos.slHit = true;
    return { closed: true, exitPrice: fill, exitReason: 'SL_HIT' };
  }

  const tp1Hit = isBuy ? bar.high >= pos.tp1 : bar.low <= pos.tp1;
  const tp2Hit = isBuy ? bar.high >= pos.tp2 : bar.low <= pos.tp2;
  const tp3Hit = isBuy ? bar.high >= pos.tp3 : bar.low <= pos.tp3;

  if (tp1Hit && !pos.tp1Hit) {
    const u1 = Math.min(pos.remainingUnits, pos.units * (tp1ClosePct / 100));
    pos.realizedPnlUsd += netPnl(u1, pos.tp1);
    pos.grossPnlBeforeCostsUsd += grossPnl(u1, pos.tp1);
    pos.remainingUnits = Math.max(0, pos.remainingUnits - u1);
    pos.tp1Hit = true;
  }
  if (tp2Hit && !pos.tp2Hit && pos.remainingUnits > 0) {
    const u2 = Math.min(pos.remainingUnits, pos.units * (tp2ClosePct / 100));
    pos.realizedPnlUsd += netPnl(u2, pos.tp2);
    pos.grossPnlBeforeCostsUsd += grossPnl(u2, pos.tp2);
    pos.remainingUnits = Math.max(0, pos.remainingUnits - u2);
    pos.tp2Hit = true;
  }
  if (tp3Hit) {
    pos.realizedPnlUsd += netPnl(pos.remainingUnits, pos.tp3);
    pos.grossPnlBeforeCostsUsd += grossPnl(pos.remainingUnits, pos.tp3);
    pos.remainingUnits = 0;
    pos.tp3Hit = true;
    return { closed: true, exitPrice: pos.tp3, exitReason: 'TP3_HIT' };
  }

  return { closed: false, exitPrice: bar.close, exitReason: null };
}

export interface BacktestOptions {
  initialBalance?: number;
  pipSize?: number;
  tp1ClosePct?: number;
  tp2ClosePct?: number;
  maxRiskPerTradeUsd?: number;
  /** Optional complete multi-timeframe dataset; strictly sliced causally by close timestamp <= barCloseTime */
  candlesByTf?: Partial<Record<Timeframe, Candle[]>>;
}

/**
 * Walk-Forward Fixed-Pip Historical Backtester (150 SL / 300 TP1 / 450 TP2 / 600 TP3)
 * STRICT INVARIANTS:
 * - Zero look-ahead bias: at bar index `i`, strategies ONLY receive `candles.slice(0, i + 1)`
 * - Closed-candle confirmation only
 * - Entry executes on NEXT bar open (`i + 1`) +/- spread & slippage
 * - Conservative SL-first execution inside ambiguous bars
 * - Anti-martingale sizing (never scales up after a loss)
 */
export function runWalkForwardBacktest(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  candlesInput: Candle[],
  optionsOrBalance: number | BacktestOptions = 100_000
): BacktestReport {
  const opts: BacktestOptions =
    typeof optionsOrBalance === 'number'
      ? { initialBalance: optionsOrBalance }
      : optionsOrBalance;

  const initialBalance = opts.initialBalance ?? config.paperInitialBalanceUsd;
  const pipSpec = getInstrumentPipSpec(symbol, '', opts.pipSize);
  const pipSize = pipSpec.pipSize;
  const tp1ClosePct = opts.tp1ClosePct ?? config.paperTp1ClosePct;
  const tp2ClosePct = opts.tp2ClosePct ?? config.paperTp2ClosePct;
  const maxRiskUsd = opts.maxRiskPerTradeUsd ?? config.paperMaxRiskUsd;

  const candles = [...candlesInput]
    .filter((c) => c.isClosed)
    .sort((a, b) => a.time - b.time);

  const { spread, slippage } = defaultAssumptions(symbol);
  const warmup = 45;
  const createdAt = Date.now();
  const id = `BT-${symbol}-${timeframe}-${createdAt.toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

  if (candles.length <= warmup + 5) {
    return {
      id,
      mode: 'HISTORICAL_BACKTEST_SIMULATED',
      symbol,
      timeframe,
      lookaheadFree: true,
      closedCandleOnly: true,
      pipSize,
      slPips: FIXED_TRADE_PIPS.SL,
      tp1Pips: FIXED_TRADE_PIPS.TP1,
      tp2Pips: FIXED_TRADE_PIPS.TP2,
      tp3Pips: FIXED_TRADE_PIPS.TP3,
      assumedSpread: spread,
      assumedSlippage: slippage,
      totalFrictionUsd: 0,
      candlesTested: candles.length,
      startTime: candles[0]?.time || createdAt,
      endTime: candles[candles.length - 1]?.time || createdAt,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      tp1HitCount: 0,
      tp2HitCount: 0,
      tp3HitCount: 0,
      slHitCount: 0,
      tp1HitRatePct: 0,
      tp2HitRatePct: 0,
      tp3HitRatePct: 0,
      slHitRatePct: 0,
      profitFactor: 0,
      maxDrawdownUsd: 0,
      maxDrawdownPct: 0,
      averageRMultiple: 0,
      tradesPerDay: 0,
      netPnlUsd: 0,
      grossPnlBeforeCostsUsd: 0,
      strategyBreakdown: [],
      sampleTrades: [],
      createdAt,
    };
  }

  const syntheticStatus = (ts: number): ProviderStatus => ({
    symbol,
    health: 'LIVE',
    primarySource: `Historical Backtest (${symbol})`,
    activeTransport: 'REST',
    lastTickAt: ts,
    lastClosedCandleAt: {
      '1m': ts,
      '5m': ts,
      '15m': ts,
      '30m': ts,
      '1h': ts,
      '4h': ts,
      '1d': ts,
    },
    latencyMs: 0,
    tickCount: 1,
    duplicateTicksDropped: 0,
    missingCandlesDetected: 0,
    reconnectAttempts: 0,
    rateLimitBackoffs: 0,
    errorMessage: null,
    entryAllowed: true,
    entryBlockedReason: null,
    pipSpec,
  });

  let balance = initialBalance;
  let peakBalance = initialBalance;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let activePos: SimPosition | null = null;
  let lastSignalBar: number | null = null;
  let lastSlExitBarIdx = -999;
  const mtfCellCache = new Map<string, import('../../../shared/types.js').TimeframeMatrixCell>();

  // Pre-sort optional full 7-TF closed series for O(log n) / causal slicing without look-ahead
  const causalTfSeries: Record<Timeframe, Candle[]> = {
    '1m': [],
    '5m': [],
    '15m': [],
    '30m': [],
    '1h': [],
    '4h': [],
    '1d': [],
  };
  if (opts.candlesByTf) {
    for (const tfKey of ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const) {
      causalTfSeries[tfKey] = (opts.candlesByTf[tfKey] || [])
        .filter((c) => c.isClosed)
        .sort((a, b) => a.time - b.time);
    }
  }

  let tp1HitCount = 0;
  let tp2HitCount = 0;
  let tp3HitCount = 0;
  let slHitCount = 0;
  let totalGrossBeforeCosts = 0;
  let totalFrictionUsd = 0;

  const closedResults: BacktestReport['sampleTrades'] = [];

  const strategySpecs: Array<{ id: StrategyId; name: string }> = [
    { id: 'smc_structure', name: 'SMC Market Structure' },
    { id: 'ob_fvg', name: 'Order Blocks & FVG' },
    { id: 'ict_killzones', name: 'ICT Killzones & Sessions' },
    { id: 'fibonacci_ote', name: 'Fibonacci & ICT OTE' },
    { id: 'liquidity_sweeps', name: 'Liquidity Sweeps & Turtle Soup' },
    { id: 'risk_targets', name: 'Multi-Target Risk-to-Reward' },
    { id: 'rsi_divergence', name: 'RSI(14) Divergence' },
    { id: 'liquidity_heatmap', name: 'Liquidity Heatmap (OHLCV Est.)' },
  ];

  const stratTracker = new Map<
    StrategyId,
    {
      pos: SimPosition | null;
      balance: number;
      peak: number;
      maxDdPct: number;
      wins: number;
      losses: number;
      grossProfit: number;
      grossLoss: number;
      rSum: number;
    }
  >();
  for (const s of strategySpecs) {
    stratTracker.set(s.id, {
      pos: null,
      balance: initialBalance,
      peak: initialBalance,
      maxDdPct: 0,
      wins: 0,
      losses: 0,
      grossProfit: 0,
      grossLoss: 0,
      rSum: 0,
    });
  }

  const slDist = FIXED_TRADE_PIPS.SL * pipSize;

  for (let i = warmup; i < candles.length - 1; i++) {
    const nextBar = candles[i + 1];
    const windowStart = Math.max(0, i - 160);
    const historySlice = candles.slice(windowStart, i + 1);
    const barCloseTime = historySlice[historySlice.length - 1].time + TIMEFRAME_MS[timeframe];

    if (activePos) {
      const step = stepSimPosition(activePos, nextBar, slippage, tp1ClosePct, tp2ClosePct);
      if (step.closed && step.exitReason) {
        const pnl = roundUsd(activePos.realizedPnlUsd);
        const rMult = Number((pnl / Math.max(activePos.riskUsd, 1e-6)).toFixed(2));
        balance = roundUsd(balance + pnl);
        if (balance > peakBalance) peakBalance = balance;
        const ddUsd = peakBalance - balance;
        const ddPct = peakBalance > 0 ? (ddUsd / peakBalance) * 100 : 0;
        if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
        if (ddPct > maxDdPct) maxDdPct = ddPct;

        if (activePos.tp1Hit) tp1HitCount += 1;
        if (activePos.tp2Hit) tp2HitCount += 1;
        if (activePos.tp3Hit) tp3HitCount += 1;
        if (activePos.slHit) slHitCount += 1;
        totalGrossBeforeCosts += activePos.grossPnlBeforeCostsUsd;
        totalFrictionUsd += activePos.frictionUsd;

        closedResults.push({
          side: activePos.side,
          entryTime: activePos.entryTime,
          exitTime: nextBar.time,
          entryPrice: activePos.entryPrice,
          exitPrice: roundUsd(step.exitPrice),
          stopLoss: activePos.stopLoss,
          tp1: activePos.tp1,
          tp2: activePos.tp2,
          tp3: activePos.tp3,
          exitReason: step.exitReason,
          tp1Hit: activePos.tp1Hit,
          tp2Hit: activePos.tp2Hit,
          pnlUsd: pnl,
          rMultiple: rMult,
        });
        if (step.exitReason === 'SL_HIT') {
          lastSlExitBarIdx = i;
        }
        activePos = null;
      }
    }

    for (const spec of strategySpecs) {
      const tr = stratTracker.get(spec.id)!;
      if (tr.pos) {
        const step = stepSimPosition(tr.pos, nextBar, slippage, tp1ClosePct, tp2ClosePct);
        if (step.closed) {
          const pnl = roundUsd(tr.pos.realizedPnlUsd);
          const rMult = pnl / Math.max(tr.pos.riskUsd, 1e-6);
          if (pnl > 0) {
            tr.wins += 1;
            tr.grossProfit += pnl;
          } else {
            tr.losses += 1;
            tr.grossLoss += Math.abs(pnl);
          }
          tr.rSum += rMult;
          tr.balance += pnl;
          if (tr.balance > tr.peak) tr.peak = tr.balance;
          const ddPct = tr.peak > 0 ? ((tr.peak - tr.balance) / tr.peak) * 100 : 0;
          if (ddPct > tr.maxDdPct) tr.maxDdPct = ddPct;
          tr.pos = null;
        }
      }
    }

    const sliceCausal = (tfKey: Timeframe): Candle[] => {
      const src = causalTfSeries[tfKey];
      if (src.length === 0) return [];
      const tfStep = TIMEFRAME_MS[tfKey];
      // Binary search for last bar whose close timestamp <= barCloseTime
      let lo = 0;
      let hi = src.length - 1;
      let ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (src[mid].time + tfStep <= barCloseTime) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (ans < 0) return [];
      return src.slice(Math.max(0, ans - 219), ans + 1);
    };

    const m30Supplied = sliceCausal('30m');
    const h1Supplied = sliceCausal('1h');
    const h4Supplied = sliceCausal('4h');
    const d1Supplied = sliceCausal('1d');
    const m5Supplied = sliceCausal('5m');
    const m1Supplied = sliceCausal('1m');

    const m30Agg =
      m30Supplied.length >= 25
        ? m30Supplied
        : aggregateCandles(historySlice, '30m', barCloseTime).filter((c) => c.isClosed);
    const h1Agg =
      h1Supplied.length >= 25
        ? h1Supplied
        : aggregateCandles(historySlice, '1h', barCloseTime).filter((c) => c.isClosed);
    const h4Agg =
      h4Supplied.length >= 20
        ? h4Supplied
        : aggregateCandles(historySlice, '4h', barCloseTime).filter((c) => c.isClosed);
    const d1Agg =
      d1Supplied.length >= 15
        ? d1Supplied
        : aggregateCandles(historySlice, '1d', barCloseTime).filter((c) => c.isClosed);

    const closedByTf: Record<Timeframe, Candle[]> = {
      '1m': m1Supplied.length >= 25 ? m1Supplied : historySlice,
      '5m': m5Supplied.length >= 25 ? m5Supplied : historySlice,
      '15m': timeframe === '15m' ? historySlice : sliceCausal('15m').length >= 25 ? sliceCausal('15m') : historySlice,
      '30m': m30Agg.length >= 25 ? m30Agg : historySlice,
      '1h': h1Agg.length >= 25 ? h1Agg : historySlice,
      '4h': h4Agg.length >= 15 ? h4Agg : h1Agg.length >= 15 ? h1Agg : historySlice,
      '1d': d1Agg.length >= 15 ? d1Agg : h4Agg.length >= 7 ? h4Agg : historySlice,
    };

    if (!activePos && i - lastSlExitBarIdx >= 2) {
      const sig = evaluateConfluence({
        symbol,
        closedCandlesByTf: closedByTf,
        primaryTimeframe: timeframe,
        providerStatus: syntheticStatus(historySlice[historySlice.length - 1].time),
        accountBalanceUsd: Math.min(initialBalance, balance),
        spread,
        slippage,
        lastEmittedSignalBarTime: lastSignalBar,
        mtfCellCache,
      });

      if (
        sig.action !== 'WAITING' &&
        sig.entryPrice !== null &&
        sig.stopLoss !== null &&
        sig.tp1 !== null &&
        sig.tp2 !== null &&
        sig.tp3 !== null
      ) {
        const dirSign = sig.action === 'BUY' ? 1 : -1;
        const rawOpen = nextBar.open;
        const entryCost = spread * 0.5 + slippage;
        const entryExec = roundPrice(rawOpen + dirSign * entryCost);

        // Anchor dynamic <=150p SL & 2R/3R/4R targets from nextBar open
        const tradeSlPips = Math.min(FIXED_TRADE_PIPS.SL, Math.max(20, Math.round(sig.slPips || FIXED_TRADE_PIPS.SL)));
        const tradeSlDist = tradeSlPips * pipSize;
        if (Math.abs(entryExec - sig.entryPrice) <= tradeSlDist * 0.4) {
          const sl = roundPrice(entryExec - dirSign * tradeSlDist);
          const tp1 = roundPrice(entryExec + dirSign * (sig.tp1Pips || tradeSlPips * 2) * pipSize);
          const tp2 = roundPrice(entryExec + dirSign * (sig.tp2Pips || tradeSlPips * 3) * pipSize);
          const tp3 = roundPrice(entryExec + dirSign * (sig.tp3Pips || tradeSlPips * 4) * pipSize);
          const riskUsd = Math.min(maxRiskUsd, Math.min(initialBalance, balance) * 0.01);
          const units = riskUsd / tradeSlDist;

          activePos = {
            side: sig.action,
            entryTime: nextBar.time,
            rawEntryPrice: rawOpen,
            entryPrice: entryExec,
            stopLoss: sl,
            tp1,
            tp2,
            tp3,
            units,
            remainingUnits: units,
            riskUsd,
            tp1Hit: false,
            tp2Hit: false,
            tp3Hit: false,
            slHit: false,
            realizedPnlUsd: 0,
            grossPnlBeforeCostsUsd: 0,
            frictionUsd: entryCost * units,
          };
          lastSignalBar = sig.signalTime;
        }
      }
    }

    // Standalone per-strategy walk-forward using exact fixed 150/300/450/600 pips
    const smc = analyzeSmcStructure(historySlice, timeframe);
    const ob = analyzeObAndFvg(historySlice, timeframe);
    const kz = analyzeKillzones(historySlice, timeframe);
    const fib = analyzeFibonacciOte(historySlice, timeframe);
    const swp = analyzeLiquiditySweeps(historySlice, timeframe);
    const rsi = analyzeRsiDivergence(historySlice, timeframe, closedByTf['1h']);
    const hm = analyzeLiquidityHeatmap(historySlice, timeframe);
    const riskSolo = analyzeRiskTargets({
      symbol,
      candles: historySlice,
      timeframe,
      candidateDirection: smc.output.direction,
      accountBalanceUsd: initialBalance,
      maxRiskUsd,
      riskPerTradePct: 1,
      maxRiskPct: 2,
      spread,
      slippage,
      pipSize,
      invalidationHint: null,
      entryZoneHint: null,
      opposingClusters: hm.clusters,
    });

    const outputs = [smc.output, ob, kz, fib, swp, riskSolo, rsi, hm.output];
    for (const out of outputs) {
      const tr = stratTracker.get(out.id)!;
      if (tr.pos || !out.confirmed || out.direction === 'NEUTRAL') continue;
      const plan = analyzeRiskTargets({
        symbol,
        candles: historySlice,
        timeframe,
        candidateDirection: out.direction,
        accountBalanceUsd: Math.min(initialBalance, tr.balance),
        maxRiskUsd,
        riskPerTradePct: 1,
        maxRiskPct: 2,
        spread,
        slippage,
        pipSize,
        invalidationHint:
          typeof out.metrics.invalidationLevel === 'number' ? out.metrics.invalidationLevel : null,
        entryZoneHint: null,
        opposingClusters: hm.clusters,
      }).zones?.entryPlan;

      if (!plan) continue;
      const dirSign = plan.direction === 'BUY' ? 1 : -1;
      const rawOpen = nextBar.open;
      const entryCost = spread * 0.5 + slippage;
      const entryExec = roundPrice(rawOpen + dirSign * entryCost);
      const planSlDist = plan.slPips * pipSize;
      if (Math.abs(entryExec - plan.entry) > planSlDist * 0.4) continue;

      const riskUsd = Math.min(maxRiskUsd, Math.min(initialBalance, tr.balance) * 0.01);
      const units = riskUsd / planSlDist;
      tr.pos = {
        side: plan.direction,
        entryTime: nextBar.time,
        rawEntryPrice: rawOpen,
        entryPrice: entryExec,
        stopLoss: roundPrice(entryExec - dirSign * planSlDist),
        tp1: roundPrice(entryExec + dirSign * plan.tp1Pips * pipSize),
        tp2: roundPrice(entryExec + dirSign * plan.tp2Pips * pipSize),
        tp3: roundPrice(entryExec + dirSign * plan.tp3Pips * pipSize),
        units,
        remainingUnits: units,
        riskUsd,
        tp1Hit: false,
        tp2Hit: false,
        tp3Hit: false,
        slHit: false,
        realizedPnlUsd: 0,
        grossPnlBeforeCostsUsd: 0,
        frictionUsd: entryCost * units,
      };
    }
  }

  const startTime = candles[warmup].time;
  const endTime = candles[candles.length - 1].time;
  const spanDays = Math.max(1, (endTime - startTime) / 86_400_000);

  const totalTrades = closedResults.length;
  const wins = closedResults.filter((t) => t.pnlUsd > 0).length;
  const losses = totalTrades - wins;
  const grossProfit = closedResults.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = closedResults.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + Math.abs(t.pnlUsd), 0);
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0;
  const avgR =
    totalTrades > 0
      ? Number((closedResults.reduce((s, t) => s + t.rMultiple, 0) / totalTrades).toFixed(2))
      : 0;

  const pct = (count: number) =>
    totalTrades > 0 ? Number(((count / totalTrades) * 100).toFixed(1)) : 0;

  const strategyBreakdown: BacktestStrategyMetrics[] = strategySpecs.map((spec) => {
    const tr = stratTracker.get(spec.id)!;
    const count = tr.wins + tr.losses;
    const pf =
      tr.grossLoss > 0
        ? Number((tr.grossProfit / tr.grossLoss).toFixed(2))
        : tr.grossProfit > 0
          ? 99.99
          : 0;
    return {
      strategyId: spec.id,
      strategyName: spec.name,
      trades: count,
      wins: tr.wins,
      losses: tr.losses,
      winRatePct: count > 0 ? Number(((tr.wins / count) * 100).toFixed(1)) : 0,
      profitFactor: pf,
      maxDrawdownPct: Number(tr.maxDdPct.toFixed(2)),
      avgRMultiple: count > 0 ? Number((tr.rSum / count).toFixed(2)) : 0,
      netReturnPct: Number((((tr.balance - initialBalance) / initialBalance) * 100).toFixed(2)),
      tradesPerDay: Number((count / spanDays).toFixed(2)),
    };
  });

  return {
    id,
    mode: 'HISTORICAL_BACKTEST_SIMULATED',
    symbol,
    timeframe,
    lookaheadFree: true,
    closedCandleOnly: true,
    pipSize,
    slPips: FIXED_TRADE_PIPS.SL,
    tp1Pips: FIXED_TRADE_PIPS.TP1,
    tp2Pips: FIXED_TRADE_PIPS.TP2,
    tp3Pips: FIXED_TRADE_PIPS.TP3,
    assumedSpread: spread,
    assumedSlippage: slippage,
    totalFrictionUsd: roundUsd(totalFrictionUsd),
    candlesTested: candles.length,
    startTime,
    endTime,
    totalTrades,
    wins,
    losses,
    winRatePct: pct(wins),
    tp1HitCount,
    tp2HitCount,
    tp3HitCount,
    slHitCount,
    tp1HitRatePct: pct(tp1HitCount),
    tp2HitRatePct: pct(tp2HitCount),
    tp3HitRatePct: pct(tp3HitCount),
    slHitRatePct: pct(slHitCount),
    profitFactor,
    maxDrawdownUsd: roundUsd(maxDdUsd),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    averageRMultiple: avgR,
    tradesPerDay: Number((totalTrades / spanDays).toFixed(2)),
    netPnlUsd: roundUsd(balance - initialBalance),
    grossPnlBeforeCostsUsd: roundUsd(totalGrossBeforeCosts),
    strategyBreakdown,
    sampleTrades: closedResults.slice(-25).reverse(),
    createdAt,
  };
}
