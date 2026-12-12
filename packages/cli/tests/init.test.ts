import { describe, expect, test, beforeEach, afterEach, spyOn } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

/**
 * Sentinel thrown by the mocked process.exit so the command's `catch`
 * stops executing (mirroring a real exit) and the test can assert on it.
 */
class ExitError extends Error {
  constructor(public code?: number) {
    super(`process.exit(${code})`);
  }
}

describe("init command", () => {
  let tmpDir: string;
  let originalCwd: string;
  let logs: string[];
  let errors: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let restore: (() => void)[];

  beforeEach(() => {
    originalCwd = process.cwd();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "couch-kit-init-"));
    process.chdir(tmpDir);

    logs = [];
    errors = [];
    const logSpy = spyOn(console, "log").mockImplementation(
      (...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      },
    );
    const errSpy = spyOn(console, "error").mockImplementation(
      (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      },
    );
    restore = [() => logSpy.mockRestore(), () => errSpy.mockRestore()];
  });

  afterEach(async () => {
    const { initCommand } = await import("../src/commands/init");
    initCommand.setOptionValue("template", "controller");
    restore.forEach((fn) => fn());
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test("scaffolds a complete Vite + React + TS project", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const projectDir = path.join(tmpDir, "my-controller");
    const expectedFiles = [
      "package.json",
      "tsconfig.json",
      "tsconfig.node.json",
      "vite.config.ts",
      "index.html",
      ".gitignore",
      "src/main.tsx",
      "src/App.tsx",
      "src/vite-env.d.ts",
      "src/index.css",
      "src/reducer.ts",
    ];
    for (const file of expectedFiles) {
      expect(
        fs.existsSync(path.join(projectDir, file)),
        `expected ${file} to be scaffolded`,
      ).toBe(true);
    }
  });

  test("writes a valid package.json wired to @couch-kit/client", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, "my-controller", "package.json"),
        "utf-8",
      ),
    );
    expect(pkg.name).toBe("my-controller");
    expect(pkg.type).toBe("module");
    expect(pkg.dependencies).toHaveProperty("@couch-kit/client");
    expect(pkg.scripts.dev).toBe("vite");
    // tsconfig.json must be valid JSON too
    expect(() =>
      JSON.parse(
        fs.readFileSync(
          path.join(tmpDir, "my-controller", "tsconfig.json"),
          "utf-8",
        ),
      ),
    ).not.toThrow();
  });

  test("declares every @couch-kit package the scaffold imports", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const projectDir = path.join(tmpDir, "my-controller");
    const pkg = JSON.parse(
      fs.readFileSync(path.join(projectDir, "package.json"), "utf-8"),
    );

    const imported = new Set<string>();
    for (const file of fs.readdirSync(path.join(projectDir, "src"))) {
      const source = fs.readFileSync(
        path.join(projectDir, "src", file),
        "utf-8",
      );
      for (const match of source.matchAll(/from ["'](@couch-kit\/[\w-]+)["']/g))
        imported.add(match[1]!);
    }

    // The sample reducer imports core and App.tsx imports client.
    expect([...imported].sort()).toEqual([
      "@couch-kit/client",
      "@couch-kit/core",
    ]);
    for (const name of imported) {
      expect(
        pkg.dependencies,
        `expected ${name} to be a dependency of the scaffold`,
      ).toHaveProperty([name]);
    }
  });

  test("tracks the latest @couch-kit releases instead of a stale range", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, "my-controller", "package.json"),
        "utf-8",
      ),
    );
    // A 0.x caret range (e.g. ^0.8.0) never reaches later 0.x minors.
    expect(pkg.dependencies["@couch-kit/client"]).toBe("latest");
    expect(pkg.dependencies["@couch-kit/core"]).toBe("latest");
  });

  test("pins a vite major that @vitejs/plugin-react supports", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, "my-controller", "package.json"),
        "utf-8",
      ),
    );
    // @vitejs/plugin-react 6 has a peer dependency on vite ^8.
    expect(pkg.devDependencies["@vitejs/plugin-react"]).toBe("^6.0.0");
    expect(pkg.devDependencies.vite).toBe("^8.0.0");
  });

  test("sample reducer references @couch-kit/core and handles SCORE", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const reducer = fs.readFileSync(
      path.join(tmpDir, "my-controller", "src", "reducer.ts"),
      "utf-8",
    );
    expect(reducer).toContain('from "@couch-kit/core"');
    expect(reducer).toContain('case "SCORE"');
    expect(reducer).toContain("export const gameReducer");
    expect(reducer).toContain("export const initialState");
  });

  test("the controller picks its transport automatically, so one build joins the TV and the relay", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-controller"], { from: "user" });

    const app = fs.readFileSync(
      path.join(tmpDir, "my-controller", "src", "App.tsx"),
      "utf-8",
    );
    expect(app).toContain("createAutoTransport");
    expect(app).toContain("import.meta.env.VITE_RELAY_URL");
    expect(app).toContain("NO_RELAY_URL");
    expect(app).toContain("disconnectReason");
    // A relay-only controller bundled into the TV app cannot join the TV.
    expect(app).not.toMatch(/createTransport:\s*createRelayTransport/);

    const env = fs.readFileSync(
      path.join(tmpDir, "my-controller", "src", "vite-env.d.ts"),
      "utf-8",
    );
    expect(env).toContain("vite/client");
    expect(env).toContain("VITE_RELAY_URL");
  });

  test("defaults the project name to web-controller", async () => {
    const { initCommand } = await import("../src/commands/init");
    // No positional arg → commander applies the "web-controller" default.
    await initCommand.parseAsync([], { from: "user" });

    expect(fs.existsSync(path.join(tmpDir, "web-controller"))).toBe(true);
  });

  test("fails when the target directory already exists", async () => {
    fs.mkdirSync(path.join(tmpDir, "taken"));

    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      throw new ExitError(code);
    }) as never);
    restore.push(() => exitSpy.mockRestore());

    const { initCommand } = await import("../src/commands/init");

    let thrown: unknown;
    try {
      await initCommand.parseAsync(["taken"], { from: "user" });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(ExitError);
    expect((thrown as ExitError).code).toBe(1);
    expect(errors.join("\n")).toContain("already exists");
  });

  test("sanitizes package.json name from nested or relative directory paths", async () => {
    const { initCommand, sanitizePackageName } =
      await import("../src/commands/init");
    await initCommand.parseAsync(["./apps/My Controller!"], { from: "user" });

    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, "apps", "My Controller!", "package.json"),
        "utf-8",
      ),
    );
    expect(pkg.name).toBe("my-controller");

    expect(sanitizePackageName("My Cool Game!")).toBe("my-cool-game");
    expect(sanitizePackageName("..hidden..")).toBe("hidden");
    expect(sanitizePackageName("___")).toBe("web-controller");
  });

  test("wires VITE_DEV_WS_URL and provides an escape hatch from NO_RELAY_URL", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["dev-controller"], { from: "user" });

    const app = fs.readFileSync(
      path.join(tmpDir, "dev-controller", "src", "App.tsx"),
      "utf-8",
    );
    expect(app).toContain("url: import.meta.env.VITE_DEV_WS_URL");
    expect(app).toContain("onClick={clearRoomId}");
    expect(app).toContain("isLocalhost()");
    expect(app).toContain("VITE_DEV_WS_URL");

    const env = fs.readFileSync(
      path.join(tmpDir, "dev-controller", "src", "vite-env.d.ts"),
      "utf-8",
    );
    expect(env).toContain("VITE_DEV_WS_URL?: string");
  });

  test("scaffolds a browser-first relay starter with Display + Controller when --template relay is passed", async () => {
    const { initCommand } = await import("../src/commands/init");
    await initCommand.parseAsync(["my-relay-game", "--template", "relay"], {
      from: "user",
    });

    const projectDir = path.join(tmpDir, "my-relay-game");
    const expectedFiles = [
      "package.json",
      "tsconfig.json",
      "tsconfig.node.json",
      "vite.config.ts",
      "index.html",
      ".gitignore",
      ".env.example",
      "src/main.tsx",
      "src/App.tsx",
      "src/DisplayView.tsx",
      "src/ControllerView.tsx",
      "src/vite-env.d.ts",
      "src/index.css",
      "src/reducer.ts",
    ];
    for (const file of expectedFiles) {
      expect(
        fs.existsSync(path.join(projectDir, file)),
        `expected ${file} to be scaffolded for relay template`,
      ).toBe(true);
    }

    const pkg = JSON.parse(
      fs.readFileSync(path.join(projectDir, "package.json"), "utf-8"),
    );
    expect(pkg.name).toBe("my-relay-game");
    expect(pkg.dependencies["@couch-kit/client"]).toBe("latest");
    expect(pkg.dependencies["@couch-kit/core"]).toBe("latest");
    expect(pkg.dependencies["@couch-kit/display"]).toBe("latest");
    expect(pkg.dependencies["@couch-kit/runtime"]).toBe("latest");

    // Verify every @couch-kit/* import across src/ is declared in package.json.
    const imported = new Set<string>();
    for (const file of fs.readdirSync(path.join(projectDir, "src"))) {
      const source = fs.readFileSync(
        path.join(projectDir, "src", file),
        "utf-8",
      );
      for (const match of source.matchAll(/from ["'](@couch-kit\/[\w-]+)["']/g))
        imported.add(match[1]!);
    }
    expect([...imported].sort()).toEqual([
      "@couch-kit/client",
      "@couch-kit/core",
      "@couch-kit/display",
    ]);
    for (const name of imported) {
      expect(pkg.dependencies).toHaveProperty([name]);
    }

    const displayView = fs.readFileSync(
      path.join(projectDir, "src", "DisplayView.tsx"),
      "utf-8",
    );
    expect(displayView).toContain("RelayDisplayHost");
    expect(displayView).toContain("?room=");
    expect(displayView).toContain("from './reducer'");

    const controllerView = fs.readFileSync(
      path.join(projectDir, "src", "ControllerView.tsx"),
      "utf-8",
    );
    expect(controllerView).toContain("useGameClient");
    expect(controllerView).toContain("createAutoTransport");
    expect(controllerView).toContain("from './reducer'");

    const app = fs.readFileSync(
      path.join(projectDir, "src", "App.tsx"),
      "utf-8",
    );
    expect(app).toContain("DisplayView");
    expect(app).toContain("ControllerView");
    expect(app).toContain("mode");

    expect(logs.join("\n")).toContain("VITE_RELAY_URL");
  });

  test("rejects an unknown --template without creating the target directory", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      throw new ExitError(code);
    }) as never);
    restore.push(() => exitSpy.mockRestore());

    const { initCommand } = await import("../src/commands/init");

    let thrown: unknown;
    try {
      await initCommand.parseAsync(["bad-game", "--template", "unknown"], {
        from: "user",
      });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(ExitError);
    expect((thrown as ExitError).code).toBe(1);
    expect(errors.join("\n")).toContain('Unknown template "unknown"');
    expect(fs.existsSync(path.join(tmpDir, "bad-game"))).toBe(false);
  });
});
