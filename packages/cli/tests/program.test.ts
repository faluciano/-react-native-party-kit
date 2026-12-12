import { describe, expect, test } from "bun:test";
import { Command, type Option } from "commander";
import { createProgram, reconstructArgs } from "../src/program";
import { bundleCommand } from "../src/commands/bundle";
import { simulateCommand } from "../src/commands/simulate";
import { initCommand } from "../src/commands/init";
import { replay } from "../src/commands/replay";
import { dev } from "../src/commands/dev";

const realCommands: Command[] = [
  bundleCommand,
  simulateCommand,
  initCommand,
  replay,
  dev,
];

/** What a user types for an option, and whether it takes a value. */
const shape = (option: Option) => ({
  flags: option.long ?? option.short,
  short: option.short,
  negate: option.negate,
  takesValue: option.required || option.optional,
});

/**
 * The top-level commands are proxies that forward to the real ones. A flag
 * the real command accepts but the proxy does not declare is rejected with
 * "unknown option" before the real command ever sees it.
 */
describe("top-level program", () => {
  const program = createProgram();

  for (const real of realCommands) {
    test(`"${real.name()}" accepts every option of the real command`, () => {
      const proxy = program.commands.find((c) => c.name() === real.name());
      expect(proxy).toBeDefined();
      const proxyShapes = proxy!.options.map(shape);
      for (const option of real.options) {
        expect(proxyShapes).toContainEqual(shape(option));
      }
    });

    test(`"${real.name()}" takes the same positional arguments`, () => {
      const proxy = program.commands.find((c) => c.name() === real.name());
      expect(proxy!.registeredArguments.map((a) => a.name())).toEqual(
        real.registeredArguments.map((a) => a.name()),
      );
    });
  }
});

describe("reconstructArgs", () => {
  function parseWith(optionsSetup: (cmd: Command) => Command, argv: string[]) {
    const cmd = optionsSetup(new Command("test"));
    cmd.parse(argv, { from: "user" });
    return reconstructArgs(cmd);
  }

  test("omits options that kept their defaults", () => {
    const args = parseWith(
      (cmd) =>
        cmd
          .option("-p, --port <port>", "Port", "5173")
          .option("--no-host", "No host")
          .option("--open", "Open", false),
      [],
    );
    expect(args).toEqual([]);
  });

  test("round-trips value options, positive booleans, and negated booleans", () => {
    const args = parseWith(
      (cmd) =>
        cmd
          .option("-s, --source <path>", "Source", "./web")
          .option("-o, --output <path>", "Output", "./out")
          .option("--no-build", "Skip build")
          .option("--force", "Force"),
      ["-s", "./app", "--no-build", "--force"],
    );
    expect(args).toEqual(["--source", "./app", "--no-build", "--force"]);
  });

  test("forwards simulate --action and --payload options cleanly", () => {
    const args = parseWith(
      (cmd) =>
        cmd
          .option("-n, --count <number>", "Count", "4")
          .option("-a, --action <type>", "Action", "RANDOM_ACTION")
          .option("-p, --payload <json>", "Payload"),
      ["-n", "2", "--action", "BUZZ", "--payload", '{"points":1}'],
    );
    expect(args).toEqual([
      "--count",
      "2",
      "--action",
      "BUZZ",
      "--payload",
      '{"points":1}',
    ]);
  });

  test("forwards --no-qr, --relay/--room, and --template options cleanly", () => {
    expect(
      parseWith(
        (cmd) =>
          cmd
            .option("--no-host", "No host")
            .option("--no-qr", "Suppress QR code"),
        ["--no-qr"],
      ),
    ).toEqual(["--no-qr"]);

    expect(
      parseWith(
        (cmd) =>
          cmd.option("--relay <url>", "Relay").option("--room <code>", "Room"),
        ["--relay", "wss://relay.example.com", "--room", "ABCD"],
      ),
    ).toEqual(["--relay", "wss://relay.example.com", "--room", "ABCD"]);

    expect(
      parseWith(
        (cmd) => cmd.option("-t, --template <type>", "Template", "controller"),
        ["-t", "relay"],
      ),
    ).toEqual(["--template", "relay"]);
  });
});
