/**
 * In-memory stand-ins for the native modules the host imports.
 *
 * The `CouchKitServer` and `CouchKitNetwork` Expo modules, `expo-file-system`,
 * `expo-network` and `react-native` need a device, so this module replaces them with small fakes
 * via `mock.module`. Mocks are process-global in Bun, which is why every test
 * file that needs them imports this one module instead of declaring its own:
 * it is evaluated once, so all files share the same fakes and the same state.
 *
 * Import it before the source under test, and load that source with a dynamic
 * `await import(...)` so the mocks are in place when it resolves its imports.
 * Call {@link resetNativeFakes} in `beforeEach` to start from a clean slate.
 */
import { mock } from "bun:test";

// ─── CouchKitServer native module ────────────────────────────────────────────

type Listener = (event: never) => void;

/**
 * The fake native module itself: what `requireOptionalNativeModule` returns.
 * Tests drive it through {@link FakeWebSocketServer}, {@link FakeStaticServer}
 * and {@link FakeServerWebSocket} rather than calling it directly.
 */
export const nativeModule = {
  listeners: new Map<string, Set<Listener>>(),
  /** Open connections of the running WebSocket server, by connection id. */
  sockets: new Map<string, FakeServerWebSocket>(),
  nextConnectionId: 1,

  addListener(eventName: string, listener: Listener): { remove(): void } {
    let set = nativeModule.listeners.get(eventName);
    if (!set) nativeModule.listeners.set(eventName, (set = new Set()));
    set.add(listener);
    return { remove: () => void set.delete(listener) };
  },

  emit(eventName: string, event: unknown): void {
    for (const listener of [...(nativeModule.listeners.get(eventName) ?? [])]) {
      (listener as (event: unknown) => void)(event);
    }
  },

  listenerCount(): number {
    let count = 0;
    for (const set of nativeModule.listeners.values()) count += set.size;
    return count;
  },

  startStaticServer(
    port: number,
    rootDir: string,
    host: string,
  ): Promise<number> {
    return new FakeStaticServer().start(port, rootDir, host);
  },

  async stopStaticServer(): Promise<void> {
    const running = FakeStaticServer.native;
    if (!running) return;
    running.stopCalls++;
    running.running = false;
    FakeStaticServer.native = null;
  },

  async startWebSocketServer(
    port: number,
    path: string,
    maxMessageBytes: number,
    host: string,
  ): Promise<number> {
    return new FakeWebSocketServer().start(port, path, maxMessageBytes, host);
  },

  async stopWebSocketServer(): Promise<void> {
    const running = FakeWebSocketServer.native;
    if (!running) return;
    running.stopCalls++;
    if (running.stopError) throw running.stopError;
    FakeWebSocketServer.native = null;
    nativeModule.sockets.clear();
  },

  async send(connectionId: string, text: string): Promise<boolean> {
    const ws = nativeModule.sockets.get(connectionId);
    if (!ws) return false;
    if (ws.sendError) throw ws.sendError;
    ws.sent.push(text);
    return true;
  },

  async close(
    connectionId: string,
    code: number,
    reason: string,
  ): Promise<boolean> {
    const ws = nativeModule.sockets.get(connectionId);
    if (!ws) return false;
    ws.closeCalls.push({ code, reason });
    if (ws.closeError) throw ws.closeError;
    return true;
  },
};

/**
 * What `CouchKitNetwork.getNetworkInterfaces()` resolves to, or rejects with. Empty
 * by default, so the address comes from {@link network} (expo-network).
 */
export const networkInterfaces: {
  entries: { name: string; address: string; pointToPoint: boolean }[];
  error: unknown;
} = { entries: [], error: null };

/** When false, the native module is missing from the build (iOS, web, stale app). */
export const nativeModuleState = { available: true };

/** The fake `CouchKitNetwork` module: reports {@link networkInterfaces}. */
export const networkModule = {
  async getNetworkInterfaces(): Promise<
    { name: string; address: string; pointToPoint: boolean }[]
  > {
    if (networkInterfaces.error !== null) throw networkInterfaces.error;
    return networkInterfaces.entries.map((entry) => ({ ...entry }));
  },
};

mock.module("expo", () => ({
  requireOptionalNativeModule: (name: string) => {
    if (!nativeModuleState.available) return null;
    if (name === "CouchKitServer") return nativeModule;
    if (name === "CouchKitNetwork") return networkModule;
    return null;
  },
}));

/** A phone's connection, as the test drives it: receive frames, close, error. */
export class FakeServerWebSocket {
  /** Raw frames the server sent, in order. */
  readonly sent: string[] = [];
  readonly closeCalls: { code?: number; reason?: string }[] = [];
  /** When set, the native `send()` rejects with it. */
  sendError: Error | null = null;
  /** When set, the native `close()` rejects with it. */
  closeError: Error | null = null;

  constructor(readonly id: string) {}

  /** Delivers an inbound text message from the phone. */
  receive(data: string): void {
    nativeModule.emit("onWebSocketMessage", { connectionId: this.id, data });
  }

  /** Delivers an inbound message holding `message` serialized as JSON. */
  receiveJson(message: unknown): void {
    this.receive(JSON.stringify(message));
  }

  /** The phone hangs up, or the native server confirms a close it started. */
  disconnect(code = 1000, reason = ""): void {
    nativeModule.sockets.delete(this.id);
    nativeModule.emit("onWebSocketClose", {
      connectionId: this.id,
      code,
      reason,
      wasClean: code === 1000,
    });
  }

  /** The socket reports a transport error. */
  fail(message: string): void {
    nativeModule.emit("onWebSocketError", { connectionId: this.id, message });
  }

  /** Sent frames, parsed. */
  messages(): { type: string; payload?: unknown }[] {
    return this.sent.map((frame) => JSON.parse(frame));
  }

  messageTypes(): string[] {
    return this.messages().map((message) => message.type);
  }
}

/** One `startWebSocketServer` call. */
export class FakeWebSocketServer {
  static instances: FakeWebSocketServer[] = [];
  /** When set, the next start rejects with it (then it is cleared). */
  static nextStartError: unknown = null;
  /** The running server, if any. The native module runs one at a time. */
  static native: FakeWebSocketServer | null = null;

  startArgs: {
    port: number;
    path: string;
    maxMessageBytes: number;
    host: string;
  } | null = null;
  stopCalls = 0;
  /** When set, stopping this server rejects with it. */
  stopError: Error | null = null;

  constructor() {
    FakeWebSocketServer.instances.push(this);
  }

  async start(
    port: number,
    path: string,
    maxMessageBytes: number,
    host: string,
  ): Promise<number> {
    const error = FakeWebSocketServer.nextStartError;
    FakeWebSocketServer.nextStartError = null;
    if (error !== null) throw error;
    if (FakeWebSocketServer.native !== null) {
      throw new Error("The WebSocket server is already running");
    }
    this.startArgs = { port, path, maxMessageBytes, host };
    FakeWebSocketServer.native = this;
    return port;
  }

  /** Opens a new phone connection on `path`, as the native server would. */
  connect(
    path = "/ws",
    headers: Record<string, string> = {},
  ): FakeServerWebSocket {
    const ws = new FakeServerWebSocket(`c${nativeModule.nextConnectionId++}`);
    nativeModule.sockets.set(ws.id, ws);
    // The native server reports header names in lower case.
    const lowered: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers)) {
      lowered[name.toLowerCase()] = value;
    }
    nativeModule.emit("onWebSocketOpen", {
      connectionId: ws.id,
      path,
      query: "",
      headers: lowered,
    });
    return ws;
  }

  /** The most recently started server. */
  static latest(): FakeWebSocketServer {
    const server = FakeWebSocketServer.instances.at(-1);
    if (!server) throw new Error("No WebSocket server was started");
    return server;
  }
}

// ─── CouchKitServer: static files ────────────────────────────────────────────

interface Deferred {
  promise: Promise<number>;
  resolve: (port: number) => void;
  reject: (error: unknown) => void;
}

function deferred(): Deferred {
  let resolve!: (port: number) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<number>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** One `startStaticServer` call. */
export class FakeStaticServer {
  static instances: FakeStaticServer[] = [];
  /** When set, the next start rejects with it (then it is cleared). */
  static nextStartError: unknown = null;
  /**
   * The running static server. As on the device there is one at a time: a
   * start while another holds the slot is refused, and a stop stops whichever
   * is running.
   */
  static native: FakeStaticServer | null = null;
  /**
   * When true, a start stays pending until the test calls
   * {@link FakeStaticServer.finishStart} — to model a slow native start.
   */
  static holdStart = false;

  startArgs: { port: number; rootDir: string; host?: string } | null = null;
  stopCalls = 0;
  /** Whether this start succeeded and the server has not been stopped since. */
  running = false;
  private pending: Deferred | null = null;

  constructor() {
    FakeStaticServer.instances.push(this);
  }

  start(port: number, rootDir: string, host?: string): Promise<number> {
    this.startArgs = { port, rootDir, host };
    const error = FakeStaticServer.nextStartError;
    FakeStaticServer.nextStartError = null;
    if (error !== null) return Promise.reject(error);
    if (!FakeStaticServer.holdStart) return this.bind(port);
    this.pending = deferred();
    return this.pending.promise;
  }

  /** Completes a start held by {@link FakeStaticServer.holdStart}. */
  finishStart(): void {
    if (!this.pending || !this.startArgs) throw new Error("No start pending");
    this.bind(this.startArgs.port).then(
      this.pending.resolve,
      this.pending.reject,
    );
    this.pending = null;
  }

  private bind(port: number): Promise<number> {
    if (FakeStaticServer.native !== null) {
      return Promise.reject(new Error("The static server is already running"));
    }
    FakeStaticServer.native = this;
    this.running = true;
    return Promise.resolve(port);
  }
}

// ─── expo-network ────────────────────────────────────────────────────────────

/** What `Network.getIpAddressAsync()` resolves to, or rejects with. */
export const network: { ip: string | null; error: unknown } = {
  ip: "192.168.1.20",
  error: null,
};

export const getIpAddressAsync = mock(async () => {
  if (network.error !== null) throw network.error;
  return network.ip;
});

mock.module("expo-network", () => ({ getIpAddressAsync }));

// ─── react-native ────────────────────────────────────────────────────────────

/** Mutable so a test can switch platforms; read by the source at call time. */
export const Platform: { OS: string } = { OS: "android" };

mock.module("react-native", () => ({ Platform }));

// ─── expo-file-system ────────────────────────────────────────────────────────

/**
 * A tiny filesystem: `assets` holds the APK's `asset:///www/...` contents,
 * `dirs` and `files` the writable document directory.
 */
export const fs = {
  assets: new Map<string, Uint8Array>(),
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  /** Every operation, in order — to assert the sequence of side effects. */
  log: [] as string[],
  /** When set, writing a file at this URI fails. */
  failWriteAt: null as string | null,
  /**
   * How `File.write()` behaves. `"sync"` is expo-file-system before SDK 58:
   * the bytes are on disk, or the call has thrown, by the time it returns.
   * `"async"` is SDK 58 and later: it returns a promise, and the bytes land
   * (or the failure surfaces) only when that promise settles, a little later.
   */
  writeMode: "sync" as "sync" | "async",
};

/** How long an `"async"` write takes: longer than the yields between files. */
const ASYNC_WRITE_MS = 20;

type UriLike = string | { uri: string };

function join(parent: UriLike, name?: string): string {
  const base = typeof parent === "string" ? parent : parent.uri;
  if (name === undefined) return base;
  return `${base.replace(/\/$/, "")}/${name}`;
}

export class FakeDirectory {
  readonly uri: string;

  constructor(parent: UriLike, name?: string) {
    this.uri = join(parent, name);
  }

  get exists(): boolean {
    return fs.dirs.has(this.uri);
  }

  /** Like expo-file-system: parents must exist unless `intermediates`. */
  create(
    options: { intermediates?: boolean; idempotent?: boolean } = {},
  ): void {
    const parentOf = (uri: string) => uri.slice(0, uri.lastIndexOf("/"));
    const isRoot = (uri: string) => uri === Paths.document.uri;
    const parent = parentOf(this.uri);
    if (!options.intermediates && !isRoot(parent) && !fs.dirs.has(parent)) {
      throw new Error(`Parent directory does not exist: ${parent}`);
    }
    if (options.intermediates) {
      const missing: string[] = [];
      for (let p = parent; !isRoot(p) && !fs.dirs.has(p); p = parentOf(p)) {
        if (!p.includes("/")) break;
        missing.unshift(p);
      }
      for (const dir of missing) {
        fs.log.push(`mkdir ${dir}`);
        fs.dirs.add(dir);
      }
    }
    fs.log.push(`mkdir ${this.uri}`);
    fs.dirs.add(this.uri);
  }

  delete(): void {
    fs.log.push(`rm ${this.uri}`);
    const prefix = `${this.uri}/`;
    fs.dirs.delete(this.uri);
    for (const dir of [...fs.dirs]) {
      if (dir.startsWith(prefix)) fs.dirs.delete(dir);
    }
    for (const file of [...fs.files.keys()]) {
      if (file.startsWith(prefix)) fs.files.delete(file);
    }
  }
}

export class FakeFile {
  readonly uri: string;

  constructor(parent: UriLike, name?: string) {
    this.uri = join(parent, name);
  }

  bytesSync(): Uint8Array {
    const bytes = fs.assets.get(this.uri);
    if (!bytes) throw new Error(`Asset not found: ${this.uri}`);
    return bytes;
  }

  write(content: Uint8Array): void | Promise<void> {
    const commit = () => {
      if (fs.failWriteAt === this.uri) throw new Error("Disk full");
      fs.log.push(`write ${this.uri}`);
      fs.files.set(this.uri, content);
    };
    if (fs.writeMode === "sync") return commit();
    return new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        try {
          commit();
          resolve();
        } catch (error) {
          reject(error);
        }
      }, ASYNC_WRITE_MS);
    });
  }
}

/** `bundle` is mutable so a test can model Android, where it is missing. */
export const Paths: {
  document: FakeDirectory;
  bundle: { uri: string } | undefined;
} = {
  document: new FakeDirectory("file:///data/user/0/com.game/files"),
  bundle: { uri: "file:///var/containers/Bundle/Game.app/" },
};

mock.module("expo-file-system", () => ({
  Paths,
  File: FakeFile,
  Directory: FakeDirectory,
}));

// ─── Reset ───────────────────────────────────────────────────────────────────

export function resetNativeFakes(): void {
  nativeModule.listeners.clear();
  nativeModule.sockets.clear();
  nativeModule.nextConnectionId = 1;
  nativeModuleState.available = true;
  FakeWebSocketServer.instances = [];
  FakeWebSocketServer.nextStartError = null;
  FakeWebSocketServer.native = null;
  FakeStaticServer.instances = [];
  FakeStaticServer.nextStartError = null;
  FakeStaticServer.native = null;
  FakeStaticServer.holdStart = false;
  network.ip = "192.168.1.20";
  networkInterfaces.entries = [];
  networkInterfaces.error = null;
  network.error = null;
  getIpAddressAsync.mockClear();
  Platform.OS = "android";
  fs.assets.clear();
  fs.dirs.clear();
  fs.files.clear();
  fs.log.length = 0;
  fs.failWriteAt = null;
  fs.writeMode = "sync";
  Paths.bundle = { uri: "file:///var/containers/Bundle/Game.app/" };
}
