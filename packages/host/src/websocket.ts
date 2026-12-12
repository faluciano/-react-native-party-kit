/**
 * WebSocket Server Implementation using nitro-http
 *
 * Supports: bidirectional messaging, connection/disconnect events,
 * and integration with react-native-nitro-http-server's WebSocket plugin.
 */

import { ConfigServer } from "react-native-nitro-http-server";
import type {
  ServerWebSocket,
  WebSocketConnectionRequest,
} from "react-native-nitro-http-server";
import { EventEmitter } from "./event-emitter";
import { generateId, DEFAULT_WS_PATH } from "@couch-kit/core";
import {
  DEFAULT_MAX_MESSAGE_BYTES,
  frameByteLength,
} from "./message-validation";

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
   * @deprecated No effect. The nitro-http WebSocket transport does not expose
   * server-side keepalive ping configuration, so this value is never read.
   * Application-level heartbeats are handled by the host PING/PONG protocol.
   * This field will be removed in a future major release. Do not set it.
   */
  keepaliveInterval?: number;
  /**
   * @deprecated No effect. The nitro-http WebSocket transport does not expose
   * keepalive pong-timeout configuration, so this value is never read. This
   * field will be removed in a future major release. Do not set it.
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

function closeQuietly(
  ws: ServerWebSocket,
  code: number,
  reason: string,
): Promise<void> {
  return Promise.resolve()
    .then(() => ws.close(code, reason))
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Event map for type-safe event emission. */
export type WebSocketServerEvents = {
  connection: [socketId: string];
  message: [socketId: string, message: unknown];
  disconnect: [socketId: string];
  listening: [port: number];
  error: [error: Error];
};

interface WebSocketClient {
  id: string;
  ws: ServerWebSocket;
}

export class GameWebSocketServer extends EventEmitter<WebSocketServerEvents> {
  private server: ConfigServer | null = null;
  private clients: Map<string, WebSocketClient> = new Map();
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
    // Only `port`, `debug`, and `maxMessageBytes` are honored. `maxFrameSize`,
    // `keepaliveInterval`, and `keepaliveTimeout` are deprecated no-ops: the
    // nitro-http WebSocket transport does not expose these knobs, so they are
    // intentionally ignored (see the @deprecated tags on WebSocketConfig).
  }

  private log(...args: unknown[]) {
    if (this.debug) {
      console.log(...args);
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

    this.server = new ConfigServer();

    // Register WebSocket handler for the /ws path
    this.server.onWebSocket(
      DEFAULT_WS_PATH,
      (ws: ServerWebSocket, request: WebSocketConnectionRequest) => {
        const origin = headerValue(request?.headers, "origin");
        if (!isAllowedOrigin(origin, this.allowedOrigins)) {
          this.log(`[WebSocket] Refused connection from origin ${origin}`);
          void closeQuietly(ws, 1008, "Origin not allowed");
          return;
        }
        if (this.clients.size >= this.maxConnections) {
          this.log("[WebSocket] Refused connection: server full");
          void closeQuietly(ws, 1013, "Server full");
          return;
        }

        const socketId = generateId();
        this.log(`[WebSocket] New connection: ${socketId}`, request);

        // Store the client
        this.clients.set(socketId, { id: socketId, ws });

        // Emit connection event
        this.emit("connection", socketId);

        // Handle incoming messages
        ws.onmessage = (event: { data: string | ArrayBuffer }) => {
          // Reject oversized frames before parsing to bound memory usage.
          const size = frameByteLength(event.data);
          if (size > this.maxMessageBytes) {
            this.log(
              `[WebSocket] Message from ${socketId} exceeds limit ` +
                `(${size} > ${this.maxMessageBytes} bytes), discarding`,
            );
            return;
          }

          try {
            const data =
              typeof event.data === "string"
                ? event.data
                : new TextDecoder().decode(event.data);
            const message = JSON.parse(data);
            this.emit("message", socketId, message);
          } catch (error) {
            this.log(
              `[WebSocket] Invalid JSON from ${socketId}, discarding:`,
              error,
            );
          }
        };

        // Handle disconnect
        ws.onclose = (event: {
          code: number;
          reason: string;
          wasClean: boolean;
        }) => {
          this.log(
            `[WebSocket] Client disconnected: ${socketId}`,
            event.code,
            event.reason,
          );
          this.clients.delete(socketId);
          this.emit("disconnect", socketId);
        };

        // Handle errors
        ws.onerror = (event: { message: string }) => {
          this.log(`[WebSocket] Error on ${socketId}:`, event.message);
          this.emit("error", new Error(`WebSocket error: ${event.message}`));
        };
      },
    );

    // Start the server with WebSocket plugin
    try {
      const boundPort = await this.server.start(
        this.port,
        async () => {
          // Dummy HTTP handler - we're only using WebSocket functionality
          return {
            statusCode: 404,
            body: "WebSocket server - use ws:// protocol",
          };
        },
        {
          mounts: [
            {
              type: "websocket",
              path: DEFAULT_WS_PATH,
              // The native transport buffers a whole message before handing
              // it to JS, up to 64 MB by default. Cap it at the same limit the
              // JS check enforces, so an oversized frame is refused natively
              // instead of being held in a TV's memory first.
              max_message_size: this.maxMessageBytes,
            },
          ],
        },
        "0.0.0.0", // Bind to all interfaces
      );
      // A failed bind (port in use) is reported as a port <= 0, not thrown.
      if (!(boundPort > 0)) {
        throw new Error(
          `Could not start the WebSocket server on port ${this.port}. ` +
            "Is another app using it?",
        );
      }
      this.emit("listening", this.port);
      this.log(`[WebSocket] Server listening on port ${this.port}`);
      return null;
    } catch (error) {
      this.log("[WebSocket] Failed to start server:", error);
      const failure = error instanceof Error ? error : new Error(String(error));
      this.emit("error", failure);
      return failure;
    }
  }

  public async stop() {
    if (this.server) {
      // Close all client connections
      for (const [, client] of this.clients) {
        try {
          await client.ws.close(1000, "Server shutting down");
        } catch (error) {
          this.log(
            "[WebSocket] Failed to close connection during shutdown:",
            error,
          );
        }
      }

      this.clients.clear();
      await this.server.stop();
      this.server = null;
    }
  }

  /**
   * Send data to a specific client by socket ID.
   * Silently ignores unknown socket IDs and write errors.
   */
  public send(socketId: string, data: unknown) {
    const client = this.clients.get(socketId);
    if (client) {
      try {
        const message = JSON.stringify(data);
        client.ws.send(message).catch((error: Error) => {
          this.log(`[WebSocket] Failed to send to ${socketId}:`, error);
          this.emit(
            "error",
            error instanceof Error ? error : new Error(String(error)),
          );
        });
      } catch (error) {
        this.log(`[WebSocket] Failed to serialize message:`, error);
        this.emit(
          "error",
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
  }

  /**
   * Broadcast data to all connected clients.
   * Wraps each send in try/catch so a single failed send doesn't skip remaining clients.
   */
  public broadcast(data: unknown, excludeId?: string) {
    try {
      const message = JSON.stringify(data);
      this.clients.forEach((client, id) => {
        if (id !== excludeId) {
          client.ws.send(message).catch((error: Error) => {
            this.log(`[WebSocket] Failed to broadcast to ${id}:`, error);
            // Don't abort -- continue sending to remaining clients
          });
        }
      });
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
    try {
      const message = JSON.stringify(data);
      for (const id of socketIds) {
        const client = this.clients.get(id);
        if (!client) continue;
        client.ws.send(message).catch((error: Error) => {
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
    const client = this.clients.get(socketId);
    if (!client) return;
    this.clients.delete(socketId);
    void closeQuietly(client.ws, 1000, reason ?? "Disconnected by host");
  }

  /** Returns the number of currently connected clients. */
  public get clientCount(): number {
    return this.clients.size;
  }
}
