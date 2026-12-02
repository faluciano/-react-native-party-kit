import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import {
  RelayClientTransport,
  createRelayTransport,
} from "../src/relay-transport";
import { TransportReadyState } from "../src/transport";
import {
  RELAY_CLOSE_HOST_LEFT,
  RelayErrorCodes,
  RelayMessageTypes,
  relayRoomUrl,
} from "../src/relay-protocol";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static last(): MockWebSocket {
    return this.instances[this.instances.length - 1];
  }
  url: string;
  readyState = TransportReadyState.CONNECTING;
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  fireOpen() {
    this.readyState = TransportReadyState.OPEN;
    this.onopen?.();
  }
  fireMessage(obj: unknown) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  fireClose(code: number, reason?: string) {
    this.onclose?.({ code, reason });
  }
}

let original: unknown;
beforeEach(() => {
  MockWebSocket.instances = [];
  original = (globalThis as { WebSocket?: unknown }).WebSocket;
  (globalThis as { WebSocket?: unknown }).WebSocket = MockWebSocket;
});
afterEach(() => {
  (globalThis as { WebSocket?: unknown }).WebSocket = original;
});

const joined = (roomId = "R", peerId = "p") => ({
  type: RelayMessageTypes.ROOM_JOINED,
  roomId,
  peerId,
});

describe("RelayClientTransport", () => {
  test("scopes the session secret to its relay and room", () => {
    const a = new RelayClientTransport({ url: "ws://relay", roomId: "abcd" });
    const b = new RelayClientTransport({ url: "ws://relay", roomId: "WXYZ" });
    expect(a.sessionScope).toBe("relay:ws://relay#ABCD");
    expect(b.sessionScope).not.toBe(a.sessionScope);
  });

  test("sends JOIN_ROOM once the relay socket opens", () => {
    new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    // The room is in the URL so per-room relays (Durable Objects) can route
    // the socket before reading a frame; JOIN_ROOM is still sent for relays
    // that keep all rooms in one process.
    expect(ws.url).toBe("ws://relay/r/R");

    ws.fireOpen();
    expect(JSON.parse(ws.sent[0])).toEqual({
      type: RelayMessageTypes.JOIN_ROOM,
      roomId: "R",
    });
  });

  test("stays CONNECTING until ROOM_JOINED, then opens", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    let opened = false;
    t.onopen = () => (opened = true);

    ws.fireOpen();
    expect(t.readyState).toBe(TransportReadyState.CONNECTING);
    expect(opened).toBe(false);

    ws.fireMessage(joined());
    expect(t.readyState).toBe(TransportReadyState.OPEN);
    expect(opened).toBe(true);
  });

  test("wraps outbound messages in a DATA envelope (only when open)", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();

    // Before ROOM_JOINED, sends are dropped.
    t.send('{"type":"ACTION"}');
    expect(ws.sent).toHaveLength(1); // just JOIN_ROOM

    ws.fireMessage(joined());
    t.send('{"type":"ACTION"}');
    expect(JSON.parse(ws.sent[1])).toEqual({
      type: RelayMessageTypes.DATA,
      roomId: "R",
      data: '{"type":"ACTION"}',
    });
  });

  test("unwraps inbound DATA to onmessage", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();
    ws.fireMessage(joined());

    let got: string | null = null;
    t.onmessage = (data) => (got = data);
    ws.fireMessage({
      type: RelayMessageTypes.DATA,
      roomId: "R",
      data: '{"type":"WELCOME"}',
    });
    expect(got).toBe('{"type":"WELCOME"}');
  });

  test("relay ERROR is surfaced as a terminal (1008) close", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();

    let closeCode: number | null = null;
    t.onclose = (code) => (closeCode = code);

    ws.fireMessage({
      type: RelayMessageTypes.ERROR,
      code: "ROOM_NOT_FOUND",
      message: "nope",
    });
    // The transport closes the underlying socket...
    expect(ws.closed).not.toBeNull();
    // ...and reports 1008 regardless of the raw socket close code.
    ws.fireClose(1005);
    expect(closeCode).toBe(1008);
  });

  test("a per-frame relay ERROR after joining leaves the session open", () => {
    const relayErrors: string[] = [];
    const t = new RelayClientTransport({
      url: "ws://relay",
      roomId: "R",
      onRelayError: (code) => relayErrors.push(code),
    });
    const ws = MockWebSocket.last();
    ws.fireOpen();
    ws.fireMessage(joined());

    let closed = false;
    let errored = false;
    t.onclose = () => (closed = true);
    t.onerror = () => (errored = true);

    for (const code of [
      RelayErrorCodes.MESSAGE_TOO_LARGE,
      RelayErrorCodes.MALFORMED,
      RelayErrorCodes.NOT_IN_ROOM,
    ]) {
      ws.fireMessage({ type: RelayMessageTypes.ERROR, code, message: "x" });
    }

    expect(ws.closed).toBeNull();
    expect(closed).toBe(false);
    expect(errored).toBe(false);
    expect(t.readyState).toBe(TransportReadyState.OPEN);
    expect(relayErrors).toEqual([
      "MESSAGE_TOO_LARGE",
      "MALFORMED",
      "NOT_IN_ROOM",
    ]);
  });

  test("RATE_LIMITED after joining is terminal", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();
    ws.fireMessage(joined());

    let close: [number, string | undefined] | null = null;
    t.onclose = (code, reason) => (close = [code, reason]);
    ws.fireMessage({
      type: RelayMessageTypes.ERROR,
      code: RelayErrorCodes.RATE_LIMITED,
      message: "slow",
    });
    expect(ws.closed).not.toBeNull();
    ws.fireClose(1008);
    expect(close).toEqual([1008, "RATE_LIMITED"]);
  });

  test("ROOM_FULL before joining is terminal", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();

    let close: [number, string | undefined] | null = null;
    t.onclose = (code, reason) => (close = [code, reason]);
    ws.fireMessage({
      type: RelayMessageTypes.ERROR,
      code: RelayErrorCodes.ROOM_FULL,
      message: "full",
    });
    expect(ws.closed).not.toBeNull();
    ws.fireClose(1005);
    expect(close).toEqual([1008, "ROOM_FULL"]);
  });

  test("an unexpected socket close is reported as recoverable", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();
    ws.fireMessage(joined());

    let closeCode: number | null = null;
    t.onclose = (code) => (closeCode = code);
    ws.fireClose(1006);
    expect(closeCode).toBe(1006);
    expect(t.readyState).toBe(TransportReadyState.CLOSED);
  });

  test("the host leaving is reported as a terminal HOST_LEFT close", () => {
    const t = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws = MockWebSocket.last();
    ws.fireOpen();
    ws.fireMessage(joined());

    let closed: { code: number; reason?: string } | null = null;
    t.onclose = (code, reason) => (closed = { code, reason });
    ws.fireClose(RELAY_CLOSE_HOST_LEFT, "HOST_LEFT");

    // 1008 keeps the client from retrying a room that no longer exists.
    expect(closed).toEqual({ code: 1008, reason: RelayErrorCodes.HOST_LEFT });
  });

  test("close() only forwards reserved-safe codes to the socket", () => {
    const t1 = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws1 = MockWebSocket.last();
    t1.close(1000, "done");
    expect(ws1.closed).toEqual({ code: 1000, reason: "done" });

    const t2 = new RelayClientTransport({ url: "ws://relay", roomId: "R" });
    const ws2 = MockWebSocket.last();
    t2.close(1008); // reserved — not allowed on WebSocket.close
    expect(ws2.closed).toEqual({ code: undefined, reason: undefined });
  });

  test("createRelayTransport returns a fresh transport each call", () => {
    const factory = createRelayTransport({ url: "ws://relay", roomId: "R" });
    const a = factory();
    const b = factory();
    expect(a).not.toBe(b);
    expect(a).toBeInstanceOf(RelayClientTransport);
  });
});

describe("a missing relay url", () => {
  test("relayRoomUrl and the transport say the url is missing", () => {
    const missing = undefined as unknown as string;
    expect(() => relayRoomUrl(missing, "ABCD")).toThrow(
      "relay url is required",
    );
    expect(() => relayRoomUrl("  ", "ABCD")).toThrow("relay url is required");
    expect(() =>
      createRelayTransport({ url: missing, roomId: "ABCD" })(),
    ).toThrow("relay url is required");
  });
});

describe("relayRoomUrl", () => {
  test("appends the room path", () => {
    expect(relayRoomUrl("wss://relay.example.com", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD",
    );
  });

  test("tolerates a trailing slash", () => {
    expect(relayRoomUrl("wss://relay.example.com/", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD",
    );
  });

  test("keeps an existing query string after the room path", () => {
    expect(relayRoomUrl("wss://relay.example.com?token=x", "ABCD")).toBe(
      "wss://relay.example.com/r/ABCD?token=x",
    );
  });

  test("encodes room codes so they cannot alter the path", () => {
    expect(relayRoomUrl("wss://r", "A/../B")).toBe("wss://r/r/A%2F..%2FB");
  });
});
