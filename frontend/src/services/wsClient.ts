export type WsMessageHandler = (event: string, data: unknown) => void;

export class TerminalWsClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: number | null = null;
  private backoffMs = 1500;
  private everOpened = false;
  private preOpenFailures = 0;

  constructor(
    private readonly onMessage: WsMessageHandler,
    private readonly onConnectionChange: (connected: boolean) => void
  ) {}

  connect(): void {
    this.closed = false;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.everOpened = true;
      this.preOpenFailures = 0;
      this.backoffMs = 1500;
      this.onConnectionChange(true);
    };

    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as { event?: string; data?: unknown };
        if (parsed.event) {
          this.onMessage(parsed.event, parsed.data);
        }
      } catch {
        // ignore malformed frame
      }
    };

    ws.onclose = () => {
      this.onConnectionChange(false);
      if (this.closed) return;
      if (!this.everOpened) {
        this.preOpenFailures += 1;
        // On serverless hosts (e.g. Vercel) without persistent WS, stop retrying after 2 probes
        if (this.preOpenFailures >= 2) return;
      }
      this.reconnectTimer = window.setTimeout(() => {
        this.backoffMs = Math.min(this.backoffMs * 1.5, 10_000);
        this.connect();
      }, this.backoffMs);
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  disconnect(): void {
    this.closed = true;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }
}
