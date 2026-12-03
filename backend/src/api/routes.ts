import { Router, type Request, type Response } from 'express';
import {
  SUPPORTED_ASSETS,
  SUPPORTED_TIMEFRAMES,
  type AssetSymbol,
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
    const tf = parseTimeframe(req.body?.timeframe, '15m');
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
    const tf = parseTimeframe(req.body?.timeframe, '15m');
    const report = orchestrator.runManualBacktest(symbol, tf);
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

  router.get('/logs', (_req: Request, res: Response) => {
    res.json({ logs: orchestrator.getLogs() });
  });

  return router;
}
