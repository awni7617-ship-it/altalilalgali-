// Live connections on Cloudflare, with the few names Zest uses from the "ws" package.

import { EventEmitter } from 'node:events';

interface NativeSocket {
  readonly readyState: number;
  accept(): void;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  addEventListener(name: string, f: (e: { data?: unknown; code?: number; reason?: string }) => void): void;
}
declare const WebSocketPair: new () => { 0: NativeSocket; 1: NativeSocket };

/** Someone we haven't heard from for this long is gone (pages and zest-connect both say hello far more often). */
const SILENT_MS = 150_000;

/** Stands in for the visitor's network socket until we know the answer: a connection, or a refusal. */
export class Door {
  answer?: Response;
  write(text: string) {
    this.answer ??= new Response(null, { status: Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1] ?? 400) });
  }
  end(text = '') {
    this.write(text);
  }
  destroy() {
    this.write('');
  }
}

export class WebSocket extends EventEmitter {
  static OPEN = 1;
  static CLOSED = 3;
  private heard = Date.now();
  private over = false;

  constructor(private native: NativeSocket) {
    super();
    native.accept();
    native.addEventListener('message', (e) => {
      this.heard = Date.now();
      this.emit('message', typeof e.data === 'string' ? e.data : Buffer.from(e.data as ArrayBuffer));
    });
    native.addEventListener('close', (e) => {
      this.shut(e.code, e.reason);
      this.gone(e.code ?? 1005);
    });
    native.addEventListener('error', () => this.gone(1006));
  }

  get readyState() {
    return this.over ? WebSocket.CLOSED : this.native.readyState;
  }
  send(data: string) {
    try {
      this.native.send(data);
    } catch {
      this.gone(1006); // it closed a moment ago
    }
  }
  /** Cloudflare has no ping of its own, so "alive" means: heard from recently. */
  ping() {
    if (Date.now() - this.heard < SILENT_MS) this.emit('pong');
  }
  close(code = 1000, reason = '') {
    this.shut(code, reason);
    setTimeout(() => this.gone(code), 3000); // the other side may never answer
  }
  terminate() {
    this.shut(1001, 'no answer');
    this.gone(1006);
  }

  private shut(code = 1000, reason = '') {
    try {
      this.native.close(code === 1000 || (code >= 3000 && code < 5000) ? code : 1000, reason);
    } catch {
      /* closed already */
    }
  }
  private gone(code: number) {
    if (this.over) return;
    this.over = true;
    this.emit('close', code);
  }
}

export class WebSocketServer {
  constructor(_o?: unknown) {}
  handleUpgrade(_req: unknown, door: Door, _head: unknown, ready: (ws: WebSocket) => void) {
    const pair = new WebSocketPair();
    const ws = new WebSocket(pair[1]);
    door.answer = new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    ready(ws);
  }
}
