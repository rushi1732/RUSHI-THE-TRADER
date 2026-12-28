import { Router, type Request, type Response } from 'express';
import {
  SUPPORTED_ASSETS,
  SUPPORTED_TIMEFRAMES,
  validateEnabledStrategiesInput,
  type AssetSymbol,
  type EnabledStrategiesConfig,
  type Timeframe,
} from '../../../shared/types.js';
import { config, getSafeCredentialFlags } from '../config/env.js';
import type { TerminalOrchestrator } from '../terminalOrchestrator.js';

function parseAsset(raw: unknown): AssetSymbol | null {
  return typeof raw === 'string' && SUPPORTED_ASSETS.includes(raw as AssetSymbol)
    ? (raw as AssetSymbol)
    : null;
}

function parseTimeframe(raw: unknown, fallback: Timeframe = '15m'): Timeframe {
  return typeof raw === 'string' && SUPPORTED_TIMEFRAMES.includes(raw as Timeframe)
    ? (raw as Timeframe)
    : fallback;
}

export function createApiRouter(orchestrator: TerminalOrchestrator): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      mode: 'PAPER_TRADING_ONLY',
      supportedAssets: SUPPORTED_ASSETS,
      providers: {
        XAUUSD: orchestrator.marketData.getProviderStatus('XAUUSD'),
        BTCUSD: orchestrator.marketData.getProviderStatus('BTCUSD'),
      },
      configuredBackends: getSafeCredentialFlags(),
      serverTime: Date.now(),
    });
  });

  router.get('/bootstrap', (_req: Request, res: Response) => {
    res.json(orchestrator.getBootstrapState());
  });

  router.get('/candles', (req: Request, res: Response) => {
    const symbol = parseAsset(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
      return;
    }
    const tf = parseTimeframe(req.query.timeframe, '15m');
    const limit = Math.min(Math.max(Number(req.query.limit) || 350, 20), 1000);
    const candles = orchestrator.marketData.getCandles(symbol, tf, limit);
    res.json({
      symbol,
      timeframe: tf,
      candles,
      providerStatus: orchestrator.marketData.getProviderStatus(symbol),
    });
  });

  router.get('/analysis', (req: Request, res: Response) => {
    const symbol = parseAsset(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
      return;
    }
    const tf = parseTimeframe(req.query.timeframe, orchestrator.getEngineTimeframe(symbol));
    const signal = orchestrator.analyzeForView(symbol, tf);
    res.json({
      symbol,
      timeframe: tf,
      signal,
      activeTrade: orchestrator.paperEngine.getActiveTrade(symbol),
      tradeState: orchestrator.paperEngine.getTradeState(symbol),
    });
  });

  router.post('/signal/timeframe', (req: Request, res: Response) => {
    const symbol = parseAsset(req.body?.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
      return;
    }
    const tf = parseTimeframe(req.body?.timeframe, '5m');
    const signal = orchestrator.setEngineTimeframe(symbol, tf);
    res.json({
      symbol,
      timeframe: tf,
      signal,
      activeTrade: orchestrator.paperEngine.getActiveTrade(symbol),
      tradeState: orchestrator.paperEngine.getTradeState(symbol),
      analytics: orchestrator.paperEngine.computePaperAnalytics(),
    });
  });

  router.get('/trades/history', (_req: Request, res: Response) => {
    res.json({
      trades: orchestrator.getHistory(),
      analytics: orchestrator.paperEngine.computePaperAnalytics(),
    });
  });

  router.get('/trades/:id/events', (req: Request, res: Response) => {
    const tradeId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const events = orchestrator.db.getTradeEvents(tradeId);
    res.json({ tradeId, events });
  });

  router.post('/backtest/run', (req: Request, res: Response) => {
    const symbol = parseAsset(req.body?.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
      return;
    }
    const tf = parseTimeframe(req.body?.timeframe, '5m');
    const body = (req.body || {}) as Record<string, unknown>;
    let strategyOverride: EnabledStrategiesConfig | undefined;
    if (body.enabledStrategies !== undefined) {
      const check = validateEnabledStrategiesInput(body.enabledStrategies);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      strategyOverride = check.config;
    }
    const report = orchestrator.runManualBacktest(
      symbol,
      tf,
      {
        slPips: typeof body.slPips === 'number' && body.slPips >= 10 ? body.slPips : undefined,
        tp1Pips: typeof body.tp1Pips === 'number' && body.tp1Pips >= 10 ? body.tp1Pips : undefined,
        tp2Pips: typeof body.tp2Pips === 'number' && body.tp2Pips >= 10 ? body.tp2Pips : undefined,
        tp3Pips: typeof body.tp3Pips === 'number' && body.tp3Pips >= 10 ? body.tp3Pips : undefined,
      },
      strategyOverride
    );
    res.json(report);
  });

  router.post('/paper/reset', (_req: Request, res: Response) => {
    orchestrator.resetPaperAccount(config.paperInitialBalanceUsd);
    res.json(orchestrator.getBootstrapState());
  });

  router.get('/config/risk', (_req: Request, res: Response) => {
    res.json({
      riskProtection: orchestrator.paperEngine.getRiskProtectionState(),
      pipSpecs: {
        XAUUSD: orchestrator.marketData.getProviderStatus('XAUUSD').pipSpec,
        BTCUSD: orchestrator.marketData.getProviderStatus('BTCUSD').pipSpec,
      },
    });
  });

  router.post('/config/risk', (req: Request, res: Response) => {
    const {
      btcPipSize,
      maxRiskPerTradeUsd,
      maxDailyLossUsd,
      maxDrawdownPct,
      tp1ClosePct,
      tp2ClosePct,
      slPips,
      tp1Pips,
      tp2Pips,
      tp3Pips,
    } = (req.body || {}) as Record<string, unknown>;

    if (typeof btcPipSize === 'number' && btcPipSize > 0) {
      orchestrator.marketData.setCustomPipSize('BTCUSD', btcPipSize);
    }
    const riskProtection = orchestrator.paperEngine.updateRiskConfig({
      maxRiskPerTradeUsd: typeof maxRiskPerTradeUsd === 'number' ? maxRiskPerTradeUsd : undefined,
      maxDailyLossUsd: typeof maxDailyLossUsd === 'number' ? maxDailyLossUsd : undefined,
      maxDrawdownPct: typeof maxDrawdownPct === 'number' ? maxDrawdownPct : undefined,
      tp1ClosePct: typeof tp1ClosePct === 'number' ? tp1ClosePct : undefined,
      tp2ClosePct: typeof tp2ClosePct === 'number' ? tp2ClosePct : undefined,
      slPips: typeof slPips === 'number' ? slPips : undefined,
      tp1Pips: typeof tp1Pips === 'number' ? tp1Pips : undefined,
      tp2Pips: typeof tp2Pips === 'number' ? tp2Pips : undefined,
      tp3Pips: typeof tp3Pips === 'number' ? tp3Pips : undefined,
    });
    orchestrator.evaluateSymbol('XAUUSD', false);
    orchestrator.evaluateSymbol('BTCUSD', false);
    res.json({
      riskProtection,
      pipSpecs: {
        XAUUSD: orchestrator.marketData.getProviderStatus('XAUUSD').pipSpec,
        BTCUSD: orchestrator.marketData.getProviderStatus('BTCUSD').pipSpec,
      },
    });
  });

  router.get('/config/strategies', (req: Request, res: Response) => {
    const rawSym = req.query.symbol;
    if (rawSym !== undefined) {
      const symbol = parseAsset(rawSym);
      if (!symbol) {
        res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
        return;
      }
      res.json({
        symbol,
        enabledStrategies: orchestrator.getStrategyConfig(symbol),
      });
      return;
    }
    res.json({
      configs: {
        XAUUSD: orchestrator.getStrategyConfig('XAUUSD'),
        BTCUSD: orchestrator.getStrategyConfig('BTCUSD'),
      },
    });
  });

  router.post('/config/strategies', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const symbol = parseAsset(body.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Only XAUUSD and BTCUSD are supported.' });
      return;
    }
    try {
      const result = body.reset === true
        ? orchestrator.resetStrategyConfig(symbol)
        : orchestrator.updateStrategyConfig(symbol, body.enabledStrategies);
      res.json({
        symbol,
        ...result,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/logs', (_req: Request, res: Response) => {
    res.json({ logs: orchestrator.getLogs() });
  });

  return router;
}
