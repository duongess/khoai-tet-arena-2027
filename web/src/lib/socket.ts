import type { JoinedMessage, PowerUpType, ServerMessage } from "./types";

export type SocketRole = "player" | "tv" | "host";
export type SocketStatus = "disconnected" | "connecting" | "connected";

export interface SocketClientOptions {
  role?: SocketRole;
  name?: string;
  url?: string;
  onMessage?: (message: ServerMessage) => void;
  onStatusChange?: (status: SocketStatus) => void;
}

const SESSION_KEY = "session_id";
const MIN_RETRY_MS = 500;
const MAX_RETRY_MS = 10_000;

export function resolveWebSocketUrl(override = process.env.NEXT_PUBLIC_WS_URL): string {
  if (typeof window === "undefined") {
    throw new Error("WebSocket connections require a browser window");
  }
  const source = override?.trim() || `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`;
  const url = new URL(source, window.location.href);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error("NEXT_PUBLIC_WS_URL must use ws:// or wss://");
  }
  if (url.pathname === "/") url.pathname = "/ws";
  return url.toString();
}

export function resolveHistoryUrl(): string {
  const url = new URL(resolveWebSocketUrl());
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "/api/history";
  url.search = "";
  return url.toString();
}

/** Browser-only WebSocket adapter. Rejoining always precedes action messages. */
export class SocketClient {
  onMessage?: (message: ServerMessage) => void;
  onStatusChange?: (status: SocketStatus) => void;

  private socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryMs = MIN_RETRY_MS;
  private stopped = true;
  private joined = false;
  private joinSent = false;
  private role: SocketRole;
  private name?: string;
  private url?: string;
  private _sessionId: string | null = null;
  private playerSessionId: string | null = null;
  private _status: SocketStatus = "disconnected";

  constructor(options: SocketClientOptions = {}) {
    this.role = options.role ?? "player";
    this.name = options.name;
    this.url = options.url;
    this.onMessage = options.onMessage;
    this.onStatusChange = options.onStatusChange;
    if (this.role === "player" && typeof window !== "undefined") {
      try {
        this.playerSessionId = window.localStorage.getItem(SESSION_KEY);
        this._sessionId = this.playerSessionId;
      } catch {
        // Private browsing can disable storage; the connection still works.
      }
    }
  }

  get status(): SocketStatus { return this._status; }
  get sessionId(): string | null { return this._sessionId; }

  connect(): void {
    if (this.socket || typeof window === "undefined") return;
    this.stopped = false;
    this.setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(resolveWebSocketUrl(this.url));
    } catch {
      this.setStatus("disconnected");
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.sendJoin();
    };
    socket.onmessage = (event: MessageEvent) => {
      if (this.socket !== socket || typeof event.data !== "string") return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      if (!message || typeof message !== "object" || typeof message.type !== "string") return;
      if (message.type === "joined") {
        this.acceptJoin(message);
      }
      this.onMessage?.(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.joined = false;
      this.joinSent = false;
      this.setStatus("disconnected");
      this.scheduleReconnect();
    };
  }

  /** Stop reconnecting and release the current socket. */
  disconnect(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    this.joined = false;
    this.joinSent = false;
    socket?.close();
    this.setStatus("disconnected");
  }

  /** Join once connected, or start a connection if one is not open yet. */
  join(role: SocketRole = this.role, name: string | undefined = this.name): void {
    if (this.role !== role && this.socket) {
      this.disconnect();
    }
    this.role = role;
    this.name = name;
    if (!this.socket) this.connect();
    else if (this.socket.readyState === WebSocket.OPEN && !this.joined) this.sendJoin();
  }

  sendInput(x: number, y: number): void {
    const length = Math.hypot(x, y);
    if (!Number.isFinite(length)) return;
    const scale = Math.max(1, length);
    // Leave room for floating point rounding in the server's squared-length check.
    const margin = 1 - 1e-12;
    this.send({ type: "input", x: (x / scale) * margin, y: (y / scale) * margin });
  }

  useItem(itemType: PowerUpType): void { this.send({ type: "use_item", itemType }); }
  recallNpc(npcId: number): void { this.send({ type: "recall_npc", npcId }); }
  setReady(name: string, color: string, ready: boolean): void {
    this.send({ type: "ready", name, color, ready });
  }
  hostStart(durationSec?: number, budget?: number): void {
    this.send({ type: "host:start", ...(durationSec !== undefined && { durationSec }), ...(budget !== undefined && { budget }) });
  }
  hostEnd(): void { this.send({ type: "host:end" }); }
  hostConfig(durationSec: number, budget: number | undefined, botCount: number): void {
    this.send({ type: "host:config", durationSec, ...(budget !== undefined && { budget }), botCount });
  }
  hostReset(): void { this.send({ type: "host:reset" }); }

  private sendJoin(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.joinSent) return;
    this.joinSent = true;
    this.socket.send(JSON.stringify({
      type: "join", role: this.role,
      ...(this.name && { name: this.name }),
      ...(this.role === "player" && this.playerSessionId && { sessionId: this.playerSessionId }),
    }));
  }

  private acceptJoin(message: JoinedMessage): void {
    this.joined = true;
    this._sessionId = message.sessionId;
    if (this.role === "player") {
      this.playerSessionId = message.sessionId;
      try {
        window.localStorage.setItem(SESSION_KEY, message.sessionId);
      } catch {
        // Storage is optional for the current connection.
      }
    }
    this.retryMs = MIN_RETRY_MS;
    this.setStatus("connected");
  }

  private send(message: object): void {
    if (this.joined && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }

  private setStatus(status: SocketStatus): void {
    if (this._status === status) return;
    this._status = status;
    this.onStatusChange?.(status);
  }
}
