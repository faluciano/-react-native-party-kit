import { describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import {
  DEFAULT_HTTP_PORT,
  DEFAULT_WS_PORT_OFFSET,
  DEFAULT_WS_PATH,
  MessageTypes,
} from "@couch-kit/core";
import { DEFAULT_SIMULATE_URL } from "../src/defaults";

const CLI_ENTRY = path.resolve(import.meta.dir, "../src/index.ts");

/**
 * Run the real CLI entry point in a child process. `index.ts` parses
 * `process.argv` on import, so it cannot be exercised in-process; spawning it
 * also covers the top-level proxy command -> lazily-loaded sub-command hop,
 * which is where the default URL used to get overridden.
 */
function runCli(args: string[]) {
  const result = Bun.spawnSync([process.execPath, CLI_ENTRY, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 15_000,
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("simulate default URL", () => {
  test("is built from the core constants and targets the /ws path", () => {
    expect(DEFAULT_SIMULATE_URL).toBe(
      `ws://localhost:${DEFAULT_HTTP_PORT + DEFAULT_WS_PORT_OFFSET}${DEFAULT_WS_PATH}`,
    );
    expect(DEFAULT_SIMULATE_URL.endsWith("/ws")).toBe(true);
  });

  test("sub-command uses the shared default", async () => {
    const { simulateCommand } = await import("../src/commands/simulate");
    const urlOption = simulateCommand.options.find((o) => o.long === "--url");

    expect(urlOption?.defaultValue).toBe(DEFAULT_SIMULATE_URL);
  });

  test("top-level proxy advertises the same default as the sub-command", () => {
    const { exitCode, stdout } = runCli(["simulate", "--help"]);
    expect(exitCode).toBe(0);

    // Commander may wrap the default onto its own line, so match across
    // whitespace rather than on a single line.
    const match = stdout.match(/--url <url>[\s\S]*?\(default:\s*"([^"]+)"\)/);
    expect(match?.[1]).toBe(DEFAULT_SIMULATE_URL);
    expect(match?.[1]?.endsWith("/ws")).toBe(true);
  });

  test("bots connect to the /ws default when --url is omitted", () => {
    // Zero bots: prints the resolved URL without opening any connection.
    const { exitCode, stdout } = runCli(["simulate", "--count", "0"]);

    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      `Spawning 0 bots connecting to ${DEFAULT_SIMULATE_URL}...`,
    );
  });

  test("an explicit --url is forwarded through the proxy", () => {
    const { exitCode, stdout } = runCli([
      "simulate",
      "--count",
      "0",
      "--url",
      "ws://192.168.1.99:9000/ws",
    ]);

    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      "Spawning 0 bots connecting to ws://192.168.1.99:9000/ws...",
    );
  });
});

describe("simulate bots", () => {
  test("join, send actions, report host messages, and stop on SIGINT", async () => {
    const received: { type: string; payload: Record<string, unknown> }[] = [];
    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        return srv.upgrade(req)
          ? undefined
          : new Response(null, { status: 400 });
      },
      websocket: {
        message(ws, raw) {
          const msg = JSON.parse(String(raw));
          received.push(msg);
          if (msg.type === MessageTypes.JOIN) {
            ws.send(
              JSON.stringify({
                type: MessageTypes.WELCOME,
                payload: { playerId: "bot-player" },
              }),
            );
            ws.send(
              JSON.stringify({
                type: MessageTypes.ERROR,
                payload: { code: "FORBIDDEN_ACTION", message: "nope" },
              }),
            );
            ws.send("not json");
          }
        },
      },
    });

    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    const errSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });
    let onSigint: (() => void) | undefined;
    const onSpy = spyOn(process, "on").mockImplementation(((
      event: string,
      handler: () => void,
    ) => {
      if (event === "SIGINT") onSigint = handler;
      return process;
    }) as typeof process.on);
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );

    try {
      const { simulateCommand } = await import("../src/commands/simulate");
      simulateCommand.setOptionValue("action", "RANDOM_ACTION");
      simulateCommand.setOptionValue("payload", undefined);
      await simulateCommand.parseAsync(
        [
          "--count",
          "1",
          "--interval",
          "0",
          "--url",
          `ws://localhost:${server.port}`,
        ],
        { from: "user" },
      );

      const deadline = Date.now() + 5_000;
      while (
        Date.now() < deadline &&
        !(
          received.some((m) => m.type === MessageTypes.ACTION) &&
          logs.some((l) => l.includes("Joined as bot-player"))
        )
      ) {
        await Bun.sleep(20);
      }

      const join = received.find((m) => m.type === MessageTypes.JOIN);
      expect(join?.payload).toMatchObject({ name: "Bot 0", avatar: "bot" });
      expect(typeof join?.payload.secret).toBe("string");
      expect(
        received.find((m) => m.type === MessageTypes.ACTION)?.payload,
      ).toMatchObject({ type: "RANDOM_ACTION" });
      expect(logs).toContain("[Bot 0] Connected");
      expect(logs).toContain("[Bot 0] Joined as bot-player");
      expect(errors).toContain("[Bot 0] Server error: nope");

      expect(onSigint).toBeDefined();
      onSigint?.();
      expect(exitSpy).toHaveBeenCalled();

      const closeDeadline = Date.now() + 5_000;
      while (
        Date.now() < closeDeadline &&
        !logs.includes("[Bot 0] Disconnected")
      ) {
        await Bun.sleep(20);
      }
      expect(logs).toContain("[Bot 0] Disconnected");
    } finally {
      for (const spy of [logSpy, errSpy, onSpy, exitSpy]) {
        spy.mockRestore();
      }
      server.stop(true);
    }
  });

  test("supports custom --action and --payload and clears dropped bot intervals", async () => {
    const received: { type: string; payload: Record<string, unknown> }[] = [];
    let clientCount = 0;
    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        return srv.upgrade(req)
          ? undefined
          : new Response(null, { status: 400 });
      },
      websocket: {
        open(ws) {
          clientCount++;
          // Drop the first bot right after it joins to exercise per-bot timer cleanup.
          if (clientCount === 1) {
            setTimeout(() => ws.close(), 60);
          }
        },
        message(_ws, raw) {
          received.push(JSON.parse(String(raw)));
        },
      },
    });

    const clearIntervalSpy = spyOn(globalThis, "clearInterval");
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    let onSigint: (() => void) | undefined;
    const onSpy = spyOn(process, "on").mockImplementation(((
      event: string,
      handler: () => void,
    ) => {
      if (event === "SIGINT") onSigint = handler;
      return process;
    }) as typeof process.on);
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );

    try {
      const { simulateCommand } = await import("../src/commands/simulate");
      simulateCommand.setOptionValue("action", "RANDOM_ACTION");
      simulateCommand.setOptionValue("payload", undefined);
      await simulateCommand.parseAsync(
        [
          "--count",
          "2",
          "--interval",
          "10",
          "--url",
          `ws://localhost:${server.port}`,
          "--action",
          "BUZZ",
          "--payload",
          '{"points":5}',
        ],
        { from: "user" },
      );

      const deadline = Date.now() + 5_000;
      while (
        Date.now() < deadline &&
        !(
          received.some((m) => m.type === MessageTypes.ACTION) &&
          clearIntervalSpy.mock.calls.length > 0
        )
      ) {
        await Bun.sleep(20);
      }

      const actionMsg = received.find((m) => m.type === MessageTypes.ACTION);
      expect(actionMsg?.payload).toEqual({
        type: "BUZZ",
        payload: { points: 5 },
      });
      // First bot's close handler cleared its own interval while bot 2 stayed open.
      expect(clearIntervalSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

      onSigint?.();
    } finally {
      for (const spy of [clearIntervalSpy, logSpy, errSpy, onSpy, exitSpy]) {
        spy.mockRestore();
      }
      server.stop(true);
    }
  });

  test("logs socket errors when the host is unreachable", async () => {
    const errors: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });
    const onSpy = spyOn(process, "on").mockImplementation(
      (() => process) as typeof process.on,
    );
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );

    // Reserve a port, then free it so nothing is listening there.
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = probe.port;
    probe.stop(true);

    try {
      const { simulateCommand } = await import("../src/commands/simulate");
      simulateCommand.setOptionValue("action", "RANDOM_ACTION");
      simulateCommand.setOptionValue("payload", undefined);
      await simulateCommand.parseAsync(
        ["--count", "1", "--url", `ws://localhost:${port}`],
        { from: "user" },
      );

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && errors.length === 0) {
        await Bun.sleep(20);
      }
      // Says what could not be reached and how the address is formed, not a
      // dump of the socket's error event.
      const message = errors.find((e) => e.startsWith("[Bot 0]")) ?? "";
      expect(message).toContain(`Could not connect to ws://localhost:${port}`);
      expect(message).toContain("/ws");

      // Every bot is gone and none ever connected: exit with a failure
      // instead of idling forever.
      const exitDeadline = Date.now() + 5_000;
      while (Date.now() < exitDeadline && exitSpy.mock.calls.length === 0) {
        await Bun.sleep(20);
      }
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      for (const spy of [logSpy, errSpy, onSpy, exitSpy]) {
        spy.mockRestore();
      }
    }
  });
});

describe("simulate argument validation", () => {
  test.each([
    ["--count", "abc"],
    ["--count", "-2"],
    ["--interval", "abc"],
    ["--interval", "1.5"],
  ])("rejects %s %s", (flag, value) => {
    const { exitCode, stderr } = runCli(["simulate", flag, value]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain(`${flag} must be a whole number`);
  });

  test.each([["not-a-url"], ["http://localhost:8082/ws"]])(
    "rejects invalid WebSocket URL %s",
    (badUrl) => {
      const { exitCode, stderr } = runCli(["simulate", "--url", badUrl]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("--url must be a valid ws:// or wss:// URL");
    },
  );

  test("rejects invalid JSON for --payload", () => {
    const { exitCode, stderr } = runCli([
      "simulate",
      "--count",
      "0",
      "--payload",
      "{bad json",
    ]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("--payload must be valid JSON");
  });

  test("rejects --relay without --room", () => {
    const { exitCode, stderr } = runCli([
      "simulate",
      "--relay",
      "ws://localhost:8787",
    ]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("--relay requires --room");
  });

  test("rejects --room without --relay", () => {
    const { exitCode, stderr } = runCli(["simulate", "--room", "ABCD"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("--room requires --relay");
  });

  test.each([["not-a-url"], ["https://relay.example.com"]])(
    "rejects invalid --relay WebSocket URL %s",
    (badRelay) => {
      const { exitCode, stderr } = runCli([
        "simulate",
        "--relay",
        badRelay,
        "--room",
        "ABCD",
      ]);
      expect(exitCode).toBe(1);
      expect(stderr).toContain("--relay must be a valid ws:// or wss:// URL");
    },
  );

  test("rejects blank --room code", () => {
    const { exitCode, stderr } = runCli([
      "simulate",
      "--relay",
      "ws://localhost:8787",
      "--room",
      "   ",
    ]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("--room must be a non-empty room code");
  });

  test("forwards --relay and --room through the proxy and uppercases the room code", () => {
    const { exitCode, stdout } = runCli([
      "simulate",
      "--count",
      "0",
      "--relay",
      "wss://relay.example.com",
      "--room",
      " ab12 ",
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      "Spawning 0 bots joining room AB12 via relay wss://relay.example.com/r/AB12...",
    );
  });
});

describe("simulate relay helpers and flow", () => {
  test("buildRelaySocketUrl appends /r/<ROOM> matching relayRoomUrl without double-appending", async () => {
    const {
      buildRelaySocketUrl,
      createRelayJoinRoomFrame,
      wrapRelayDataFrame,
    } = await import("../src/commands/simulate");

    expect(buildRelaySocketUrl("wss://relay.example.com", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD",
    );
    expect(buildRelaySocketUrl("wss://relay.example.com/", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD",
    );
    expect(
      buildRelaySocketUrl("wss://relay.example.com/?token=1", "ABCD"),
    ).toBe("wss://relay.example.com/r/ABCD?token=1");
    expect(buildRelaySocketUrl("wss://relay.example.com/r/ABCD", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD",
    );
    expect(
      buildRelaySocketUrl("wss://relay.example.com?room=ABCD", "ABCD"),
    ).toBe("wss://relay.example.com?room=ABCD");

    expect(JSON.parse(createRelayJoinRoomFrame("ABCD"))).toEqual({
      type: "JOIN_ROOM",
      roomId: "ABCD",
    });

    const wrapped = JSON.parse(
      wrapRelayDataFrame("ABCD", { type: "ACTION", payload: { type: "BUZZ" } }),
    );
    expect(wrapped.type).toBe("DATA");
    expect(wrapped.roomId).toBe("ABCD");
    expect(JSON.parse(wrapped.data)).toEqual({
      type: "ACTION",
      payload: { type: "BUZZ" },
    });
  });

  test("connects via relay, waits for ROOM_JOINED, wraps JOIN/ACTION in DATA, and unwraps host replies", async () => {
    const receivedFrames: Record<string, unknown>[] = [];
    let upgradePath = "";

    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        upgradePath = new URL(req.url).pathname;
        return srv.upgrade(req)
          ? undefined
          : new Response(null, { status: 400 });
      },
      websocket: {
        message(ws, raw) {
          const frame = JSON.parse(String(raw)) as Record<string, unknown>;
          receivedFrames.push(frame);
          if (frame.type === "JOIN_ROOM") {
            ws.send(
              JSON.stringify({
                type: "ROOM_JOINED",
                roomId: frame.roomId,
                peerId: "peer-1",
              }),
            );
          } else if (frame.type === "DATA" && typeof frame.data === "string") {
            const inner = JSON.parse(frame.data) as { type?: string };
            if (inner.type === MessageTypes.JOIN) {
              ws.send(
                JSON.stringify({
                  type: "DATA",
                  roomId: frame.roomId,
                  data: JSON.stringify({
                    type: MessageTypes.WELCOME,
                    payload: { playerId: "relay-bot-0" },
                  }),
                }),
              );
            }
          }
        },
      },
    });

    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    const errSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });
    let onSigint: (() => void) | undefined;
    const onSpy = spyOn(process, "on").mockImplementation(((
      event: string,
      handler: () => void,
    ) => {
      if (event === "SIGINT") onSigint = handler;
      return process;
    }) as typeof process.on);
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );

    const { simulateCommand } = await import("../src/commands/simulate");
    try {
      simulateCommand.setOptionValue("action", "RANDOM_ACTION");
      simulateCommand.setOptionValue("payload", undefined);
      simulateCommand.setOptionValue("relay", undefined);
      simulateCommand.setOptionValue("room", undefined);

      await simulateCommand.parseAsync(
        [
          "--count",
          "1",
          "--interval",
          "10",
          "--relay",
          `ws://localhost:${server.port}`,
          "--room",
          "abcd",
          "--action",
          "BUZZ",
          "--payload",
          '{"points":2}',
        ],
        { from: "user" },
      );

      const deadline = Date.now() + 5_000;
      while (
        Date.now() < deadline &&
        !(
          receivedFrames.some(
            (f) =>
              f.type === "DATA" &&
              typeof f.data === "string" &&
              JSON.parse(f.data).type === MessageTypes.ACTION,
          ) && logs.some((l) => l.includes("Joined as relay-bot-0"))
        )
      ) {
        await Bun.sleep(20);
      }

      expect(upgradePath).toBe("/r/ABCD");
      expect(receivedFrames[0]).toEqual({ type: "JOIN_ROOM", roomId: "ABCD" });

      const dataFrames = receivedFrames
        .filter((f) => f.type === "DATA")
        .map((f) => JSON.parse(String(f.data)));
      const join = dataFrames.find((m) => m.type === MessageTypes.JOIN);
      expect(join?.payload).toMatchObject({ name: "Bot 0", avatar: "bot" });
      const action = dataFrames.find((m) => m.type === MessageTypes.ACTION);
      expect(action?.payload).toEqual({
        type: "BUZZ",
        payload: { points: 2 },
      });

      expect(logs).toContain("[Bot 0] Joined relay room ABCD");
      expect(logs).toContain("[Bot 0] Joined as relay-bot-0");
      expect(errors).toEqual([]);

      onSigint?.();
    } finally {
      simulateCommand.setOptionValue("relay", undefined);
      simulateCommand.setOptionValue("room", undefined);
      for (const spy of [logSpy, errSpy, onSpy, exitSpy]) {
        spy.mockRestore();
      }
      server.stop(true);
    }
  });

  test("logs relay ERROR frames and closes when room join is refused", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        return srv.upgrade(req)
          ? undefined
          : new Response(null, { status: 400 });
      },
      websocket: {
        message(ws, raw) {
          const frame = JSON.parse(String(raw)) as { type?: string };
          if (frame.type === "JOIN_ROOM") {
            ws.send(
              JSON.stringify({
                type: "ERROR",
                code: "ROOM_NOT_FOUND",
                message: "Room NOPE does not exist",
              }),
            );
          }
        },
      },
    });

    const errors: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });
    const onSpy = spyOn(process, "on").mockImplementation(
      (() => process) as typeof process.on,
    );
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );

    const { simulateCommand } = await import("../src/commands/simulate");
    try {
      simulateCommand.setOptionValue("action", "RANDOM_ACTION");
      simulateCommand.setOptionValue("payload", undefined);
      simulateCommand.setOptionValue("relay", undefined);
      simulateCommand.setOptionValue("room", undefined);

      await simulateCommand.parseAsync(
        [
          "--count",
          "1",
          "--relay",
          `ws://localhost:${server.port}`,
          "--room",
          "NOPE",
        ],
        { from: "user" },
      );

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && exitSpy.mock.calls.length === 0) {
        await Bun.sleep(20);
      }

      expect(errors).toContain(
        "[Bot 0] Relay error (ROOM_NOT_FOUND): Room NOPE does not exist",
      );
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      simulateCommand.setOptionValue("relay", undefined);
      simulateCommand.setOptionValue("room", undefined);
      for (const spy of [logSpy, errSpy, onSpy, exitSpy]) {
        spy.mockRestore();
      }
      server.stop(true);
    }
  });
});
