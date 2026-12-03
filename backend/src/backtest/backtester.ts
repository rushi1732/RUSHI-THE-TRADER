import crypto from 'node:crypto';
import type {
  AssetSymbol,
  BacktestReport,
  BacktestStrategyMetrics,
  Candle,
  ProviderStatus,
  StrategyId,
  Timeframe,
} from '../../../shared/types.js';
import { TIMEFRAME_MS } from '../../../shared/types.js';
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
  realizedPnlUsd: number;
}

function defaultAssumptions(symbol: AssetSymbol): { spread: number; slippage: number } {
  return symbol === 'XAUUSD' ? { spread: 0.35, slippage: 0.15 } : { spread: 4.5, slippage: 6.0 };
}

function roundUsd(n: number): number {
  return Math.round(n * 100) / 100;
}

function stepSimPosition(pos: SimPosition, bar: Candle, slippage: number): { closed: boolean; exitPrice: number; exitReason: 'TP3_HIT' | 'SL_HIT' | null } {
  const isBuy = pos.side === 'BUY';
  const pnl = (u: number, px: number) => (isBuy ? px - pos.entryPrice : pos.entryPrice - px) * u;

  // Conservative rule: check gap open past SL first, then intra-bar SL before ANY TP!
  const gappedSl = isBuy ? bar.open <= pos.stopLoss : bar.open >= pos.stopLoss;
  const touchedSl = isBuy ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;

  if (gappedSl || touchedSl) {
    const rawFill = gappedSl ? bar.open : pos.stopLoss;
    const fill = isBuy ? rawFill - slippage : rawFill + slippage;
    pos.realizedPnlUsd += pnl(pos.remainingUnits, fill);
    pos.remainingUnits = 0;
    return { closed: true, exitPrice: fill, exitReason: 'SL_HIT' };
  }

  const tp1Hit = isBuy ? bar.high >= pos.tp1 : bar.low <= pos.tp1;
  const tp2Hit = isBuy ? bar.high >= pos.tp2 : bar.low <= pos.tp2;
  const tp3Hit = isBuy ? bar.high >= pos.tp3 : bar.low <= pos.tp3;

  if (tp1Hit && !pos.tp1Hit) {
    const u1 = pos.units * 0.4;
    pos.realizedPnlUsd += pnl(u1, pos.tp1);
    pos.remainingUnits = Math.max(0, pos.remainingUnits - u1);
    pos.tp1Hit = true;
  }
  if (tp2Hit && !pos.tp2Hit) {
    const u2 = Math.min(pos.remainingUnits, pos.units * 0.35);
    pos.realizedPnlUsd += pnl(u2, pos.tp2);
    pos.remainingUnits = Math.max(0, pos.remainingUnits - u2);
    pos.tp2Hit = true;
  }
  if (tp3Hit) {
    pos.realizedPnlUsd += pnl(pos.remainingUnits, pos.tp3);
    pos.remainingUnits = 0;
    return { closed: true, exitPrice: pos.tp3, exitReason: 'TP3_HIT' };
  }

  return { closed: false, exitPrice: bar.close, exitReason: null };
}

/**
 * Walk-Forward Historical Backtester
 * STRICT INVARIANTS:
 * - Zero look-ahead bias: at bar index `i`, strategies ONLY receive `candles.slice(0, i + 1)`
 * - Closed-candle confirmation only
 * - Entry executes on NEXT bar open (`i + 1`) +/- spread & slippage
 * - Conservative SL-first execution inside ambiguous bars
 */
export function runWalkForwardBacktest(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  candlesInput: Candle[],
  initialBalance = 100_000
): BacktestReport {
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
      assumedSpread: spread,
      assumedSlippage: slippage,
      candlesTested: candles.length,
      startTime: candles[0]?.time || createdAt,
      endTime: candles[candles.length - 1]?.time || createdAt,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      profitFactor: 0,
      maxDrawdownUsd: 0,
      maxDrawdownPct: 0,
      averageRMultiple: 0,
      tradesPerDay: 0,
      netPnlUsd: 0,
      strategyBreakdown: [],
      sampleTrades: [],
      createdAt,
    };
  }

  // Pre-build causally-filtered HTF series for MTF consistency without leaking future sub-bars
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
  });

  // Combined confluence backtest simulation
  let balance = initialBalance;
  let peakBalance = initialBalance;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let activePos: SimPosition | null = null;
  let lastSignalBar: number | null = null;
  const closedResults: BacktestReport['sampleTrades'] = [];

  // Per-strategy standalone walk-forward tracking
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

  // Evaluate bar-by-bar chronologically (limit stride window to <= 260 bars slice for speed while maintaining exact causality)
  for (let i = warmup; i < candles.length - 1; i++) {
    const nextBar = candles[i + 1];
    const windowStart = Math.max(0, i - 160);
    // Strict slice ending at `i` (never sees `i + 1` or later!)
    const historySlice = candles.slice(windowStart, i + 1);
    const barCloseTime = historySlice[historySlice.length - 1].time + TIMEFRAME_MS[timeframe];

    // Update any open combined position on `nextBar`
    if (activePos) {
      const step = stepSimPosition(activePos, nextBar, slippage);
      if (step.closed && step.exitReason) {
        const pnl = roundUsd(activePos.realizedPnlUsd);
        const rMult = Number((pnl / Math.max(activePos.riskUsd, 1e-6)).toFixed(2));
        balance = roundUsd(balance + pnl);
        if (balance > peakBalance) peakBalance = balance;
        const ddUsd = peakBalance - balance;
        const ddPct = peakBalance > 0 ? (ddUsd / peakBalance) * 100 : 0;
        if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
        if (ddPct > maxDdPct) maxDdPct = ddPct;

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
        activePos = null;
      }
    }

    // Update standalone per-strategy positions on `nextBar`
    for (const spec of strategySpecs) {
      const tr = stratTracker.get(spec.id)!;
      if (tr.pos) {
        const step = stepSimPosition(tr.pos, nextBar, slippage);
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

    // Build causal higher-TF bars strictly from `historySlice` closed before `barCloseTime`
    const htfAgg = aggregateCandles(historySlice, '4h', barCloseTime).filter((c) => c.isClosed);
    const h1Agg = aggregateCandles(historySlice, '1h', barCloseTime).filter((c) => c.isClosed);
    const closedByTf: Record<Timeframe, Candle[]> = {
      '1m': historySlice,
      '5m': historySlice,
      '15m': historySlice,
      '30m': historySlice,
      '1h': h1Agg.length >= 25 ? h1Agg : historySlice,
      '4h': htfAgg.length >= 15 ? htfAgg : historySlice,
      '1d': htfAgg.length >= 7 ? htfAgg : historySlice,
    };

    // 1. Evaluate Combined Confluence Engine (only if no active position)
    if (!activePos) {
      const sig = evaluateConfluence({
        symbol,
        closedCandlesByTf: closedByTf,
        primaryTimeframe: timeframe,
        providerStatus: syntheticStatus(historySlice[historySlice.length - 1].time),
        accountBalanceUsd: balance,
        spread,
        lastEmittedSignalBarTime: lastSignalBar,
      });

      if (
        sig.action !== 'WAITING' &&
        sig.entryPrice !== null &&
        sig.stopLoss !== null &&
        sig.tp1 !== null &&
        sig.tp2 !== null &&
        sig.tp3 !== null
      ) {
        const entryExec =
          sig.action === 'BUY'
            ? nextBar.open + spread * 0.5 + slippage
            : nextBar.open - spread * 0.5 - slippage;
        const plannedRiskDist = Math.abs(sig.entryPrice - sig.stopLoss);
        const execRiskDist = Math.abs(entryExec - sig.stopLoss);
        const validSl =
          plannedRiskDist > 0 &&
          execRiskDist >= plannedRiskDist * 0.6 &&
          ((sig.action === 'BUY' && entryExec > sig.stopLoss && entryExec < sig.tp1) ||
            (sig.action === 'SELL' && entryExec < sig.stopLoss && entryExec > sig.tp1));

        if (validSl) {
          const safeRiskDist = Math.max(execRiskDist, plannedRiskDist);
          const riskUsd = balance * 0.01;
          activePos = {
            side: sig.action,
            entryTime: nextBar.time,
            entryPrice: roundUsd(entryExec),
            stopLoss: sig.stopLoss,
            tp1: sig.tp1,
            tp2: sig.tp2,
            tp3: sig.tp3,
            units: riskUsd / safeRiskDist,
            remainingUnits: riskUsd / safeRiskDist,
            riskUsd,
            tp1Hit: false,
            tp2Hit: false,
            realizedPnlUsd: 0,
          };
          lastSignalBar = sig.signalTime;
        }
      }
    }

    // 2. Evaluate Individual Strategies Standalone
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
      riskPerTradePct: 1,
      maxRiskPct: 2,
      spread,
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
        accountBalanceUsd: tr.balance,
        riskPerTradePct: 1,
        maxRiskPct: 2,
        spread,
        invalidationHint:
          typeof out.metrics.invalidationLevel === 'number' ? out.metrics.invalidationLevel : null,
        entryZoneHint: null,
        opposingClusters: hm.clusters,
      }).zones?.entryPlan;

      if (!plan) continue;
      const entryExec =
        plan.direction === 'BUY'
          ? nextBar.open + spread * 0.5 + slippage
          : nextBar.open - spread * 0.5 - slippage;
      const plannedDist = Math.abs(plan.entry - plan.stopLoss);
      const execDist = Math.abs(entryExec - plan.stopLoss);
      if (
        plannedDist <= 0 ||
        execDist < plannedDist * 0.6 ||
        (plan.direction === 'BUY' && (entryExec <= plan.stopLoss || entryExec >= plan.tp1)) ||
        (plan.direction === 'SELL' && (entryExec >= plan.stopLoss || entryExec <= plan.tp1))
      ) {
        continue;
      }
      const riskUsd = tr.balance * 0.01;
      const dist = Math.max(execDist, plannedDist);
      tr.pos = {
        side: plan.direction,
        entryTime: nextBar.time,
        entryPrice: roundUsd(entryExec),
        stopLoss: plan.stopLoss,
        tp1: plan.tp1,
        tp2: plan.tp2,
        tp3: plan.tp3,
        units: riskUsd / dist,
        remainingUnits: riskUsd / dist,
        riskUsd,
        tp1Hit: false,
        tp2Hit: false,
        realizedPnlUsd: 0,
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
    assumedSpread: spread,
    assumedSlippage: slippage,
    candlesTested: candles.length,
    startTime,
    endTime,
    totalTrades,
    wins,
    losses,
    winRatePct: totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0,
    profitFactor,
    maxDrawdownUsd: roundUsd(maxDdUsd),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    averageRMultiple: avgR,
    tradesPerDay: Number((totalTrades / spanDays).toFixed(2)),
    netPnlUsd: roundUsd(balance - initialBalance),
    strategyBreakdown,
    sampleTrades: closedResults.slice(-25).reverse(),
    createdAt,
  };
}
