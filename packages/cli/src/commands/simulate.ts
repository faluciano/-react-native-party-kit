import { Command } from "commander";
import { MessageTypes, generateId } from "@couch-kit/core";
import { DEFAULT_SIMULATE_URL } from "../defaults";

export const simulateCommand = new Command("simulate")
  .description("Spawns headless bots to simulate players")
  .option("-n, --count <number>", "Number of bots", "4")
  .option("-u, --url <url>", "WebSocket URL of host", DEFAULT_SIMULATE_URL)
  .option("-i, --interval <ms>", "Action interval in ms", "1000")
  .action(async (options) => {
    const count = parseWholeNumber(options.count);
    const url = options.url;
    const interval = parseWholeNumber(options.interval);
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

    console.log(`Spawning ${count} bots connecting to ${url}...`);

    const bots: WebSocket[] = [];
    const intervals: ReturnType<typeof setInterval>[] = [];
    let closed = 0;
    let everConnected = false;

    for (let i = 0; i < count; i++) {
      const secret = generateId();
      const ws = new WebSocket(url);

      ws.addEventListener("open", () => {
        console.log(`[Bot ${i}] Connected`);
        everConnected = true;

        // Join
        ws.send(
          JSON.stringify({
            type: MessageTypes.JOIN,
            payload: { name: `Bot ${i}`, avatar: "bot", secret },
          }),
        );

        // Random Actions Loop
        const id = setInterval(
          () => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: MessageTypes.ACTION,
                  payload: { type: "RANDOM_ACTION", payload: Math.random() },
                }),
              );
            }
          },
          interval + Math.random() * 500,
        ); // Add jitter

        intervals.push(id);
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
        console.log(`[Bot ${i}] Disconnected`);
        // Once every bot is gone there is nothing left to simulate: exit
        // instead of idling forever (failing if none ever connected).
        if (++closed === count) {
          intervals.forEach((id) => clearInterval(id));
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
      // Stagger connections slightly
      await new Promise((r) => setTimeout(r, 100));
    }

    process.on("SIGINT", () => {
      console.log("\nStopping bots...");
      intervals.forEach((id) => clearInterval(id));
      bots.forEach((b) => b.close());
      process.exit();
    });
  });

/** A non-negative integer from a CLI string, or `null` if it is not one. */
function parseWholeNumber(value: string): number | null {
  if (!/^\d+$/.test(String(value).trim())) return null;
  return Number(value);
}
