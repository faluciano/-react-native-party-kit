/**
 * Couch Kit relay server (Bun-native, zero runtime dependencies).
 *
 * A small, game-agnostic WebSocket relay: hosts create rooms, phones join them,
 * and JSON envelopes are routed between them by {@link RelayRooms}. Deploy one
 * instance and point every game's display + phones at it (see README).
 */
import { clientIp } from "./client-ip";
import { FailedJoinGuard } from "./join-guard";
import {
  RelayRooms,
  ROOM_NOT_FOUND_REASON,
  type RelayConnection,
} from "./rooms";

interface SocketData {
  id: string;
  ip: string;
  conn: RelayConnection | null;
}

const rooms = new RelayRooms();
const port = Number(process.env.PORT ?? 8787);

/**
 * Optional origin allowlist. Set `ALLOWED_ORIGINS` (comma-separated) to reject
 * WebSocket upgrades from other origins; unset means allow any origin (the
 * default, since displays run on varying Vercel URLs).
 */
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

/** Max concurrent connections per client IP (socket-exhaustion bound). */
const maxConnectionsPerIp = Number(process.env.MAX_CONNECTIONS_PER_IP ?? 50);

/**
 * Header carrying the real client address behind a proxy, or unset to use the
 * socket's peer address. See {@link clientIp}.
 */
const trustProxyHeader = process.env.TRUST_PROXY_HEADER;

/** Live connection count per IP, used to cap concurrent sockets. */
const ipCounts = new Map<string, number>();

/**
 * Refuses an address whose joins keep naming rooms that do not exist: more
 * than `MAX_FAILED_JOINS_PER_MINUTE` (default 10) blocks it for a minute.
 */
const joinGuard = new FailedJoinGuard(
  Number(process.env.MAX_FAILED_JOINS_PER_MINUTE ?? 10),
);

function originAllowed(req: Request): boolean {
  if (allowedOrigins.length === 0) return true;
  const origin = req.headers.get("origin");
  return origin !== null && allowedOrigins.includes(origin);
}

const server = Bun.serve<SocketData>({
  port,
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      return new Response("ok", { status: 200 });
    }

    if (!originAllowed(req)) {
      return new Response("Forbidden origin", { status: 403 });
    }

    const ip = clientIp(
      req.headers,
      server.requestIP(req)?.address,
      trustProxyHeader,
    );
    if ((ipCounts.get(ip) ?? 0) >= maxConnectionsPerIp) {
      return new Response("Too many connections", { status: 429 });
    }
    if (joinGuard.blocked(ip)) {
      return new Response("Too many failed joins", { status: 429 });
    }

    const upgraded = server.upgrade(req, {
      data: { id: crypto.randomUUID(), ip, conn: null },
    });
    if (upgraded) return undefined;
    return new Response("Couch Kit relay", { status: 200 });
  },
  websocket: {
    // Above the core's MAX_MESSAGE_BYTES (256 KiB), so an oversized message
    // still gets the core's MESSAGE_TOO_LARGE answer, as on the Worker. Only a
    // frame beyond this hard cap is cut off by Bun itself, with a 1006 close —
    // which a display would read as a network drop. Clients never send one:
    // the display refuses to send frames over 256 KiB.
    maxPayloadLength: 512 * 1024,
    // Game state broadcasts are JSON and highly repetitive — a card game's
    // ruleset alone compresses ~84%. The relay forwards opaque envelopes, so
    // it can compress every payload without understanding any of them.
    perMessageDeflate: true,
    open(ws) {
      ipCounts.set(ws.data.ip, (ipCounts.get(ws.data.ip) ?? 0) + 1);
      ws.data.conn = {
        id: ws.data.id,
        send: (data: string) => ws.send(data),
        close: (code: number, reason: string) => ws.close(code, reason),
      };
    },
    message(ws, message) {
      if (!ws.data.conn) return;
      let close: ReturnType<typeof rooms.handleMessage>;
      try {
        close = rooms.handleMessage(
          ws.data.conn,
          typeof message === "string" ? message : message.toString(),
        );
      } catch (error) {
        // One process holds every room: a bug reached by one client's frame
        // must cost that client its socket, not end everyone's game.
        console.error("[relay] message handler failed:", error);
        ws.close(1011, "Internal error");
        return;
      }
      // Abusive load and dead-end joins are both shed by closing the socket;
      // the core already sent the matching ERROR frame.
      if (close) {
        if (close.reason === ROOM_NOT_FOUND_REASON) joinGuard.fail(ws.data.ip);
        ws.close(close.code, close.reason);
      }
    },
    close(ws, code) {
      const next = (ipCounts.get(ws.data.ip) ?? 1) - 1;
      if (next <= 0) ipCounts.delete(ws.data.ip);
      else ipCounts.set(ws.data.ip, next);
      // 1006: the socket died without a close frame — a dropped network, not
      // a host deciding to leave — so its room waits for it to resume.
      if (ws.data.conn) {
        rooms.handleClose(ws.data.conn, { abnormal: code === 1006 });
      }
    },
  },
});

// End rooms whose host dropped and never came back. Once a second is plenty
// against a grace period measured in tens of seconds.
setInterval(() => rooms.expireAbandonedRooms(), 1000);
setInterval(() => joinGuard.sweep(), 60_000);

console.log(`Couch Kit relay listening on :${server.port}`);
