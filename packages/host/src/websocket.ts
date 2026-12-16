/**
 * The LAN game transport: a WebSocket server on the TV.
 *
 * The sockets themselves live in the `CouchKitServer` native module (see
 * `native-module.ts`). This class owns everything the game cares about:
 * which connections are admitted, JSON in and out, and the events the
 * provider listens to.
 */

import { EventEmitter } from "./event-emitter";
import { DEFAULT_WS_PATH } from "@couch-kit/core";
import {
  DEFAULT_MAX_MESSAGE_BYTES,
  frameByteLength,
} from "./message-validation";
import { getServerModule } from "./native-module";
import type {
  CouchKitServerModule,
  ServerModuleSubscription,
} from "./native-module";

export interface WebSocketConfig {
  port: number;
  debug?: boolean;
  /**
   * Maximum size (in bytes) of an inbound client message. Frames larger than
   * this are discarded before parsing, bounding the memory a single client can
   * force the host to allocate. Defaults to {@link DEFAULT_MAX_MESSAGE_BYTES}
   * (256 KiB).
   */
  maxMessageBytes?: number;
  /**
   * Most connections held at once; one more is closed with code 1013.
   * Defaults to {@link DEFAULT_MAX_CONNECTIONS}. Bounds what any device on
   * the network can make the TV hold open.
   */
  maxConnections?: number;
  /**
   * Extra `Origin` values (exact, e.g. `"https://controller.example.com"`)
   * allowed to connect, besides pages served from the local network. See
   * {@link isAllowedOrigin}.
   */
  allowedOrigins?: readonly string[];
  /**
   * @deprecated No effect; use {@link WebSocketConfig.maxMessageBytes}, which
   * also caps what the native transport will buffer. This field will be
   * removed in a future major release. Do not set it.
   */
  maxFrameSize?: number;
  /**
   * @deprecated No effect. The native server pings a quiet connection on its
   * own schedule, and application-level heartbeats are handled by the host
   * PING/PONG protocol. This field will be removed in a future major release.
   * Do not set it.
   */
  keepaliveInterval?: number;
  /**
   * @deprecated No effect. The native server drops a connection that answers
   * no ping on its own schedule. This field will be removed in a future major
   * release. Do not set it.
   */
  keepaliveTimeout?: number;
}

/** Default for {@link WebSocketConfig.maxConnections}. */
export const DEFAULT_MAX_CONNECTIONS = 64;

/** Whether a hostname is on the local network: where a controller page comes from. */
function isLocalHostname(hostname: string): boolean {
  if (hostname === "localhost" || hostname.endsWith(".local")) return true;
  if (hostname === "[::1]") return true;
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return false;
  }
  const [a, b] = parts.map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

/**
 * Whether a WebSocket upgrade with this `Origin` header may connect.
 *
 * Browsers send the page's origin and let any page open a socket to any
 * address, so without this check a website a guest happens to have open could
 * join the game on the TV and read its state. Allowed: no `Origin` at all
 * (native apps, CLI tools, bots), a page served from the local network (the
 * TV's own controller at `http://<tv-ip>:8080`, a dev server on a laptop), and
 * anything listed in `allowedOrigins`. A public website, and the opaque
 * `null` origin of sandboxed frames and `data:` pages, are refused.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  allowedOrigins: readonly string[] = [],
): boolean {
  if (origin === undefined || origin === "") return true;
  if (allowedOrigins.includes(origin)) return true;
  const match = /^[a-z][a-z0-9+.-]*:\/\/(\[[^\]]*\]|[^/:?#]*)/i.exec(origin);
  if (!match) return false;
  return isLocalHostname(match[1].toLowerCase());
}

function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) return headers[key];
  }
  return undefined;
}

/** Event map for type-safe event emission. */
export type WebSocketServerEvents = {
  connection: [socketId: string];
  message: [socketId: string, message: unknown];
  disconnect: [socketId: string];
  listening: [port: number];
  error: [error: Error];
};

export class GameWebSocketServer extends EventEmitter<WebSocketServerEvents> {
  private native: CouchKitServerModule | null = null;
  private subscriptions: ServerModuleSubscription[] = [];
  /** Admitted connections. The socket id is the native connection id. */
  private clients: Set<string> = new Set();
  /** Disconnected by the host, native close not yet confirmed. */
  private closing: Set<string> = new Set();
  private port: number;
  private debug: boolean;
  private maxMessageBytes: number;
  private maxConnections: number;
  private allowedOrigins: readonly string[];

  constructor(config: WebSocketConfig) {
    super();
    this.port = config.port;
    this.debug = !!config.debug;
    this.maxMessageBytes = config.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
    this.maxConnections = config.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
    this.allowedOrigins = config.allowedOrigins ?? [];
    // `maxFrameSize`, `keepaliveInterval`, and `keepaliveTimeout` are
    // deprecated no-ops (see the @deprecated tags on WebSocketConfig).
  }

  private log(...args: unknown[]) {
    if (this.debug) {
      console.log(...args);
    }
  }

  /** Closes a connection; a failure to do so is nobody's problem. */
  private closeQuietly(connectionId: string, code: number, reason: string) {
    const native = this.native;
    if (!native) return;
    // Called at once, not deferred: the native module runs calls in the order
    // they are made, so a message sent just before this still goes out first.
    try {
      native.close(connectionId, code, reason).catch(() => undefined);
    } catch {
      // Nothing useful to do about a connection that will not close.
    }
  }

  /**
   * Starts listening. Never throws: a failure (the port is taken, say) is
   * emitted as `error` and also returned, so a caller can tell a server that
   * never came up from errors on individual connections.
   *
   * @returns `null` once listening, or the error that stopped it starting.
   */
  public async start(): Promise<Error | null> {
    this.log(`[WebSocket] Starting server on port ${this.port}...`);

    try {
      const native = getServerModule();
      this.native = native;
      this.subscriptions = [
        native.addListener("onWebSocketOpen", (event) => {
          const { connectionId } = event;
          const origin = headerValue(event.headers, "origin");
          if (!isAllowedOrigin(origin, this.allowedOrigins)) {
            this.log(`[WebSocket] Refused connection from origin ${origin}`);
            this.closeQuietly(connectionId, 1008, "Origin not allowed");
            return;
          }
          if (this.clients.size >= this.maxConnections) {
            this.log("[WebSocket] Refused connection: server full");
            this.closeQuietly(connectionId, 1013, "Server full");
            return;
          }
          this.log(`[WebSocket] New connection: ${connectionId}`, event);
          this.clients.add(connectionId);
          this.emit("connection", connectionId);
        }),

        native.addListener("onWebSocketMessage", (event) => {
          const { connectionId } = event;
          // A refused connection, or one the host has already disconnected.
          if (!this.clients.has(connectionId)) return;

          // The native server refuses a larger message before reading it.
          // This check keeps the limit true even if that ever changes.
          const size = frameByteLength(event.data);
          if (size > this.maxMessageBytes) {
            this.log(
              `[WebSocket] Message from ${connectionId} exceeds limit ` +
                `(${size} > ${this.maxMessageBytes} bytes), discarding`,
            );
            return;
          }

          try {
            const message = JSON.parse(event.data);
            this.emit("message", connectionId, message);
          } catch (error) {
            this.log(
              `[WebSocket] Invalid JSON from ${connectionId}, discarding:`,
              error,
            );
          }
        }),

        native.addListener("onWebSocketClose", (event) => {
          const { connectionId } = event;
          // Refused connections were never announced, so are not reported
          // as leaving either. One the host disconnected is: this event is
          // what confirms it is gone.
          const wasClient = this.clients.delete(connectionId);
          const wasClosing = this.closing.delete(connectionId);
          if (!wasClient && !wasClosing) return;
          this.log(
            `[WebSocket] Client disconnected: ${connectionId}`,
            event.code,
            event.reason,
          );
          this.emit("disconnect", connectionId);
        }),

        native.addListener("onWebSocketError", (event) => {
          this.log(
            `[WebSocket] Error on ${event.connectionId}:`,
            event.message,
          );
          this.emit("error", new Error(`WebSocket error: ${event.message}`));
        }),
      ];

      await native.startWebSocketServer(
        this.port,
        DEFAULT_WS_PATH,
        // The native server holds a whole message before handing it to JS.
        // Capped here, an oversized one is refused natively instead of being
        // held in a TV's memory first.
        this.maxMessageBytes,
        "0.0.0.0", // Bind to all interfaces
      );
      this.emit("listening", this.port);
      this.log(`[WebSocket] Server listening on port ${this.port}`);
      return null;
    } catch (error) {
      this.log("[WebSocket] Failed to start server:", error);
      this.removeSubscriptions();
      this.native = null;
      const failure = error instanceof Error ? error : new Error(String(error));
      this.emit("error", failure);
      return failure;
    }
  }

  private removeSubscriptions() {
    for (const subscription of this.subscriptions) subscription.remove();
    this.subscriptions = [];
  }

  public async stop() {
    const native = this.native;
    if (!native) return;
    this.native = null;
    // Unsubscribed first: connections dropped by the shutdown are not
    // players leaving.
    this.removeSubscriptions();
    this.clients.clear();
    this.closing.clear();
    // The native server tells each phone it is shutting down (code 1001).
    await native.stopWebSocketServer();
  }

  /** Hands one serialized message to the native server for one connection. */
  private deliver(
    native: CouchKitServerModule,
    connectionId: string,
    message: string,
    onError: (error: Error) => void,
  ) {
    const fail = (error: unknown) =>
      onError(error instanceof Error ? error : new Error(String(error)));
    // Called at once, not deferred, so messages reach the native module in
    // the order the game sent them. A resolved `false` is not an error: the
    // connection is gone or being dropped, and its close event says so.
    try {
      native.send(connectionId, message).catch(fail);
    } catch (error) {
      fail(error);
    }
  }

  /**
   * Send data to a specific client by socket ID.
   * Silently ignores unknown socket IDs and write errors.
   */
  public send(socketId: string, data: unknown) {
    const native = this.native;
    if (!native || !this.clients.has(socketId)) return;
    try {
      const message = JSON.stringify(data);
      this.deliver(native, socketId, message, (error) => {
        this.log(`[WebSocket] Failed to send to ${socketId}:`, error);
        this.emit("error", error);
      });
    } catch (error) {
      this.log(`[WebSocket] Failed to serialize message:`, error);
      this.emit(
        "error",
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Broadcast data to all connected clients.
   * A failed send to one client doesn't skip the remaining clients.
   */
  public broadcast(data: unknown, excludeId?: string) {
    const native = this.native;
    if (!native) return;
    try {
      const message = JSON.stringify(data);
      for (const id of this.clients) {
        if (id === excludeId) continue;
        this.deliver(native, id, message, (error) => {
          this.log(`[WebSocket] Failed to broadcast to ${id}:`, error);
        });
      }
    } catch (error) {
      this.log(`[WebSocket] Failed to serialize broadcast message:`, error);
      this.emit(
        "error",
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Send the same data to each of `socketIds`, serializing it once.
   * Unknown IDs are skipped; a failed send doesn't skip the remaining clients.
   */
  public multicast(socketIds: Iterable<string>, data: unknown) {
    const native = this.native;
    if (!native) return;
    try {
      const message = JSON.stringify(data);
      for (const id of socketIds) {
        if (!this.clients.has(id)) continue;
        this.deliver(native, id, message, (error) => {
          this.log(`[WebSocket] Failed to send to ${id}:`, error);
        });
      }
    } catch (error) {
      this.log(`[WebSocket] Failed to serialize multicast message:`, error);
      this.emit(
        "error",
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  /**
   * Closes a specific client connection cleanly.
   * Silently ignores unknown socket IDs and close errors.
   */
  public disconnect(socketId: string, reason?: string): void {
    if (!this.clients.delete(socketId)) return;
    this.closing.add(socketId);
    this.closeQuietly(socketId, 1000, reason ?? "Disconnected by host");
  }

  /** Returns the number of currently connected clients. */
  public get clientCount(): number {
    return this.clients.size;
  }
}
