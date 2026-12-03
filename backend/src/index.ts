import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiRouter } from './api/routes.js';
import { attachWebSocketServer } from './api/wsServer.js';
import { config } from './config/env.js';
import { TerminalDatabase } from './db/database.js';
import { TerminalOrchestrator } from './terminalOrchestrator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isServerless = Boolean(process.env.VERCEL);

const db = new TerminalDatabase(config.dbPath, config.paperInitialBalanceUsd);
const orchestrator = new TerminalOrchestrator(db);

const app = express();
app.use(cors());
app.use(express.json());

if (isServerless) {
  app.use(async (_req, _res, next) => {
    try {
      await orchestrator.ensureServerlessReady();
      next();
    } catch (err) {
      next(err);
    }
  });
}

const apiRouter = createApiRouter(orchestrator);
app.use('/api', apiRouter);
if (isServerless) {
  // Support both /api/* and stripped /* paths when routed via Vercel Services
  app.use('/', apiRouter);
}

// Serve built frontend bundle when running as unified local Node server
if (!isServerless) {
  const frontendCandidates = [
    path.resolve(__dirname, '../../frontend/dist'),
    path.resolve(__dirname, '../../../../frontend/dist'),
    path.resolve(process.cwd(), 'frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
  ];
  const frontendDist = frontendCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (frontendDist) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = attachWebSocketServer(server, orchestrator);

  server.listen(config.port, () => {
    console.log(`[terminal] Backend API + WebSocket listening on http://localhost:${config.port}`);
  });

  orchestrator.start().catch((err) => {
    console.error('[terminal] Startup error:', err);
  });

  const shutdown = () => {
    console.log('[terminal] Shutting down gracefully...');
    orchestrator.stop();
    wss.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

export default app;
