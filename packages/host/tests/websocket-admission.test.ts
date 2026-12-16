import { FakeWebSocketServer, resetNativeFakes } from "./helpers/native-fakes";
import { beforeEach, describe, expect, test } from "bun:test";

// Loaded after the native mocks are registered.
const { GameWebSocketServer, isAllowedOrigin, DEFAULT_MAX_CONNECTIONS } =
  await import("../src/websocket");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function startServer(
  config: { maxConnections?: number; allowedOrigins?: string[] } = {},
) {
  const server = new GameWebSocketServer({ port: 8082, ...config });
  const connections: string[] = [];
  const messages: unknown[] = [];
  const disconnects: string[] = [];
  server.on("connection", (id) => connections.push(id));
  server.on("message", (_id, message) => messages.push(message));
  server.on("disconnect", (id) => disconnects.push(id));
  await server.start();
  return {
    server,
    connections,
    messages,
    disconnects,
    native: FakeWebSocketServer.latest(),
  };
}

beforeEach(resetNativeFakes);

describe("isAllowedOrigin", () => {
  test("allows clients that send no Origin (apps, bots, the CLI)", () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin("")).toBe(true);
  });

  test("allows pages served from the local network", () => {
    expect(isAllowedOrigin("http://192.168.1.25:8080")).toBe(true);
    expect(isAllowedOrigin("http://10.0.0.7:5173")).toBe(true);
    expect(isAllowedOrigin("http://172.20.1.1")).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:8080")).toBe(true);
    expect(isAllowedOrigin("http://living-room-tv.local:8080")).toBe(true);
  });

  test("refuses public websites and opaque origins", () => {
    expect(isAllowedOrigin("https://evil.example")).toBe(false);
    expect(isAllowedOrigin("http://8.8.8.8")).toBe(false);
    expect(isAllowedOrigin("http://172.32.0.1")).toBe(false);
    // A sandboxed frame or a data: page on any site.
    expect(isAllowedOrigin("null")).toBe(false);
    // A public name must not pass by looking like a local one.
    expect(isAllowedOrigin("http://192.168.1.25.evil.example")).toBe(false);
    expect(isAllowedOrigin("http://localhost.evil.example")).toBe(false);
  });

  test("allows origins the game listed", () => {
    const allowed = ["https://controller.example.com"];
    expect(isAllowedOrigin("https://controller.example.com", allowed)).toBe(
      true,
    );
    expect(isAllowedOrigin("https://other.example.com", allowed)).toBe(false);
  });
});

describe("GameWebSocketServer admission", () => {
  test("closes a socket opened by a public website before it can join", async () => {
    const { connections, messages, disconnects, native } = await startServer();

    const ws = native.connect("/ws", { Origin: "https://evil.example" });
    await flush();

    expect(connections).toHaveLength(0);
    expect(ws.closeCalls).toEqual([
      { code: 1008, reason: "Origin not allowed" },
    ]);
    // Nothing it sends is listened to, and its leaving is not announced.
    ws.receiveJson({ type: "JOIN" });
    ws.disconnect(1008, "Origin not allowed");
    expect(messages).toHaveLength(0);
    expect(disconnects).toHaveLength(0);
  });

  test("reads the Origin header whatever its case", async () => {
    const { connections, native } = await startServer();
    native.connect("/ws", { origin: "https://evil.example" });
    native.connect("/ws", { ORIGIN: "http://192.168.1.25:8080" });
    await flush();
    expect(connections).toHaveLength(1);
  });

  test("accepts the TV's own controller page and header-less clients", async () => {
    const { connections, native } = await startServer();
    native.connect("/ws", { Origin: "http://192.168.1.25:8080" });
    native.connect();
    expect(connections).toHaveLength(2);
  });

  test("holds at most maxConnections sockets, and frees a place when one leaves", async () => {
    const { connections, native } = await startServer({ maxConnections: 2 });
    const first = native.connect();
    native.connect();

    const extra = native.connect();
    await flush();
    expect(connections).toHaveLength(2);
    expect(extra.closeCalls).toEqual([{ code: 1013, reason: "Server full" }]);

    first.disconnect();
    native.connect();
    expect(connections).toHaveLength(3);
  });

  test("defaults to a cap well above a full party", () => {
    expect(DEFAULT_MAX_CONNECTIONS).toBe(64);
  });
});
