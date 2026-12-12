import { Command } from "commander";
import { MessageTypes, generateId } from "@couch-kit/core";
import { DEFAULT_SIMULATE_URL } from "../defaults";

/** Whether `value` is a valid `ws://` or `wss://` URL. */
export function isValidWebSocketUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "ws:" || parsed.protocol === "wss:";
  } catch {
    return false;
  }
}

/**
 * Builds the relay WebSocket URL for `roomId`, matching `relayRoomUrl` in
 * `@couch-kit/client` (`/r/<roomId>`), while leaving URLs that already carry a
 * `/r/<room>` path or `?room=` parameter untouched.
 */
export function buildRelaySocketUrl(relayUrl: string, roomId: string): string {
  const parsed = new URL(relayUrl);
  const pathSegments = parsed.pathname.split("/").filter(Boolean);
  if (
    (pathSegments[0] === "r" && Boolean(pathSegments[1])) ||
    parsed.searchParams.has("room")
  ) {
    return relayUrl;
  }
  const [rawBase, query] = relayUrl.split("?", 2);
  const base = (rawBase ?? "").replace(/\/+$/, "");
  const path = `${base}/r/${encodeURIComponent(roomId)}`;
  return query ? `${path}?${query}` : path;
}

/** Formats the relay `JOIN_ROOM` control frame. */
export function createRelayJoinRoomFrame(roomId: string): string {
  return JSON.stringify({
    type: "JOIN_ROOM",
    roomId,
  });
}

/** Wraps a Couch Kit game message in a relay `DATA` envelope. */
export function wrapRelayDataFrame(
  roomId: string,
  gameMessage: unknown,
): string {
  return JSON.stringify({
    type: "DATA",
    roomId,
    data: JSON.stringify(gameMessage),
  });
}

export const simulateCommand = new Command("simulate")
  .description("Spawns headless bots to simulate players")
  .option("-n, --count <number>", "Number of bots", "4")
  .option("-u, --url <url>", "WebSocket URL of host", DEFAULT_SIMULATE_URL)
  .option("--relay <url>", "Relay WebSocket URL (use with --room)")
  .option("--room <code>", "Room code on the relay server (use with --relay)")
  .option("-i, --interval <ms>", "Action interval in ms", "1000")
  .option("-a, --action <type>", "Action type bots send", "RANDOM_ACTION")
  .option(
    "-p, --payload <json>",
    "JSON payload for bot actions (default: random number)",
  )
  .action(async (options) => {
    const count = parseWholeNumber(options.count);
    const url = String(options.url ?? "");
    const interval = parseWholeNumber(options.interval);
    const actionType = String(options.action ?? "RANDOM_ACTION").trim();

    const hasRelay = options.relay !== undefined;
    const hasRoom = options.room !== undefined;

    if (count === null) {
      console.error(
        `Error: --count must be a whole number, got "${options.count}"`,
      );
      process.exit(1);
      return;
    }
    if (interval === null) {
      console.error(
        `Error: --interval must be a whole number of milliseconds, got "${options.interval}"`,
      );
      process.exit(1);
      return;
    }
    if (hasRelay && !hasRoom) {
      console.error("Error: --relay requires --room <code>");
      process.exit(1);
      return;
    }
    if (hasRoom && !hasRelay) {
      console.error("Error: --room requires --relay <url>");
      process.exit(1);
      return;
    }

    const relayMode = hasRelay && hasRoom;
    let targetUrl = url;
    let roomId = "";

    if (relayMode) {
      const relayUrl = String(options.relay).trim();
      roomId = String(options.room).trim().toUpperCase();
      if (!isValidWebSocketUrl(relayUrl)) {
        console.error(
          `Error: --relay must be a valid ws:// or wss:// URL, got "${options.relay}"`,
        );
        process.exit(1);
        return;
      }
      if (!roomId) {
        console.error("Error: --room must be a non-empty room code");
        process.exit(1);
        return;
      }
      targetUrl = buildRelaySocketUrl(relayUrl, roomId);
    } else if (!isValidWebSocketUrl(url)) {
      console.error(
        `Error: --url must be a valid ws:// or wss:// URL, got "${url}"`,
      );
      process.exit(1);
      return;
    }

    if (!actionType) {
      console.error("Error: --action must be a non-empty action type");
      process.exit(1);
      return;
    }

    let hasCustomPayload = false;
    let customPayload: unknown;
    if (options.payload !== undefined) {
      try {
        customPayload = JSON.parse(options.payload);
        hasCustomPayload = true;
      } catch {
        console.error(
          `Error: --payload must be valid JSON, got "${options.payload}"`,
        );
        process.exit(1);
        return;
      }
    }

    if (relayMode) {
      console.log(
        `Spawning ${count} bots joining room ${roomId} via relay ${targetUrl}...`,
      );
    } else {
      console.log(`Spawning ${count} bots connecting to ${url}...`);
    }
    if (count === 0) return;

    const bots: WebSocket[] = [];
    const intervals = new Set<ReturnType<typeof setInterval>>();
    let closed = 0;
    let everConnected = false;
    let aborted = false;

    const handleSigint = () => {
      if (aborted) return;
      aborted = true;
      process.off("SIGINT", handleSigint);
      console.log("\nStopping bots...");
      intervals.forEach((id) => clearInterval(id));
      intervals.clear();
      bots.forEach((b) => b.close());
      process.exit();
    };
    process.on("SIGINT", handleSigint);

    for (let i = 0; i < count; i++) {
      if (aborted) break;

      const secret = generateId();
      const ws = new WebSocket(targetUrl);
      let botInterval: ReturnType<typeof setInterval> | null = null;
      let socketOpened = false;
      let joinedRelayRoom = false;

      const clearBotInterval = () => {
        if (botInterval !== null) {
          clearInterval(botInterval);
          intervals.delete(botInterval);
          botInterval = null;
        }
      };

      const sendGameMessage = (gameMessage: unknown) => {
        if (relayMode) {
          ws.send(wrapRelayDataFrame(roomId, gameMessage));
        } else {
          ws.send(JSON.stringify(gameMessage));
        }
      };

      const startGameSession = () => {
        sendGameMessage({
          type: MessageTypes.JOIN,
          payload: { name: `Bot ${i}`, avatar: "bot", secret },
        });

        botInterval = setInterval(
          () => {
            if (ws.readyState === WebSocket.OPEN) {
              sendGameMessage({
                type: MessageTypes.ACTION,
                payload: {
                  type: actionType,
                  payload: hasCustomPayload ? customPayload : Math.random(),
                },
              });
            }
          },
          interval + Math.random() * 500,
        ); // Add jitter

        intervals.add(botInterval);
      };

      const handleGameMessage = (msg: {
        type?: unknown;
        payload?: { playerId?: unknown; message?: unknown };
      }) => {
        if (msg.type === MessageTypes.WELCOME) {
          console.log(`[Bot ${i}] Joined as ${msg.payload?.playerId}`);
        } else if (msg.type === MessageTypes.ERROR) {
          console.error(`[Bot ${i}] Server error: ${msg.payload?.message}`);
        }
      };

      ws.addEventListener("open", () => {
        if (aborted) {
          ws.close();
          return;
        }

        socketOpened = true;
        console.log(`[Bot ${i}] Connected`);

        if (relayMode) {
          ws.send(createRelayJoinRoomFrame(roomId));
        } else {
          everConnected = true;
          startGameSession();
        }
      });

      ws.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(
            typeof event.data === "string" ? event.data : event.data.toString(),
          );
          if (relayMode) {
            if (msg.type === "ROOM_JOINED") {
              console.log(
                `[Bot ${i}] Joined relay room ${msg.roomId ?? roomId}`,
              );
              if (!joinedRelayRoom) {
                joinedRelayRoom = true;
                everConnected = true;
                startGameSession();
              }
            } else if (msg.type === "DATA" && typeof msg.data === "string") {
              handleGameMessage(JSON.parse(msg.data));
            } else if (msg.type === "ERROR") {
              const code = typeof msg.code === "string" ? msg.code : "UNKNOWN";
              const message =
                typeof msg.message === "string"
                  ? msg.message
                  : "Unknown relay error";
              console.error(`[Bot ${i}] Relay error (${code}): ${message}`);
              if (!joinedRelayRoom) {
                ws.close();
              }
            }
          } else {
            handleGameMessage(msg);
          }
        } catch {
          // Ignore unparseable messages
        }
      });

      ws.addEventListener("close", () => {
        clearBotInterval();
        console.log(`[Bot ${i}] Disconnected`);
        // Once every bot is gone there is nothing left to simulate: exit
        // instead of idling forever (failing if none ever connected).
        if (!aborted && ++closed === count) {
          process.off("SIGINT", handleSigint);
          intervals.forEach((id) => clearInterval(id));
          intervals.clear();
          process.exit(everConnected ? 0 : 1);
        }
      });

      ws.addEventListener("error", () => {
        if (socketOpened || everConnected) {
          console.error(`[Bot ${i}] Connection error`);
          return;
        }
        if (relayMode) {
          console.error(
            `[Bot ${i}] Could not connect to relay ${targetUrl}. Is the relay server running?`,
          );
          return;
        }
        console.error(
          `[Bot ${i}] Could not connect to ${url}. Is the host running? ` +
            "The WebSocket port is the host's HTTP port + 2 (8082 by default) and the path is /ws.",
        );
      });

      bots.push(ws);
      if (aborted) break;
      // Stagger connections slightly
      await new Promise((r) => setTimeout(r, 100));
    }
  });

/** A non-negative integer from a CLI string, or `null` if it is not one. */
function parseWholeNumber(value: string): number | null {
  if (!/^\d+$/.test(String(value).trim())) return null;
  return Number(value);
}
