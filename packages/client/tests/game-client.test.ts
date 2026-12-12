import { describe, expect, test } from "bun:test";
import type { HostMessage, IGameState } from "@couch-kit/core";
import {
  ErrorCodes,
  GameClient,
  TransportReadyState,
  ClientActionErrorCodes,
  type ClientConfig,
  type ClientTransport,
  type ErrorCode,
  type GameClientSnapshot,
} from "../src/core";

interface CounterState extends IGameState {
  count: number;
}
type CounterAction = { type: "INC" } | { type: "ILLEGAL" };

const initialState: CounterState = { status: "lobby", players: {}, count: 0 };

const reducer = (state: CounterState, action: CounterAction): CounterState =>
  action.type === "INC" || action.type === "ILLEGAL"
    ? { ...state, count: state.count + 1 }
    : state;

class FakeTransport implements ClientTransport {
  readyState: number = TransportReadyState.CONNECTING;
  readonly sent: { type: string; payload: unknown; id?: string }[] = [];
  closeCalled = false;
  throwOnSend = false;
  onopen?: () => void;
  onmessage?: (data: string) => void;
  onclose?: (code: number, reason?: string) => void;
  onerror?: (error?: unknown) => void;

  send(data: string): void {
    if (this.throwOnSend) {
      throw new Error("send failed");
    }
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.closeCalled = true;
    this.readyState = TransportReadyState.CLOSING;
    setTimeout(() => this.drop(1006), 5);
  }

  open(): void {
    this.readyState = TransportReadyState.OPEN;
    this.onopen?.();
  }

  receive(message: HostMessage): void {
    this.onmessage?.(JSON.stringify(message));
  }

  receiveRaw(raw: string): void {
    this.onmessage?.(raw);
  }

  drop(code: number, reason?: string): void {
    this.readyState = TransportReadyState.CLOSED;
    this.onclose?.(code, reason);
  }

  fail(error: unknown = new Error("socket error")): void {
    this.onerror?.(error);
  }

  sentTypes(): string[] {
    return this.sent.map((m) => m.type);
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const welcome = (count: number, serverTime = Date.now()): HostMessage => ({
  type: "WELCOME",
  payload: {
    playerId: "player-1",
    state: { ...initialState, count },
    serverTime,
  },
});

const stateUpdate = (count: number): HostMessage => ({
  type: "STATE_UPDATE",
  payload: { newState: { ...initialState, count }, timestamp: Date.now() },
});

function createClient(
  overrides: Partial<ClientConfig<CounterState, CounterAction>> = {},
) {
  const transports: FakeTransport[] = [];
  const baseConfig: ClientConfig<CounterState, CounterAction> = {
    initialState,
    baseDelay: 10,
    maxDelay: 10,
    createTransport: () => {
      const transport = new FakeTransport();
      transports.push(transport);
      return transport;
    },
    ...overrides,
  };
  const client = new GameClient<CounterState, CounterAction>(baseConfig);
  return { client, transports, baseConfig };
}

describe("GameClient (headless, no React)", () => {
  test("auto-connects by default, sends JOIN, and hydrates on WELCOME", () => {
    const connectedCalls: number[] = [];
    const { client, transports } = createClient({
      name: "Bob",
      avatar: "🎲",
      onConnect: () => connectedCalls.push(1),
    });

    expect(transports).toHaveLength(1);
    expect(client.getSnapshot().status).toBe("connecting");
    expect(client.getState()).toEqual(initialState);

    transports[0].open();
    expect(connectedCalls).toEqual([1]);
    expect(client.getSnapshot().status).toBe("connected");

    const join = transports[0].sent.find((m) => m.type === "JOIN");
    expect(join?.payload).toMatchObject({ name: "Bob", avatar: "🎲" });

    transports[0].receive(welcome(7));
    expect(client.getSnapshot()).toMatchObject({
      status: "connected",
      playerId: "player-1",
      disconnectReason: null,
    });
    expect(client.getState().count).toBe(7);

    client.destroy();
  });

  test("autoConnect: false defers connection until connect() is called", () => {
    const { client, transports } = createClient({ autoConnect: false });

    expect(transports).toHaveLength(0);
    expect(client.getSnapshot().status).toBe("disconnected");

    client.connect();
    expect(transports).toHaveLength(1);
    expect(client.getSnapshot().status).toBe("connecting");

    // Calling connect() while already connecting is a no-op.
    client.connect();
    expect(transports).toHaveLength(1);

    client.destroy();
  });

  test("subscribe and getSnapshot are referentially stable", () => {
    const { client, transports } = createClient({ timeSync: false });
    const snapshots: GameClientSnapshot<CounterState>[] = [];
    const unsub = client.subscribe(() => {
      snapshots.push(client.getSnapshot());
    });

    const initialSnap = client.getSnapshot();
    expect(client.getSnapshot()).toBe(initialSnap);

    transports[0].open();
    expect(snapshots).toHaveLength(1);
    expect(client.getSnapshot()).toBe(snapshots[0]);
    expect(snapshots[0]).not.toBe(initialSnap);

    // WELCOME sets playerId and hydrates state in a single notification.
    transports[0].receive(welcome(4));
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1].playerId).toBe("player-1");
    expect(snapshots[1].state.count).toBe(4);

    // Repeating an identical STATE_UPDATE keeps the exact same snapshot and
    // state references and triggers zero notifications.
    const snapBefore = client.getSnapshot();
    const stateBefore = client.getState();
    for (let i = 0; i < 4; i++) {
      transports[0].receive(stateUpdate(4));
    }
    expect(client.getSnapshot()).toBe(snapBefore);
    expect(client.getState()).toBe(stateBefore);
    expect(snapshots).toHaveLength(2);

    // Unsubscribing stops further notifications.
    unsub();
    transports[0].receive(stateUpdate(5));
    expect(client.getState().count).toBe(5);
    expect(snapshots).toHaveLength(2);

    client.destroy();
  });

  test("unsubscribing during notification does not skip other listeners", () => {
    const { client, transports } = createClient({ timeSync: false });
    const calls: string[] = [];
    let unsubA: (() => void) | null = null;
    unsubA = client.subscribe(() => {
      calls.push("A");
      unsubA?.();
    });
    client.subscribe(() => {
      calls.push("B");
    });

    transports[0].open();
    expect(calls).toEqual(["A", "B"]);

    transports[0].receive(welcome(1));
    expect(calls).toEqual(["A", "B", "B"]);

    client.destroy();
  });

  test("supports projected non-IGameState views without casts or reducer", () => {
    interface HandView {
      readonly hand: readonly string[];
      readonly myTurn: boolean;
      readonly tableCount: number;
    }
    type CardAction = { type: "PLAY_CARD"; card: string } | { type: "PASS" };

    const transports: FakeTransport[] = [];
    const client = new GameClient<HandView, CardAction>({
      initialState: { hand: [], myTurn: false, tableCount: 0 },
      timeSync: false,
      createTransport: () => {
        const t = new FakeTransport();
        transports.push(t);
        return t;
      },
    });

    transports[0].open();
    transports[0].receive({
      type: "WELCOME",
      payload: {
        playerId: "p-south",
        state: { hand: ["AS", "KH"], myTurn: true, tableCount: 1 },
        serverTime: Date.now(),
      },
    });

    expect(client.getState()).toEqual({
      hand: ["AS", "KH"],
      myTurn: true,
      tableCount: 1,
    });
    expect(client.getSnapshot().playerId).toBe("p-south");

    const handBefore = client.getState().hand;
    transports[0].receive({
      type: "STATE_UPDATE",
      payload: {
        newState: { hand: ["AS", "KH"], myTurn: false, tableCount: 2 },
        timestamp: Date.now(),
      },
    });

    // Unchanged slices keep their identity via structural sharing.
    expect(client.getState().hand).toBe(handBefore);
    expect(client.getState().myTurn).toBe(false);
    expect(client.getState().tableCount).toBe(2);

    const sent = client.sendAction({ type: "PLAY_CARD", card: "AS" });
    expect(sent).toBe(true);
    expect(transports[0].sent.at(-1)).toEqual({
      type: "ACTION",
      payload: { type: "PLAY_CARD", card: "AS" },
    });

    client.destroy();
  });

  test("infers projected state type without explicit generic arguments", () => {
    const transports: FakeTransport[] = [];
    const client = new GameClient({
      initialState: { cards: [] as string[], ready: false },
      timeSync: false,
      createTransport: () => {
        const t = new FakeTransport();
        transports.push(t);
        return t;
      },
    });

    expect(client.getState().cards).toEqual([]);
    expect(client.getState().ready).toBe(false);
    client.destroy();
  });

  test("sendAction applies optimistic update, rolls back on timeout or send error", async () => {
    const { client, transports } = createClient({
      reducer,
      optimisticTimeoutMs: 25,
      timeSync: false,
    });

    // Offline send returns false and leaves state untouched.
    expect(client.sendAction({ type: "INC" })).toBe(false);
    expect(client.getState().count).toBe(0);

    transports[0].open();
    transports[0].receive(welcome(10));

    // Optimistic update rolls back after timeout when host stays silent.
    expect(client.sendAction({ type: "ILLEGAL" })).toBe(true);
    expect(client.getState().count).toBe(11);
    await wait(50);
    expect(client.getState().count).toBe(10);

    // Send failure immediately rolls back and returns false.
    transports[0].throwOnSend = true;
    expect(client.sendAction({ type: "INC" })).toBe(false);
    expect(client.getState().count).toBe(10);

    client.destroy();
  });

  test("sendAction throws if reducer returns undefined", () => {
    const badReducer = (() => undefined) as unknown as (
      s: CounterState,
      a: CounterAction,
    ) => CounterState;
    const { client, transports } = createClient({
      reducer: badReducer,
      timeSync: false,
    });
    transports[0].open();
    transports[0].receive(welcome(1));

    expect(() => client.sendAction({ type: "INC" })).toThrow(
      'Reducer returned undefined for action "INC"',
    );
    client.destroy();
  });

  test("sendActionWithResult handles ok, refusal, offline, timeout, and destroy", async () => {
    const errors: string[] = [];
    const { client, transports } = createClient({
      reducer,
      optimisticTimeoutMs: 0,
      actionResultTimeoutMs: 30,
      timeSync: false,
      onError: (err) => errors.push(err.code),
    });

    // Offline -> NOT_CONNECTED
    const offline = await client.sendActionWithResult({ type: "INC" });
    expect(offline).toMatchObject({
      ok: false,
      code: ClientActionErrorCodes.NOT_CONNECTED,
    });

    transports[0].open();
    transports[0].receive(welcome(1));

    // Accepted
    const okPromise = client.sendActionWithResult({ type: "INC" });
    const okId = transports[0].sent.at(-1)?.id!;
    transports[0].receive({
      type: "ACTION_RESULT",
      payload: { id: okId, ok: true },
    });
    expect(await okPromise).toEqual({ ok: true });
    expect(client.getState().count).toBe(2);

    // Refused -> rolls back and invokes onError
    const refusedPromise = client.sendActionWithResult({ type: "ILLEGAL" });
    const refusedId = transports[0].sent.at(-1)?.id!;
    transports[0].receive({
      type: "ACTION_RESULT",
      payload: {
        id: refusedId,
        ok: false,
        code: "FORBIDDEN_ACTION",
        message: "Not allowed",
      },
    });
    expect(await refusedPromise).toEqual({
      ok: false,
      code: "FORBIDDEN_ACTION",
      message: "Not allowed",
    });
    expect(client.getState().count).toBe(1);
    expect(errors).toEqual(["FORBIDDEN_ACTION"]);

    // Timeout -> NO_RESULT
    const timeoutPromise = client.sendActionWithResult({ type: "INC" });
    expect(await timeoutPromise).toMatchObject({
      ok: false,
      code: ClientActionErrorCodes.NO_RESULT,
    });

    // Destroy while pending -> DISCONNECTED
    const destroyedPromise = client.sendActionWithResult({ type: "INC" });
    client.destroy();
    expect(await destroyedPromise).toMatchObject({
      ok: false,
      code: ClientActionErrorCodes.DISCONNECTED,
    });
  });

  test("updateConfig updates callbacks without reconnecting, and reconnects on target/retry changes", () => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const { client, transports, baseConfig } = createClient({
      connectionKey: "ROOM-1",
      timeSync: false,
      onError: (e) => errorsA.push(e.code),
    });

    transports[0].open();
    transports[0].receive(welcome(1));
    expect(client.getSnapshot().playerId).toBe("player-1");

    // Updating callbacks / name / reducer keeps the existing transport.
    client.updateConfig({
      ...baseConfig,
      connectionKey: "ROOM-1",
      timeSync: false,
      name: "Renamed",
      onError: (e) => errorsB.push(e.code),
    });
    expect(transports).toHaveLength(1);

    transports[0].receive({
      type: "ERROR",
      payload: { code: "RATE_LIMITED", message: "slow" },
    });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual(["RATE_LIMITED"]);

    // Toggling timeSync live on an open transport attaches TimeSyncTracker.
    expect(transports[0].sentTypes()).not.toContain("PING");
    client.updateConfig({
      ...baseConfig,
      connectionKey: "ROOM-1",
      timeSync: true,
      onError: (e) => errorsB.push(e.code),
    });
    expect(transports).toHaveLength(1);
    expect(transports[0].sentTypes()).toContain("PING");

    // Turning timeSync back off detaches without reconnecting.
    client.updateConfig({
      ...baseConfig,
      connectionKey: "ROOM-1",
      timeSync: false,
    });
    expect(transports).toHaveLength(1);

    // Changing retry options replaces transport without clearing playerId.
    client.updateConfig({
      ...baseConfig,
      connectionKey: "ROOM-1",
      timeSync: false,
      maxRetries: 9,
    });
    expect(transports).toHaveLength(2);
    expect(transports[0].closeCalled).toBe(true);
    expect(client.getSnapshot().playerId).toBe("player-1");

    // Changing connectionKey clears playerId and replaces transport.
    client.updateConfig({
      ...baseConfig,
      connectionKey: "ROOM-2",
      timeSync: false,
      maxRetries: 9,
    });
    expect(transports).toHaveLength(3);
    expect(transports[1].closeCalled).toBe(true);
    expect(client.getSnapshot().playerId).toBeNull();

    client.destroy();
  });

  test("tracks server time, rtt updates, reportAssetsLoaded, and transport errors", async () => {
    const { client, transports } = createClient();
    const rttHistory: number[] = [];
    client.subscribe(() => {
      rttHistory.push(client.getSnapshot().rtt);
    });

    client.reportAssetsLoaded();
    transports[0].open();

    // Not joined yet, so ASSETS_LOADED waits for WELCOME.
    expect(transports[0].sentTypes()).not.toContain("ASSETS_LOADED");

    const ping = transports[0].sent.find((m) => m.type === "PING");
    expect(ping).toBeDefined();
    const { id, timestamp } = ping?.payload as {
      id: string;
      timestamp: number;
    };

    // Seed from WELCOME, then refine via PONG.
    transports[0].receive(welcome(2, Date.now() + 30_000));
    expect(transports[0].sentTypes()).toContain("ASSETS_LOADED");
    const seededSkew = client.getServerTime() - Date.now();
    expect(seededSkew).toBeGreaterThan(29_000);

    await wait(15);
    transports[0].receive({
      type: "PONG",
      payload: {
        id,
        origTimestamp: timestamp,
        serverTime: Date.now() + 5_000,
      },
    });
    expect(client.getSnapshot().rtt).toBeGreaterThan(0);
    expect(rttHistory.at(-1)).toBe(client.getSnapshot().rtt);
    const refinedSkew = client.getServerTime() - Date.now();
    expect(refinedSkew).toBeGreaterThan(4_900);
    expect(refinedSkew).toBeLessThan(5_100);

    // Invalid JSON does not crash or change state.
    const origError = console.error;
    console.error = () => {};
    try {
      transports[0].receiveRaw("{not-valid-json");
    } finally {
      console.error = origError;
    }
    expect(client.getState().count).toBe(2);

    // Transport error updates status to "error".
    transports[0].fail();
    expect(client.getSnapshot().status).toBe("error");

    client.destroy();
  });

  test("disconnect() prevents reconnect, reconnect() opens fresh socket, and destroy() cleans up", async () => {
    const { client, transports } = createClient({ timeSync: false });
    transports[0].open();

    client.disconnect();
    expect(client.getSnapshot().status).toBe("disconnected");
    expect(transports[0].closeCalled).toBe(true);
    await wait(30);
    expect(transports).toHaveLength(1);

    client.reconnect();
    expect(transports).toHaveLength(2);
    expect(client.getSnapshot().status).toBe("connecting");
    transports[1].open();
    expect(client.getSnapshot().status).toBe("connected");

    // After destroy, status is disconnected and no further reconnects happen.
    let notifiedAfterDestroy = false;
    client.subscribe(() => {
      notifiedAfterDestroy = true;
    });
    client.destroy();
    expect(client.getSnapshot().status).toBe("disconnected");
    expect(transports[1].closeCalled).toBe(true);
    await wait(30);
    expect(transports).toHaveLength(2);
    expect(notifiedAfterDestroy).toBe(false);
  });

  test("handles ROOM_FULL, JOIN_FAILED, and handshake timeout headlessly", async () => {
    // ROOM_FULL is terminal
    const full = createClient({ timeSync: false });
    full.transports[0].open();
    full.transports[0].receive({
      type: "ERROR",
      payload: { code: "ROOM_FULL", message: "Full" },
    });
    await wait(30);
    expect(full.transports).toHaveLength(1);
    expect(full.client.getSnapshot().disconnectReason).toBe("ROOM_FULL");
    full.client.destroy();

    // JOIN_FAILED retries
    const joinFail = createClient({ timeSync: false });
    joinFail.transports[0].open();
    joinFail.transports[0].receive({
      type: "ERROR",
      payload: { code: "JOIN_FAILED", message: "Try again" },
    });
    await wait(35);
    expect(joinFail.transports).toHaveLength(2);
    joinFail.client.destroy();

    // Handshake timeout drops and retries
    const slow = createClient({ handshakeTimeoutMs: 20, timeSync: false });
    await wait(50);
    expect(slow.transports[0].closeCalled).toBe(true);
    expect(slow.transports.length).toBeGreaterThanOrEqual(2);
    slow.client.destroy();
  });

  test("treats JOIN_REJECTED and KICKED as final host errors without reconnecting", async () => {
    // JOIN_REJECTED: reports custom message, closes for good, never retries
    const rejectedErrors: { code: string; message: string }[] = [];
    const rejected = createClient({
      timeSync: false,
      onError: (e) => rejectedErrors.push(e),
    });
    rejected.transports[0].open();
    const joinRejectedCode: ErrorCode = ErrorCodes.JOIN_REJECTED;
    rejected.transports[0].receive({
      type: "ERROR",
      payload: { code: joinRejectedCode, message: "Game already started" },
    });
    await wait(30);
    expect(rejectedErrors).toEqual([
      { code: ErrorCodes.JOIN_REJECTED, message: "Game already started" },
    ]);
    expect(rejected.transports[0].closeCalled).toBe(true);
    expect(rejected.transports).toHaveLength(1);
    expect(rejected.client.getSnapshot()).toMatchObject({
      status: "disconnected",
      playerId: null,
      disconnectReason: ErrorCodes.JOIN_REJECTED,
    });
    rejected.client.destroy();

    // KICKED: closes for good, clears playerId, and ignores the host's 1000 close
    const kickedErrors: { code: string; message: string }[] = [];
    const kicked = createClient({
      timeSync: false,
      onError: (e) => kickedErrors.push(e),
    });
    kicked.transports[0].open();
    kicked.transports[0].receive(welcome(2));
    expect(kicked.client.getSnapshot().playerId).toBe("player-1");

    kicked.transports[0].receive({
      type: "ERROR",
      payload: { code: ErrorCodes.KICKED, message: "Removed by host" },
    });
    // Even if the host immediately closes the socket with code 1000, the client
    // must NOT treat it as a recoverable drop and rejoin.
    kicked.transports[0].drop(1000, "Removed by host");
    await wait(30);
    expect(kickedErrors).toEqual([
      { code: ErrorCodes.KICKED, message: "Removed by host" },
    ]);
    expect(kicked.transports[0].closeCalled).toBe(true);
    expect(kicked.transports).toHaveLength(1);
    expect(kicked.client.getSnapshot()).toMatchObject({
      status: "disconnected",
      playerId: null,
      disconnectReason: ErrorCodes.KICKED,
    });
    kicked.client.destroy();
  });
});
