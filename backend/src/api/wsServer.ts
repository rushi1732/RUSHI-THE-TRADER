import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { TerminalOrchestrator } from '../terminalOrchestrator.js';

export function attachWebSocketServer(
  server: http.Server,
  orchestrator: TerminalOrchestrator
): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (event: string, data: unknown): void => {
    const payload = JSON.stringify({ event, data, ts: Date.now() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  orchestrator.setBroadcaster({ broadcast });

  wss.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        event: 'bootstrap',
        data: orchestrator.getBootstrapState(),
        ts: Date.now(),
      })
    );
  });

  return wss;
}
