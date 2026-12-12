import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { networkInterfaces } from "node:os";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { toErrorMessage } from "@couch-kit/core";
import { renderTerminalQr } from "../qr";

function isLinkLocalIpv4(address: string): boolean {
  return address.startsWith("169.254.");
}

function rfc1918Priority(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  if (a === 172 && b >= 16 && b <= 31) return 2;
  return null;
}

export function getLanIp(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string | null {
  let bestPrivate: { address: string; priority: number } | null = null;
  let fallback: string | null = null;

  for (const name of Object.keys(interfaces)) {
    const nets = interfaces[name];
    if (!nets) continue;

    for (const net of nets) {
      if (net.family !== "IPv4" || net.internal) continue;
      if (isLinkLocalIpv4(net.address)) continue;

      const priority = rfc1918Priority(net.address);
      if (priority !== null) {
        if (bestPrivate === null || priority < bestPrivate.priority) {
          bestPrivate = { address: net.address, priority };
        }
      } else if (fallback === null) {
        fallback = net.address;
      }
    }
  }

  return bestPrivate?.address ?? fallback;
}

/** The ESM entry a package's `exports` (or `module`/`main`) points to. */
export function importEntry(pkg: {
  exports?: unknown;
  module?: string;
  main?: string;
}): string {
  let root: unknown = pkg.exports;
  if (typeof pkg.exports === "object" && pkg.exports !== null) {
    const exportsObj = pkg.exports as Record<string, unknown>;
    if ("." in exportsObj) {
      root = exportsObj["."];
    }
  }
  const pick = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return undefined;
    }
    const conditions = value as Record<string, unknown>;
    return (
      pick(conditions.import) ??
      pick(conditions.node) ??
      pick(conditions.default)
    );
  };
  return pick(root) ?? pkg.module ?? pkg.main ?? "index.js";
}

/**
 * The project's own Vite, found by walking up from `cwd` through
 * `node_modules`, as a module path to import. A bare `import("vite")` would
 * resolve from wherever the CLI is installed (bunx, npx, a global install), not
 * from the project being served.
 */
export function findProjectVite(cwd: string): string | null {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const pkgPath = join(dir, "node_modules", "vite", "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      return join(dirname(pkgPath), importEntry(pkg));
    }
    if (dirname(dir) === dir) return null;
  }
}

/** The port a started Vite dev server is listening on, if it can be read. */
export function listeningPort(server: {
  httpServer?: { address(): unknown } | null;
}): number | undefined {
  const address = server.httpServer?.address();
  if (typeof address === "object" && address !== null && "port" in address) {
    const { port } = address as { port: unknown };
    if (typeof port === "number") return port;
  }
  return undefined;
}

/** Formats the LAN banner and optional terminal QR code for `couch-kit dev`. */
export function formatLanOutput(lanUrl: string, showQr: boolean): string {
  const lines = [`  LAN:     ${lanUrl}`];
  if (showQr) {
    lines.push("");
    for (const line of renderTerminalQr(lanUrl).split("\n")) {
      lines.push(`  ${line}`);
    }
    lines.push("", "  Scan QR or open LAN URL on your mobile device");
  } else {
    lines.push("", "  Open LAN URL on your mobile device");
  }
  return lines.join("\n");
}

export const dev = new Command("dev")
  .description("Start development server with LAN access for mobile testing")
  .option("-p, --port <port>", "Port number", "5173")
  .option("--no-host", "Listen on localhost only (default: expose to LAN)")
  .option("--open", "Open browser automatically", false)
  .option("--no-qr", "Suppress terminal QR code output")
  .action(
    async (options: {
      port: string;
      host: boolean;
      open: boolean;
      qr: boolean;
    }) => {
      try {
        const port = Number(options.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          console.error(`Error: Invalid port "${options.port}"`);
          process.exit(1);
          return;
        }
        const cwd = process.cwd();

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let vite: any;
        const projectVite = findProjectVite(cwd);
        try {
          // Vite is a dependency of the project, not of the CLI: load the
          // project's copy, falling back to one next to the CLI.
          const specifier = projectVite
            ? pathToFileURL(projectVite).href
            : "vite";
          vite = await import(specifier);
        } catch (error) {
          const code =
            error && typeof error === "object" && "code" in error
              ? (error as { code?: unknown }).code
              : undefined;
          if (projectVite === null || code === "ERR_MODULE_NOT_FOUND") {
            console.error("Error: Vite is not installed. Run: bun add -d vite");
          } else {
            console.error(
              `Error: Failed to load Vite from ${projectVite}: ${toErrorMessage(error)}`,
            );
          }
          process.exit(1);
          return;
        }

        const lanIp = getLanIp();

        console.log("Starting Couch Kit dev server...\n");

        const server = await vite.createServer({
          root: cwd,
          server: {
            port,
            host: options.host ? "0.0.0.0" : "localhost",
            open: options.open,
          },
          // No configFile: Vite finds vite.config.{ts,js,mjs,...} itself.
        });

        await server.listen();

        let shuttingDown = false;
        const shutdown = async () => {
          if (shuttingDown) return;
          shuttingDown = true;
          try {
            await server.close?.();
          } finally {
            process.exit(0);
          }
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);

        // Vite moves to the next free port when the requested one is taken, so
        // report the port it actually bound: phones need the real URL.
        const boundPort = listeningPort(server) ?? port;
        if (boundPort !== port) {
          console.log(
            `  Port ${port} is in use; using ${boundPort} instead.\n`,
          );
        }

        console.log(`  Local:   http://localhost:${boundPort}/`);

        if (lanIp && options.host) {
          console.log(
            formatLanOutput(`http://${lanIp}:${boundPort}/`, options.qr),
          );
        }

        console.log("\n  Press Ctrl+C to stop\n");
      } catch (error) {
        console.error(`Error: ${toErrorMessage(error)}`);
        process.exit(1);
      }
    },
  );
