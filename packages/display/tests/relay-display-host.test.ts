import {
  describe,
  expect,
  test,
  beforeEach,
  afterEach,
  setSystemTime,
} from "bun:test";
import type { IGameState, IAction } from "@couch-kit/core";
import {
  RELAY_CLOSE_HOST_REPLACED,
  RELAY_HOST_RESUME_GRACE_MS,
  RelayErrorCodes,
  RelayMessageTypes,
} from "@couch-kit/client";
import {
  DEFAULT_RELAY_STATE_THROTTLE_MS,
  RelayDisplayHost,
  RelayError,
  type RelayDisplayStatus,
} from "../src/relay-display-host";

// --- Minimal game under test ---------------------------------------------

interface TestState extends IGameState {
  score: number;
}
type TestAction = IAction & { type: "BUMP" };

const initialState: TestState = { status: "lobby", players: {}, score: 0 };
const reducer = (state: TestState, action: { type: string }): TestState =>
  action.type === "BUMP" ? { ...state, score: state.score + 1 } : state;

// A valid session secret: >=32 hex chars (dashes ignored).
const SECRET = "11111111-1111-1111-1111-111111111111";

// --- Mock WebSocket ------------------------------------------------------

class MockWebSocket {
  static last: MockWebSocket | null = null;
  static all: MockWebSocket[] = [];
  url: string;
  sent: string[] = [];
  closed = false;
  closeCode: number | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.last = this;
    MockWebSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number): void {
    this.closed = true;
    this.closeCode = code;
  }

  // Test helpers to simulate the wire.
  open(): void {
    this.onopen?.();
  }
  fromServer(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  fromServerRaw(data: string): void {
    this.onmessage?.({ data });
  }
  /** The relay (or the network) ends the connection. */
  serverClose(code = 1006, reason = ""): void {
    this.onclose?.({ code, reason });
  }

  /** Parsed frames this side sent, optionally filtered to relay DATA. */
  frames(): any[] {
    return this.sent.map((s) => JSON.parse(s));
  }
  /** Inner game messages carried by DATA envelopes (with `to` addressing). */
  dataMessages(): { to?: string; msg: any }[] {
    return this.frames()
      .filter((f) => f.type === RelayMessageTypes.DATA)
      .map((f) => ({ to: f.to, msg: JSON.parse(f.data) }));
  }
}

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));

let originalWebSocket: unknown;
beforeEach(() => {
  originalWebSocket = (globalThis as any).WebSocket;
  (globalThis as any).WebSocket = MockWebSocket;
  MockWebSocket.last = null;
  MockWebSocket.all = [];
});
afterEach(() => {
  (globalThis as any).WebSocket = originalWebSocket;
});

function makeHost(onError?: (e: Error) => void) {
  const host = new RelayDisplayHost<TestState, TestAction>({
    url: "wss://relay.test",
    roomId: "ROOM",
    reducer,
    initialState,
    // Broadcast promptly so tests don't race the ~33ms default throttle.
    stateThrottleMs: 1,
    ...(onError ? { onError } : {}),
  });
  const ws = MockWebSocket.last!;
  return { host, ws };
}

describe("RelayDisplayHost", () => {
  test("a missing relay url is refused with a message that names it", () => {
    expect(
      () =>
        new RelayDisplayHost({
          url: undefined as unknown as string,
          reducer,
          initialState,
        }),
    ).toThrow("relay url is required");
  });

  test("creates the room when the socket opens", () => {
    const { ws } = makeHost();
    ws.open();
    expect(ws.frames()).toEqual([
      { type: RelayMessageTypes.CREATE_ROOM, roomId: "ROOM" },
    ]);
  });

  test("exposes the initial authoritative state", () => {
    const { host } = makeHost();
    expect(host.getState()).toEqual(initialState);
  });

  test("a phone JOIN is welcomed as a unicast envelope to that peer", async () => {
    const { ws } = makeHost();
    ws.open();
    ws.sent.length = 0;

    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: "p1",
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: SECRET, name: "P1" },
      }),
    });
    await flush();

    const welcome = ws.dataMessages().find((d) => d.msg.type === "WELCOME");
    expect(welcome).toBeDefined();
    expect(welcome!.to).toBe("p1");
  });

  test("dispatch broadcasts a STATE_UPDATE envelope to the room", async () => {
    const { host, ws } = makeHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    // The runtime broadcasts only once someone has joined the game, not
    // merely the relay room.
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: "p1",
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: SECRET, name: "P1" },
      }),
    });
    await flush();
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    const broadcast = ws
      .dataMessages()
      .find((d) => d.msg.type === "STATE_UPDATE" && d.to === undefined);
    expect(broadcast).toBeDefined();
    expect(host.getState().score).toBe(1);
  });

  test("notifies subscribers on state change", () => {
    const { host } = makeHost();
    let calls = 0;
    const unsub = host.subscribe(() => {
      calls++;
    });
    host.dispatch({ type: "BUMP" });
    expect(calls).toBe(1);
    unsub();
    host.dispatch({ type: "BUMP" });
    expect(calls).toBe(1);
  });

  test("PEER_LEFT disconnects the peer without error", async () => {
    const { ws } = makeHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    expect(() =>
      ws.fromServer({
        type: RelayMessageTypes.PEER_LEFT,
        roomId: "ROOM",
        peerId: "p1",
      }),
    ).not.toThrow();
  });

  test("oversized inbound data is dropped, not forwarded to the runtime", async () => {
    const { ws } = makeHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    ws.sent.length = 0;

    const huge = "x".repeat(256 * 1024 + 1);
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: "p1",
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: SECRET, name: huge },
      }),
    });
    await flush();
    // Nothing sent back: the frame never reached the runtime.
    expect(ws.sent).toHaveLength(0);
  });

  test("unparseable inbound data is ignored", async () => {
    const { ws } = makeHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    ws.sent.length = 0;

    expect(() =>
      ws.fromServer({
        type: RelayMessageTypes.DATA,
        roomId: "ROOM",
        from: "p1",
        data: "{bad",
      }),
    ).not.toThrow();
    await flush();
    expect(ws.sent).toHaveLength(0);
  });

  test("a non-JSON relay frame is ignored", () => {
    const { ws } = makeHost();
    ws.open();
    expect(() => ws.fromServerRaw("not json")).not.toThrow();
  });

  test("a relay ERROR message surfaces to onError with its code", () => {
    const errors: Error[] = [];
    const { ws } = makeHost((e) => errors.push(e));
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ERROR,
      code: "ROOM_EXISTS",
      message: "boom",
    });
    expect(errors.map((e) => e.message)).toContain("boom");
    expect(errors[0]).toBeInstanceOf(RelayError);
    expect((errors[0] as RelayError).code).toBe("ROOM_EXISTS");
  });

  test("a refused create closes the display instead of leaving it connecting", () => {
    const errors: Error[] = [];
    const statuses: RelayDisplayStatus[] = [];
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
      onError: (e) => errors.push(e),
      onStatusChange: (s) => statuses.push(s),
    });
    const ws = MockWebSocket.last!;
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ERROR,
      code: RelayErrorCodes.SERVER_BUSY,
      message: "Too many rooms",
    });

    expect(host.status).toBe("closed");
    expect(statuses).toEqual(["closed"]);
    expect(ws.closed).toBe(true);
    expect(ws.closeCode).toBe(1000);
    expect((errors[0] as RelayError).code).toBe(RelayErrorCodes.SERVER_BUSY);

    // The close event that follows is not reported a second time, and nothing
    // reconnects.
    const sockets = MockWebSocket.all.length;
    ws.serverClose(1000);
    expect(errors).toHaveLength(1);
    expect(MockWebSocket.all.length).toBe(sockets);
  });

  test("a socket error is reported once, by the close that follows it", () => {
    const errors: Error[] = [];
    const { ws } = makeHost((e) => errors.push(e));
    ws.onerror?.(new Error("socket down"));
    expect(errors).toHaveLength(0);
    ws.serverClose(1006);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain("code 1006");
  });

  test("stop() closes the socket", () => {
    const { host, ws } = makeHost();
    ws.open();
    host.stop();
    expect(ws.closed).toBe(true);
  });
});

describe("relay connection lifecycle", () => {
  function makeTracked() {
    const statuses: RelayDisplayStatus[] = [];
    const errors: Error[] = [];
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
      stateThrottleMs: 1,
      onStatusChange: (status) => statuses.push(status),
      onError: (error) => errors.push(error),
    });
    return { host, ws: MockWebSocket.last!, statuses, errors };
  }

  async function joinPeer(ws: MockWebSocket, peerId: string, secret = SECRET) {
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId,
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: peerId,
      data: JSON.stringify({ type: "JOIN", payload: { name: "P", secret } }),
    });
    await flush();
  }

  test("is connecting until the relay confirms the room, then open", () => {
    const { host, ws, statuses } = makeTracked();
    expect(host.status).toBe("connecting");

    ws.open();
    expect(host.status).toBe("connecting");

    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
    });
    expect(host.status).toBe("open");
    expect(statuses).toEqual(["open"]);
  });

  test("does not write to a socket that has not opened", async () => {
    const { host, ws } = makeTracked();

    // A display that dispatches on mount broadcasts before the socket opens; a
    // real WebSocket throws on send while connecting.
    host.dispatch({ type: "BUMP" });
    await flush();

    expect(ws.sent).toEqual([]);
    expect(host.getState().score).toBe(1);
  });

  test("does not broadcast to an empty room", async () => {
    const { host, ws } = makeTracked();
    ws.open();
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    expect(ws.sent).toEqual([]);
  });

  test("a phone that joins later still receives the state it missed", async () => {
    const { host, ws } = makeTracked();
    ws.open();
    host.dispatch({ type: "BUMP" });
    await flush();

    await joinPeer(ws, "p1");

    const welcome = ws.dataMessages().find((d) => d.msg.type === "WELCOME");
    expect(welcome?.msg.payload.state.score).toBe(1);
  });

  test("losing the relay marks every phone disconnected and reports it", async () => {
    const { host, ws, statuses, errors } = makeTracked();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
    });
    await joinPeer(ws, "p1");
    expect(Object.values(host.getState().players)[0]?.connected).toBe(true);

    ws.serverClose(1006, "network");

    expect(host.status).toBe("closed");
    expect(statuses).toEqual(["open", "closed"]);
    expect(Object.values(host.getState().players)[0]?.connected).toBe(false);
    expect(errors.at(-1)?.message).toContain("Relay connection closed");
    expect(errors.at(-1)?.message).toContain("1006");
  });

  test("stops writing once the relay connection is gone", async () => {
    const { host, ws } = makeTracked();
    ws.open();
    await joinPeer(ws, "p1");
    ws.serverClose();
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    expect(ws.sent).toEqual([]);
  });

  test("stop() is a clean close, not an error", () => {
    const { host, ws, statuses, errors } = makeTracked();
    ws.open();
    host.stop();
    ws.serverClose(1000);

    expect(host.status).toBe("closed");
    expect(statuses).toEqual(["closed"]);
    expect(errors).toEqual([]);
  });

  test("defaults to a throttle the relay's rate limit can absorb", async () => {
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
    });
    const ws = MockWebSocket.last!;
    ws.open();
    await joinPeer(ws, "p1");
    ws.sent.length = 0;

    // Update continuously for a while, as a ticking game would.
    const started = Date.now();
    while (Date.now() - started < 300) {
      host.dispatch({ type: "BUMP" });
      await flush(5);
    }
    host.stop();

    const broadcasts = ws
      .dataMessages()
      .filter((d) => d.msg.type === "STATE_UPDATE").length;
    expect(broadcasts).toBeGreaterThanOrEqual(3);
    expect(broadcasts).toBeLessThanOrEqual(
      Math.ceil(300 / DEFAULT_RELAY_STATE_THROTTLE_MS) + 1,
    );
  });
});

/**
 * A projected game re-sends every player's own view on each state change. Those
 * go out as one `DATA_MULTI` frame rather than one frame per player, because a
 * relay bills and rate-limits per inbound frame.
 */
describe("projected state updates", () => {
  interface HandState extends IGameState {
    hands: Record<string, string>;
  }

  function makeProjectedHost(project: (s: HandState, id: string) => unknown) {
    const host = new RelayDisplayHost<HandState, TestAction>({
      url: "wss://relay.test",
      roomId: "ROOM",
      // Every action changes something each player can see: a view that
      // comes out unchanged is not sent again.
      reducer: (state) => ({ ...state, status: state.status + "!" }),
      initialState: { status: "lobby", players: {}, hands: { seat: "ACE" } },
      project,
      stateThrottleMs: 1,
    });
    return { host, ws: MockWebSocket.last! };
  }

  /** Brings a phone all the way to joined, so it is in `joinedConnections`. */
  async function join(ws: MockWebSocket, peerId: string) {
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId,
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: peerId,
      // A distinct secret per phone, or the second one resumes the first's
      // session instead of taking a seat of its own.
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: peerId.slice(-1).repeat(32), name: peerId },
      }),
    });
    await flush();
  }

  const multiFrames = (ws: MockWebSocket) =>
    ws.frames().filter((f) => f.type === RelayMessageTypes.DATA_MULTI);

  test("two players cost one frame, keyed by peer id", async () => {
    const { host, ws } = makeProjectedHost((state, id) => ({
      ...state,
      me: id,
    }));
    ws.open();
    await join(ws, "p1");
    await join(ws, "p2");
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    const frames = multiFrames(ws);
    expect(frames).toHaveLength(1);
    expect(Object.keys(frames[0].payloads).sort()).toEqual(["p1", "p2"]);
    // And no per-player DATA frames alongside it.
    expect(
      ws.dataMessages().filter((d) => d.msg.type === "STATE_UPDATE"),
    ).toEqual([]);
  });

  test("each payload carries that player's own projection", async () => {
    const { host, ws } = makeProjectedHost((state, id) => ({
      ...state,
      me: id,
    }));
    ws.open();
    await join(ws, "p1");
    await join(ws, "p2");
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    const { payloads } = multiFrames(ws)[0];
    // The projection is keyed off the player id, not the peer id, so assert the
    // two phones got *different* views rather than guessing the id.
    expect(payloads.p1).not.toEqual(payloads.p2);
  });

  test("packs views into several frames when one would be rejected", async () => {
    // Each view fits the relay's 256KB ceiling; two in one envelope do not.
    const bulk = "x".repeat(200 * 1024);
    const { host, ws } = makeProjectedHost((state) => ({ ...state, bulk }));
    ws.open();
    await join(ws, "p1");
    await join(ws, "p2");
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    // A frame over the ceiling is dropped by the relay and reaches nobody, so
    // each view travels in a frame that fits.
    const frames = multiFrames(ws);
    expect(frames.map((f) => Object.keys(f.payloads))).toEqual([
      ["p1"],
      ["p2"],
    ]);
    for (const raw of ws.sent) {
      expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(
        256 * 1024,
      );
    }
  });

  test("fills each frame before starting the next", async () => {
    // Five ~100KB views: two fit a 256KB frame, a third does not.
    const bulk = "x".repeat(100 * 1024);
    const { host, ws } = makeProjectedHost((state) => ({ ...state, bulk }));
    ws.open();
    for (const id of ["p1", "p2", "p3", "p4", "p5"]) await join(ws, id);
    ws.sent.length = 0;

    host.dispatch({ type: "BUMP" });
    await flush();

    const frames = multiFrames(ws);
    expect(frames.map((f) => Object.keys(f.payloads).length)).toEqual([
      2, 2, 1,
    ]);
    // Every phone still gets its own view, and nothing went out singly.
    expect(frames.flatMap((f) => Object.keys(f.payloads)).sort()).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "p5",
    ]);
    expect(
      ws.dataMessages().filter((d) => d.msg.type === "STATE_UPDATE"),
    ).toHaveLength(0);
    for (const raw of ws.sent) {
      expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(
        256 * 1024,
      );
    }
  });
});

describe("relay-assigned room codes", () => {
  /** A host that lets the relay pick the code. */
  function makeMintingHost() {
    const codes: string[] = [];
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      onRoomCode: (code) => codes.push(code),
      reducer,
      initialState,
      stateThrottleMs: 1,
    });
    return { host, ws: MockWebSocket.last!, codes };
  }

  test("addresses the mint path when no code is supplied", () => {
    const { ws } = makeMintingHost();
    // A sharded relay picks the object before reading any frame, so "give me a
    // room" has to be visible in the URL and cannot look like a room code.
    expect(ws.url).toBe("wss://relay.test/new");
  });

  test("asks the relay to choose, rather than naming a code", () => {
    const { ws } = makeMintingHost();
    ws.open();
    // An absent roomId is what the relay reads as "you pick"; sending null or
    // an empty string would be rejected as malformed.
    expect(ws.frames()).toEqual([{ type: RelayMessageTypes.CREATE_ROOM }]);
  });

  test("reports the code once the relay assigns it", () => {
    const { host, ws, codes } = makeMintingHost();
    ws.open();
    expect(host.roomCode).toBeNull();

    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "K7M2QX",
      peerId: "h",
    });

    expect(codes).toEqual(["K7M2QX"]);
    expect(host.roomCode).toBe("K7M2QX");
  });

  test("still addresses a caller-supplied code directly", () => {
    const { host, ws } = makeHost();
    expect(ws.url).toBe("wss://relay.test/r/ROOM");
    expect(host.roomCode).toBe("ROOM");
  });

  test("confirms a caller-supplied code when the relay acknowledges it", () => {
    const seen: string[] = [];
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      roomId: "ROOM",
      onRoomCode: (code) => seen.push(code),
      reducer,
      initialState,
      stateThrottleMs: 1,
    });
    const ws = MockWebSocket.last!;
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
    });

    expect(seen).toEqual(["ROOM"]);
    expect(host.roomCode).toBe("ROOM");
  });

  test("routes game traffic under the assigned code", async () => {
    const { ws } = makeMintingHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "K7M2QX",
      peerId: "h",
    });
    ws.sent.length = 0;

    // Nothing is sent before the room exists, so every envelope carries the
    // minted code rather than the placeholder it started with.
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "K7M2QX",
      peerId: "p1",
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "K7M2QX",
      from: "p1",
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: SECRET, name: "P1" },
      }),
    });
    await flush();

    const envelopes = ws
      .frames()
      .filter((f) => f.type === RelayMessageTypes.DATA);
    expect(envelopes.length).toBeGreaterThan(0);
    for (const envelope of envelopes) {
      expect(envelope.roomId).toBe("K7M2QX");
    }
  });
});

describe("resuming after a dropped connection", () => {
  const TOKEN = "ab".repeat(16);

  function makeResumable(options: { resume?: boolean } = {}) {
    const statuses: RelayDisplayStatus[] = [];
    const errors: Error[] = [];
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
      stateThrottleMs: 1,
      onStatusChange: (status) => statuses.push(status),
      onError: (error) => errors.push(error),
      // Reconnect in milliseconds, not the real quarter second.
      reconnect: { baseDelayMs: 5 },
      ...options,
    });
    const ws = MockWebSocket.last!;
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
      resumeToken: TOKEN,
    });
    return { host, ws, statuses, errors };
  }

  async function joinPeer(ws: MockWebSocket, peerId: string, secret: string) {
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId,
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: peerId,
      data: JSON.stringify({ type: "JOIN", payload: { name: peerId, secret } }),
    });
    await flush();
  }

  /** Waits for the reconnect attempt and returns its socket. */
  async function nextSocket(after: MockWebSocket): Promise<MockWebSocket> {
    for (let i = 0; i < 100 && MockWebSocket.last === after; i++) {
      await flush(10);
    }
    expect(MockWebSocket.last).not.toBe(after);
    return MockWebSocket.last!;
  }

  const SECRET_2 = "22222222-2222-2222-2222-222222222222";

  afterEach(() => {
    setSystemTime();
  });

  test("a drop keeps the phones, reconnects and takes the room back", async () => {
    const { host, ws, statuses, errors } = makeResumable();
    await joinPeer(ws, "p1", SECRET);

    ws.serverClose(1006);

    expect(host.status).toBe("reconnecting");
    // The phones are still connected to the relay; nothing is torn down.
    expect(Object.values(host.getState().players)[0]?.connected).toBe(true);
    expect(errors).toEqual([]);

    const next = await nextSocket(ws);
    // Straight to the room, not the mint path, claiming it with the token.
    expect(next.url).toBe("wss://relay.test/r/ROOM");
    next.open();
    expect(next.frames()).toEqual([
      {
        type: RelayMessageTypes.CREATE_ROOM,
        roomId: "ROOM",
        resumeToken: TOKEN,
      },
    ]);

    next.fromServer({
      type: RelayMessageTypes.ROOM_RESUMED,
      roomId: "ROOM",
      peerId: "h2",
      peers: ["p1"],
    });
    await flush();

    expect(host.status).toBe("open");
    expect(statuses).toEqual(["open", "reconnecting", "open"]);
    // Updates sent while the socket was down never arrived: catch everyone up.
    expect(
      next.dataMessages().some(({ msg }) => msg.type === "STATE_UPDATE"),
    ).toBe(true);
    expect(errors).toEqual([]);
    host.stop();
  });

  test("sends no game data on a reconnected socket until the room is resumed", async () => {
    const { host, ws, errors } = makeResumable();
    await joinPeer(ws, "p1", SECRET);
    ws.serverClose(1006);
    const next = await nextSocket(ws);
    next.open();

    host.dispatch({ type: "BUMP" });
    await flush();
    expect(next.frames().map((f) => f.type)).toEqual([
      RelayMessageTypes.CREATE_ROOM,
    ]);

    next.fromServer({
      type: RelayMessageTypes.ROOM_RESUMED,
      roomId: "ROOM",
      peerId: "h2",
      peers: ["p1"],
    });
    await flush();
    expect(
      next.dataMessages().some(({ msg }) => msg.type === "STATE_UPDATE"),
    ).toBe(true);
    expect(errors).toEqual([]);
    host.stop();
  });

  test("reconciles phones that left or arrived while the display was away", async () => {
    const { host, ws } = makeResumable();
    await joinPeer(ws, "p1", SECRET);
    ws.serverClose(1006);
    const next = await nextSocket(ws);
    next.open();

    next.fromServer({
      type: RelayMessageTypes.ROOM_RESUMED,
      roomId: "ROOM",
      peerId: "h2",
      peers: ["p2"],
    });
    // p2's JOIN was held by the relay and follows the resume.
    next.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: "p2",
      data: JSON.stringify({
        type: "JOIN",
        payload: { name: "p2", secret: SECRET_2 },
      }),
    });
    await flush();

    const players = Object.values(host.getState().players);
    expect(players.find((p) => p.name === "p1")?.connected).toBe(false);
    expect(players.find((p) => p.name === "p2")?.connected).toBe(true);
    expect(
      next
        .dataMessages()
        .find(({ msg, to }) => msg.type === "WELCOME" && to === "p2"),
    ).toBeDefined();
    host.stop();
  });

  test("a room the relay no longer has ends the game", async () => {
    const { host, ws, errors } = makeResumable();
    await joinPeer(ws, "p1", SECRET);
    ws.serverClose(1006);
    const next = await nextSocket(ws);
    next.open();

    next.fromServer({
      type: RelayMessageTypes.ERROR,
      code: RelayErrorCodes.ROOM_NOT_FOUND,
      message: "Room not found",
    });

    expect(host.status).toBe("closed");
    expect(next.closed).toBe(true);
    expect(Object.values(host.getState().players)[0]?.connected).toBe(false);
    expect(errors.at(-1)?.message).toContain("expired");

    // Its close event arriving afterwards changes nothing.
    next.serverClose(1000);
    await flush(40);
    expect(MockWebSocket.last).toBe(next);
  });

  test("gives up once the relay's grace period has passed", async () => {
    const { host, ws } = makeResumable();
    const start = Date.now();
    ws.serverClose(1006);
    const next = await nextSocket(ws);

    setSystemTime(new Date(start + RELAY_HOST_RESUME_GRACE_MS + 1));
    next.serverClose(1006);

    expect(host.status).toBe("closed");
    await flush(40);
    expect(MockWebSocket.last).toBe(next);
  });

  test("a deliberate close from the relay is not retried", () => {
    for (const code of [1008, RELAY_CLOSE_HOST_REPLACED]) {
      MockWebSocket.all = [];
      const { host, ws } = makeResumable();
      ws.serverClose(code);
      expect(host.status).toBe("closed");
      expect(MockWebSocket.all).toHaveLength(1);
    }
  });

  test("resume: false ends the room on any drop", () => {
    const { host, ws } = makeResumable({ resume: false });
    ws.serverClose(1006);
    expect(host.status).toBe("closed");
  });

  test("a relay that issues no token is not resumed", () => {
    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
      onError: () => {},
    });
    const ws = MockWebSocket.last!;
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
    });
    ws.serverClose(1006);
    expect(host.status).toBe("closed");
  });

  test("stop() while reconnecting cancels the attempt", async () => {
    const { host, ws } = makeResumable();
    ws.serverClose(1006);
    host.stop();

    await flush(40);
    expect(MockWebSocket.all).toHaveLength(1);
    expect(host.status).toBe("closed");
  });

  test("stop() closes deliberately, so the relay ends the room at once", () => {
    const { host, ws } = makeResumable();
    host.stop();
    expect(ws.closeCode).toBe(1000);
  });

  test("late events from a replaced socket are ignored", async () => {
    const { host, ws } = makeResumable();
    ws.serverClose(1006);
    const next = await nextSocket(ws);
    next.open();
    next.fromServer({
      type: RelayMessageTypes.ROOM_RESUMED,
      roomId: "ROOM",
      peerId: "h2",
      peers: [],
    });

    ws.serverClose(1006);
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "ghost",
    });

    expect(host.status).toBe("open");
    expect(MockWebSocket.last).toBe(next);
    host.stop();
  });
});

describe("updateConfig", () => {
  test("updates reducer and callbacks in place without recreating the socket", async () => {
    const firstCodes: string[] = [];
    const secondCodes: string[] = [];
    const firstStatuses: RelayDisplayStatus[] = [];
    const secondStatuses: RelayDisplayStatus[] = [];
    const secondErrors: Error[] = [];

    const host = new RelayDisplayHost<TestState, TestAction>({
      url: "wss://relay.test",
      reducer,
      initialState,
      stateThrottleMs: 1,
      onRoomCode: (code) => firstCodes.push(code),
      onStatusChange: (status) => firstStatuses.push(status),
    });
    const ws = MockWebSocket.last!;
    ws.open();

    const addTen = (state: TestState, action: { type: string }): TestState =>
      action.type === "BUMP" ? { ...state, score: state.score + 10 } : state;

    host.updateConfig({
      url: "wss://relay.test",
      reducer: addTen,
      initialState,
      onRoomCode: (code) => secondCodes.push(code),
      onStatusChange: (status) => secondStatuses.push(status),
      onError: (err) => secondErrors.push(err),
    });

    expect(MockWebSocket.all).toHaveLength(1);

    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "LIVE42",
      peerId: "h",
    });
    host.dispatch({ type: "BUMP" });
    ws.fromServer({
      type: RelayMessageTypes.ERROR,
      code: RelayErrorCodes.RATE_LIMITED,
      message: "slow down",
    });

    expect(firstCodes).toEqual([]);
    expect(secondCodes).toEqual(["LIVE42"]);
    expect(firstStatuses).toEqual([]);
    expect(secondStatuses).toEqual(["open"]);
    expect(host.getState().score).toBe(10);
    expect(secondErrors).toHaveLength(1);
    expect((secondErrors[0] as RelayError).code).toBe(
      RelayErrorCodes.RATE_LIMITED,
    );

    host.stop();
  });

  test("kickPlayer sends KICKED to the peer, removes them, and returns false for unknown ids", async () => {
    const { host, ws } = makeHost();
    ws.open();
    ws.fromServer({
      type: RelayMessageTypes.ROOM_CREATED,
      roomId: "ROOM",
      peerId: "h",
    });
    ws.fromServer({
      type: RelayMessageTypes.PEER_JOINED,
      roomId: "ROOM",
      peerId: "p1",
    });
    ws.fromServer({
      type: RelayMessageTypes.DATA,
      roomId: "ROOM",
      from: "p1",
      data: JSON.stringify({
        type: "JOIN",
        payload: { secret: SECRET, name: "Alice" },
      }),
    });
    await flush();

    const playerIds = Object.keys(host.getState().players);
    expect(playerIds).toHaveLength(1);
    const playerId = playerIds[0]!;

    ws.sent.length = 0;
    expect(host.kickPlayer("missing-player")).toBe(false);
    expect(host.kickPlayer(playerId, "Removed by host")).toBe(true);
    expect(host.getState().players[playerId]).toBeUndefined();

    const kickedMsg = ws
      .dataMessages()
      .find((d) => d.to === "p1" && d.msg.type === "ERROR");
    expect(kickedMsg?.msg.payload).toEqual({
      code: "KICKED",
      message: "Removed by host",
    });

    host.stop();
  });
});
