import { Command } from "commander";
import { createRequire } from "node:module";
import { DEFAULT_SIMULATE_URL } from "./defaults";

const require = createRequire(import.meta.url);
const { version } = require("../package.json");

/**
 * The top-level program. Each command is a thin proxy that lazily imports the
 * real command (from `./commands`) and forwards the parsed options to it, so
 * `--help` stays fast. The proxies must declare every option the real command
 * accepts — `tests/program.test.ts` checks that they do.
 */
export function createProgram(): Command {
  const program = new Command();

  program.name("couch-kit").description("CLI for Couch Kit").version(version);

  program
    .command("bundle")
    .description("Bundles the web controller into the Android assets directory")
    .option(
      "-s, --source <path>",
      "Source directory of web controller",
      "./web-controller",
    )
    .option(
      "-o, --output <path>",
      "Android assets directory",
      "./android/app/src/main/assets/www",
    )
    .option("--no-build", "Skip build step (just copy)")
    .option(
      "--force",
      "Clear the output directory even if it does not look like a previous bundle",
    )
    .option(
      "-m, --manifest <path>",
      "Also write manifest to this path for import in app source",
    )
    .action(async (_options, command) => {
      const { bundleCommand } = await import("./commands/bundle");
      await bundleCommand.parseAsync(reconstructArgs(command), {
        from: "user",
      });
    });

  program
    .command("simulate")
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
    .action(async (_options, command) => {
      const { simulateCommand } = await import("./commands/simulate");
      await simulateCommand.parseAsync(reconstructArgs(command), {
        from: "user",
      });
    });

  program
    .command("init")
    .description("Scaffolds a new web controller or relay starter project")
    .argument("[name]", "Project name", "web-controller")
    .option(
      "-t, --template <type>",
      'Project template ("controller" or "relay")',
      "controller",
    )
    .action(async (name, _options, command) => {
      const { initCommand } = await import("./commands/init");
      await initCommand.parseAsync([name, ...reconstructArgs(command)], {
        from: "user",
      });
    });

  program
    .command("replay")
    .description("Replay a recorded game session against a reducer")
    .argument("<recording>", "Path to recording JSON file")
    .argument(
      "<reducer>",
      "Path to reducer module (must export default, 'reducer', or 'gameReducer')",
    )
    .option("--snapshots", "Output intermediate state snapshots")
    .option("--json", "Output as formatted JSON")
    .action(async (recording, reducer, _options, command) => {
      const { replay } = await import("./commands/replay");
      await replay.parseAsync(
        [recording, reducer, ...reconstructArgs(command)],
        {
          from: "user",
        },
      );
    });

  program
    .command("dev")
    .description("Start development server with LAN access")
    .option("-p, --port <port>", "Port number", "5173")
    .option("--no-host", "Listen on localhost only (default: expose to LAN)")
    .option("--open", "Open browser automatically")
    .option("--no-qr", "Suppress terminal QR code output")
    .action(async (_options, command) => {
      const { dev } = await import("./commands/dev");
      await dev.parseAsync(reconstructArgs(command), {
        from: "user",
      });
    });

  return program;
}

/**
 * Reconstruct the CLI args for a lazily-loaded sub-command from the values
 * already parsed by its thin top-level proxy command.
 *
 * We reconstruct from each declared option's metadata (rather than
 * guessing flag names from the option values) so that every option kind is
 * forwarded with its correct flag:
 *   - value options (`--port 5173`)   -> `--port 5173`
 *   - positive booleans (`--open`)    -> emitted only when enabled
 *   - negated booleans (`--no-build`) -> emitted only when disabled
 *
 * Options the user did not pass are NOT forwarded: the proxy's defaults exist
 * only so `--help` can display them, and the sub-command applies its own.
 * Forwarding a proxy default would silently override the sub-command's
 * default whenever the two drift apart.
 *
 * Positional arguments are forwarded separately by each command's action.
 */
export function reconstructArgs(command: Command): string[] {
  const args: string[] = [];
  const opts = command.opts();

  for (const option of command.options) {
    const name = option.attributeName();
    const value = opts[name];
    if (value === undefined) continue;
    if (command.getOptionValueSource(name) === "default") continue;

    if (option.negate) {
      // e.g. `--no-build` (attribute "build", defaults true): forward the
      // negated flag only when the user actually disabled it.
      if (value === false) args.push(option.long ?? option.short ?? "");
    } else if (option.isBoolean()) {
      // Positive flag such as `--host`/`--open`/`--snapshots`/`--json`:
      // forward it only when enabled.
      if (value === true) args.push(option.long ?? option.short ?? "");
    } else {
      // Value-bearing option such as `--port`/`--source`.
      args.push(option.long ?? option.short ?? "", String(value));
    }
  }

  return args;
}
