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

export const simulateCommand = new Command("simulate")
  .description("Spawns headless bots to simulate players")
  .option("-n, --count <number>", "Number of bots", "4")
  .option("-u, --url <url>", "WebSocket URL of host", DEFAULT_SIMULATE_URL)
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
    if (!isValidWebSocketUrl(url)) {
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

    console.log(`Spawning ${count} bots connecting to ${url}...`);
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
      const ws = new WebSocket(url);
      let botInterval: ReturnType<typeof setInterval> | null = null;
      const clearBotInterval = () => {
        if (botInterval !== null) {
          clearInterval(botInterval);
          intervals.delete(botInterval);
          botInterval = null;
        }
      };

      ws.addEventListener("open", () => {
        if (aborted) {
          ws.close();
          return;
        }

        console.log(`[Bot ${i}] Connected`);
        everConnected = true;

        // Join
        ws.send(
          JSON.stringify({
            type: MessageTypes.JOIN,
            payload: { name: `Bot ${i}`, avatar: "bot", secret },
          }),
        );

        // Actions loop
        botInterval = setInterval(
          () => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: MessageTypes.ACTION,
                  payload: {
                    type: actionType,
                    payload: hasCustomPayload ? customPayload : Math.random(),
                  },
                }),
              );
            }
          },
          interval + Math.random() * 500,
        ); // Add jitter

        intervals.add(botInterval);
      });

      ws.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(
            typeof event.data === "string" ? event.data : event.data.toString(),
          );
          if (msg.type === MessageTypes.WELCOME) {
            console.log(`[Bot ${i}] Joined as ${msg.payload.playerId}`);
          } else if (msg.type === MessageTypes.ERROR) {
            console.error(`[Bot ${i}] Server error: ${msg.payload.message}`);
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
        if (everConnected) {
          console.error(`[Bot ${i}] Connection error`);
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
