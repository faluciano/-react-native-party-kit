import { describe, expect, test, beforeEach, afterEach, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

class ExitError extends Error {
  constructor(public code?: number) {
    super(`process.exit(${code})`);
  }
}

/**
 * The CLI package deliberately does NOT depend on vite (it is a user-land
 * dependency of the scaffolded project). So in this test environment
 * `import("vite")` fails and the command must surface a helpful message and
 * exit rather than crash — that is the branch exercised here.
 */
describe("dev command", () => {
  let errors: string[];
  let restore: (() => void)[];

  beforeEach(() => {
    errors = [];
    const errSpy = spyOn(console, "error").mockImplementation(
      (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      },
    );
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      throw new ExitError(code);
    }) as never);
    restore = [
      () => errSpy.mockRestore(),
      () => logSpy.mockRestore(),
      () => exitSpy.mockRestore(),
    ];
  });

  afterEach(() => {
    restore.forEach((fn) => fn());
  });

  test("exits with a helpful message when vite is not installed", async () => {
    const { dev } = await import("../src/commands/dev");

    let thrown: unknown;
    try {
      await dev.parseAsync([], { from: "user" });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(ExitError);
    expect((thrown as ExitError).code).toBe(1);
    expect(errors.join("\n")).toContain("Vite is not installed");
  });
});

/** A project directory with a stub `vite` that records its server config. */
function projectWithVite(entry: string, exportsField: unknown): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-dev-"));
  const viteDir = path.join(root, "node_modules", "vite");
  fs.mkdirSync(path.join(viteDir, path.dirname(entry)), { recursive: true });
  fs.writeFileSync(
    path.join(viteDir, "package.json"),
    JSON.stringify({ name: "vite", type: "module", exports: exportsField }),
  );
  fs.writeFileSync(
    path.join(viteDir, entry),
    `export async function createServer(config) {
       globalThis.__couchKitViteConfig = config;
       const port = globalThis.__couchKitBoundPort ?? config.server.port;
       return {
         listen: async () => {},
         close: async () => {
           globalThis.__couchKitViteClosed = true;
         },
         httpServer: { address: () => ({ port }) },
       };
     }`,
  );
  return root;
}

describe("findProjectVite", () => {
  test("finds the project's vite through its exports map, walking up", async () => {
    const { findProjectVite } = await import("../src/commands/dev");
    const root = projectWithVite("dist/node/index.js", {
      ".": { import: { types: "./x.d.ts", default: "./dist/node/index.js" } },
    });
    const nested = path.join(root, "packages", "web");
    fs.mkdirSync(nested, { recursive: true });
    try {
      expect(findProjectVite(nested)).toBe(
        path.join(root, "node_modules", "vite", "dist", "node", "index.js"),
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("returns null when the project has no vite", async () => {
    const { findProjectVite } = await import("../src/commands/dev");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-dev-none-"));
    try {
      // The temp dir's ancestors have no node_modules/vite on a clean machine.
      const found = findProjectVite(root);
      expect(found === null || !found.startsWith(root)).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("dev command with a project vite", () => {
  let cwd: string;
  let restore: (() => void)[];

  beforeEach(() => {
    cwd = process.cwd();
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    restore = [() => logSpy.mockRestore()];
  });

  afterEach(() => {
    process.chdir(cwd);
    restore.forEach((fn) => fn());
  });

  test("serves with the project's own vite, LAN-exposed, letting vite find its config", async () => {
    const root = projectWithVite("index.js", { ".": "./index.js" });
    try {
      process.chdir(root);
      const { dev } = await import("../src/commands/dev");
      await dev.parseAsync(["--port", "5180"], { from: "user" });

      const config = (globalThis as Record<string, any>).__couchKitViteConfig;
      expect(config.root).toBe(fs.realpathSync(root));
      expect(config.server).toMatchObject({ port: 5180, host: "0.0.0.0" });
      expect(config.configFile).toBeUndefined();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("prints the port vite actually bound when the requested one is busy", async () => {
    const root = projectWithVite("index.js", { ".": "./index.js" });
    restore[0]();
    const logs: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    restore = [() => logSpy.mockRestore()];
    const globals = globalThis as Record<string, any>;
    globals.__couchKitBoundPort = 5181;
    try {
      process.chdir(root);
      const { dev } = await import("../src/commands/dev");
      await dev.parseAsync(["--port", "5180"], { from: "user" });

      const output = logs.join("\n");
      expect(output).toContain("http://localhost:5181/");
      expect(output).not.toContain(":5180/");
    } finally {
      delete globals.__couchKitBoundPort;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("surfaces real import errors when project vite is installed but fails to load", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-dev-err-"));
    const viteDir = path.join(root, "node_modules", "vite");
    fs.mkdirSync(viteDir, { recursive: true });
    fs.writeFileSync(
      path.join(viteDir, "package.json"),
      JSON.stringify({ name: "vite", type: "module", exports: "./index.js" }),
    );
    fs.writeFileSync(
      path.join(viteDir, "index.js"),
      `throw new Error("boom during vite load");`,
    );

    const errors: string[] = [];
    const errSpy = spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.map(String).join(" "));
    });
    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      throw new ExitError(code);
    }) as never);
    restore.push(
      () => errSpy.mockRestore(),
      () => exitSpy.mockRestore(),
    );

    try {
      process.chdir(root);
      const { dev } = await import("../src/commands/dev");
      let thrown: unknown;
      try {
        await dev.parseAsync(["--port", "5182"], { from: "user" });
      } catch (e) {
        thrown = e;
      }

      expect(thrown).toBeInstanceOf(ExitError);
      expect((thrown as ExitError).code).toBe(1);
      const output = errors.join("\n");
      expect(output).toContain("boom during vite load");
      expect(output).not.toContain("Vite is not installed");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("closes the Vite server cleanly on SIGINT/SIGTERM", async () => {
    const root = projectWithVite("index.js", { ".": "./index.js" });
    const globals = globalThis as Record<string, any>;
    delete globals.__couchKitViteClosed;

    const handlers = new Map<string, () => Promise<void>>();
    const onceSpy = spyOn(process, "once").mockImplementation(((
      event: string,
      handler: () => Promise<void>,
    ) => {
      handlers.set(event, handler);
      return process;
    }) as typeof process.once);
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as typeof process.exit,
    );
    restore.push(
      () => onceSpy.mockRestore(),
      () => exitSpy.mockRestore(),
    );

    try {
      process.chdir(root);
      const { dev } = await import("../src/commands/dev");
      await dev.parseAsync(["--port", "5183"], { from: "user" });

      expect(handlers.has("SIGINT")).toBe(true);
      expect(handlers.has("SIGTERM")).toBe(true);

      await handlers.get("SIGINT")?.();
      expect(globals.__couchKitViteClosed).toBe(true);
      expect(exitSpy).toHaveBeenCalledWith(0);
    } finally {
      delete globals.__couchKitViteClosed;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("suppresses terminal QR output when --no-qr is passed", async () => {
    const root = projectWithVite("index.js", { ".": "./index.js" });
    restore[0]();
    const logs: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
    restore = [() => logSpy.mockRestore()];

    const { dev } = await import("../src/commands/dev");
    try {
      process.chdir(root);
      await dev.parseAsync(["--port", "5184", "--no-qr"], { from: "user" });

      const output = logs.join("\n");
      expect(output).toContain("http://localhost:5184/");
      expect(output).not.toContain("█");
      expect(output).not.toContain("Scan QR");
    } finally {
      dev.setOptionValue("qr", true);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("formatLanOutput", () => {
  test("includes a terminal QR code by default and omits it when disabled", async () => {
    const { formatLanOutput } = await import("../src/commands/dev");
    const lanUrl = "http://192.168.1.42:5173/";

    const withQr = formatLanOutput(lanUrl, true);
    expect(withQr).toContain(`LAN:     ${lanUrl}`);
    expect(withQr).toContain("█");
    expect(withQr).toContain("Scan QR or open LAN URL");

    const withoutQr = formatLanOutput(lanUrl, false);
    expect(withoutQr).toContain(`LAN:     ${lanUrl}`);
    expect(withoutQr).not.toContain("█");
    expect(withoutQr).not.toContain("Scan QR");
    expect(withoutQr).toContain("Open LAN URL");
  });
});

describe("importEntry", () => {
  test("supports shorthand exports and node condition", async () => {
    const { importEntry } = await import("../src/commands/dev");

    expect(
      importEntry({
        exports: { import: "./dist/esm.js", default: "./dist/cjs.js" },
      }),
    ).toBe("./dist/esm.js");
    expect(
      importEntry({
        exports: { node: "./dist/node.js", default: "./dist/browser.js" },
      }),
    ).toBe("./dist/node.js");
    expect(
      importEntry({
        exports: { ".": { node: { default: "./dist/node-entry.js" } } },
      }),
    ).toBe("./dist/node-entry.js");
  });
});

describe("getLanIp", () => {
  const iface = (address: string, internal = false, family = "IPv4") => ({
    address,
    netmask: "255.255.255.0",
    family: family as "IPv4",
    mac: "00:00:00:00:00:00",
    internal,
    cidr: `${address}/24`,
  });

  test("skips link-local 169.254.x.x and prefers RFC1918 private LAN addresses", async () => {
    const { getLanIp } = await import("../src/commands/dev");

    expect(
      getLanIp({
        lo0: [iface("127.0.0.1", true)],
        awdl0: [iface("169.254.12.34")],
        utun0: [iface("100.64.0.5")],
        en1: [iface("172.20.0.1")],
        en0: [iface("192.168.1.42")],
      }),
    ).toBe("192.168.1.42");

    expect(
      getLanIp({
        lo0: [iface("127.0.0.1", true)],
        awdl0: [iface("169.254.99.1")],
      }),
    ).toBeNull();

    expect(
      getLanIp({
        utun0: [iface("100.64.0.5")],
        en0: [iface("10.0.0.8")],
      }),
    ).toBe("10.0.0.8");

    expect(
      getLanIp({
        utun0: [iface("100.64.0.5")],
      }),
    ).toBe("100.64.0.5");
  });
});
