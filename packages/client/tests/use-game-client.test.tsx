import { registerDom, unregisterDom } from "./helpers/dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { act, cleanup, configure, renderHook } from "@testing-library/react";
import type { HostMessage, IGameState } from "@couch-kit/core";
import { useGameClient, type ClientConfig } from "../src/client";
import { TransportReadyState, type ClientTransport } from "../src/transport";

interface CounterState extends IGameState {
  count: number;
}
type CounterAction = { type: "INC" } | { type: "ILLEGAL" };

const initialState: CounterState = { status: "lobby", players: {}, count: 0 };

/** Optimistically counts ILLEGAL too — the host is what refuses it. */
const reducer = (state: CounterState, action: CounterAction): CounterState =>
  action.type === "INC" || action.type === "ILLEGAL"
    ? { ...state, count: state.count + 1 }
    : state;

/**
 * A transport that behaves like a browser WebSocket where it matters here:
 * `close()` only *starts* the close, and the `close` event arrives later.
 */
class FakeTransport implements ClientTransport {
  readyState: number = TransportReadyState.CONNECTING;
  readonly sent: { type: string; payload: unknown }[] = [];
  closeCalled = false;
  onopen?: () => void;
  onmessage?: (data: string) => void;
  onclose?: (code: number, reason?: string) => void;
  onerror?: (error?: unknown) => void;

  send(data: string): void {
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

  /** The connection ends without the client asking for it. */
  drop(code: number, reason?: string): void {
    this.readyState = TransportReadyState.CLOSED;
    this.onclose?.(code, reason);
  }

  sentTypes(): string[] {
    return this.sent.map((message) => message.type);
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function setup(
  overrides: Partial<ClientConfig<CounterState, CounterAction>> = {},
) {
  const transports: FakeTransport[] = [];
  const hook = renderHook(
    (props: Partial<ClientConfig<CounterState, CounterAction>>) =>
      useGameClient<CounterState, CounterAction>({
        initialState,
        baseDelay: 10,
        maxDelay: 10,
        createTransport: () => {
          const transport = new FakeTransport();
          transports.push(transport);
          return transport;
        },
        ...overrides,
        ...props,
      }),
    { initialProps: {} },
  );
  const live = () => transports.filter((t) => !t.closeCalled);
  return { ...hook, transports, live };
}

const welcome = (count: number): HostMessage => ({
  type: "WELCOME",
  payload: {
    playerId: "player-1",
    state: { ...initialState, count },
    serverTime: Date.now(),
  },
});

const stateUpdate = (count: number): HostMessage => ({
  type: "STATE_UPDATE",
  payload: { newState: { ...initialState, count }, timestamp: Date.now() },
});

afterEach(() => {
  cleanup();
  configure({ reactStrictMode: false });
});

beforeAll(registerDom);

afterAll(() => {
  unregisterDom();
});

describe("useGameClient connection lifecycle", () => {
  test("joins on open and hydrates from WELCOME", async () => {
    const { result, transports } = setup({ name: "Alice" });
    expect(result.current.status).toBe("connecting");

    await act(async () => {
      transports[0].open();
      transports[0].receive(welcome(3));
    });

    expect(result.current.status).toBe("connected");
    expect(result.current.playerId).toBe("player-1");
    expect(result.current.state.count).toBe(3);
    const join = transports[0].sent.find((m) => m.type === "JOIN");
    expect((join?.payload as { name: string }).name).toBe("Alice");
  });

  test("starts time sync once the socket opens", async () => {
    const { result, transports } = setup();
    expect(transports[0].sentTypes()).not.toContain("PING");

    await act(async () => {
      transports[0].open();
    });

    const ping = transports[0].sent.find((m) => m.type === "PING");
    expect(ping).toBeDefined();

    const { id, timestamp } = ping?.payload as {
      id: string;
      timestamp: number;
    };
    await act(async () => {
      await wait(15);
      transports[0].receive({
        type: "PONG",
        payload: { id, origTimestamp: timestamp, serverTime: Date.now() },
      });
    });
    expect(result.current.rtt).toBeGreaterThan(0);
  });

  test("StrictMode's double mount leaves exactly one connection", async () => {
    configure({ reactStrictMode: true });
    const { result, transports, live } = setup();

    // Let the discarded first mount's socket deliver its late close event.
    await act(async () => {
      await wait(40);
    });
    expect(live()).toHaveLength(1);

    await act(async () => {
      live()[0].open();
      await wait(40);
    });

    expect(transports).toHaveLength(2);
    expect(live()).toHaveLength(1);
    expect(result.current.status).toBe("connected");
    expect(
      live()[0]
        .sentTypes()
        .filter((t) => t === "JOIN"),
    ).toHaveLength(1);
  });

  test("changing retry options replaces the connection instead of adding one", async () => {
    const { result, rerender, transports, live } = setup();
    await act(async () => {
      transports[0].open();
    });

    await act(async () => {
      rerender({ maxRetries: 9 });
      await wait(40);
    });
    await act(async () => {
      live()[0].open();
      await wait(40);
    });

    expect(transports).toHaveLength(2);
    expect(live()).toHaveLength(1);
    expect(result.current.status).toBe("connected");
  });

  test("reconnect() is not undone by the old socket's late close", async () => {
    const { result, transports, live } = setup();
    await act(async () => {
      transports[0].open();
    });

    await act(async () => {
      result.current.reconnect();
    });
    await act(async () => {
      live()[0].open();
      await wait(40);
    });

    expect(transports).toHaveLength(2);
    expect(live()).toHaveLength(1);
    expect(result.current.status).toBe("connected");
  });

  test("retries a dropped connection with backoff", async () => {
    const onDisconnect: number[] = [];
    const { result, transports } = setup({
      onDisconnect: () => onDisconnect.push(1),
    });
    await act(async () => {
      transports[0].open();
    });

    await act(async () => {
      transports[0].drop(1006);
    });
    expect(result.current.status).toBe("disconnected");
    expect(onDisconnect).toHaveLength(1);

    await act(async () => {
      await wait(40);
    });
    expect(transports).toHaveLength(2);
    expect(result.current.status).toBe("connecting");
  });

  test("a terminal close is not retried and explains itself until the next connect", async () => {
    const { result, transports } = setup();
    await act(async () => {
      transports[0].open();
      transports[0].drop(1008, "ROOM_NOT_FOUND");
      await wait(40);
    });

    expect(transports).toHaveLength(1);
    expect(result.current.status).toBe("disconnected");
    expect(result.current.disconnectReason).toBe("ROOM_NOT_FOUND");

    await act(async () => {
      result.current.reconnect();
    });
    await act(async () => {
      transports[1].open();
    });
    expect(result.current.disconnectReason).toBeNull();
  });

  test("a new connectionKey connects again after a terminal close", async () => {
    const { result, transports, rerender } = setup({ connectionKey: "WRONG" });
    await act(async () => {
      transports[0].open();
      transports[0].drop(1008, "ROOM_NOT_FOUND");
      await wait(40);
    });
    expect(transports).toHaveLength(1);
    expect(result.current.disconnectReason).toBe("ROOM_NOT_FOUND");

    await act(async () => {
      rerender({ connectionKey: "RIGHT" });
    });

    expect(transports).toHaveLength(2);
    expect(result.current.status).toBe("connecting");
    expect(result.current.disconnectReason).toBeNull();
  });

  test("an unchanged connectionKey does not reconnect on re-render", async () => {
    const { transports, rerender } = setup({ connectionKey: "ROOM" });
    await act(async () => {
      transports[0].open();
      rerender({ connectionKey: "ROOM", name: "Renamed" });
    });
    expect(transports).toHaveLength(1);
  });

  test("after the fast attempts it keeps retrying at the steady pace", async () => {
    // maxDelay 20ms: the steady pace is 10–20ms between attempts.
    const { transports } = setup({ maxRetries: 1, maxDelay: 20 });
    await act(async () => {
      transports[0].open();
      transports[0].drop(1006);
      await wait(40);
    });
    // The one fast attempt, then steady ones for as long as they fail.
    for (let i = 1; i <= 3; i++) {
      expect(transports.length).toBeGreaterThan(i);
      await act(async () => {
        transports[i].drop(1006);
        await wait(40);
      });
    }
    expect(transports.length).toBeGreaterThanOrEqual(5);
  });

  test("a hidden page stops retrying after the fast attempts", async () => {
    const { result, transports } = setup({ maxRetries: 1, maxDelay: 20 });
    const visibility = Object.getOwnPropertyDescriptor(
      Document.prototype,
      "visibilityState",
    );
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    try {
      await act(async () => {
        transports[0].open();
        transports[0].drop(1006);
        await wait(40);
      });
      await act(async () => {
        transports[1].drop(1006);
        await wait(60);
      });
      expect(transports).toHaveLength(2);
      expect(result.current.status).toBe("disconnected");
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
      if (visibility)
        Object.defineProperty(
          Document.prototype,
          "visibilityState",
          visibility,
        );
    }
  });

  test("reconnect delays are spread by the random source", async () => {
    // random() = 0 puts every delay at the bottom of its range: at once.
    const immediate = setup({
      baseDelay: 10_000,
      maxDelay: 10_000,
      random: () => 0,
    });
    await act(async () => {
      immediate.transports[0].open();
      immediate.transports[0].drop(1006);
      await wait(20);
    });
    expect(immediate.transports).toHaveLength(2);
  });

  test("coming back online reconnects after the retries ran out", async () => {
    const { result, transports } = setup({
      maxRetries: 1,
      keepRetrying: false,
    });
    await act(async () => {
      transports[0].open();
      transports[0].drop(1006);
      await wait(40);
    });
    await act(async () => {
      transports[1].drop(1006);
      await wait(40);
    });
    expect(transports).toHaveLength(2);
    expect(result.current.status).toBe("disconnected");

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(transports).toHaveLength(3);
    expect(result.current.status).toBe("connecting");
  });

  test("becoming visible skips the pending backoff and connects now", async () => {
    const { transports } = setup({ baseDelay: 10_000, maxDelay: 10_000 });
    await act(async () => {
      transports[0].open();
      transports[0].drop(1006);
    });
    expect(transports).toHaveLength(1);

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(transports).toHaveLength(2);
  });

  test("resuming does not undo a terminal close or disconnect()", async () => {
    const terminal = setup();
    await act(async () => {
      terminal.transports[0].open();
      terminal.transports[0].drop(1008, "ROOM_NOT_FOUND");
      window.dispatchEvent(new Event("online"));
    });
    expect(terminal.transports).toHaveLength(1);
    cleanup();

    const manual = setup();
    await act(async () => {
      manual.transports[0].open();
      manual.result.current.disconnect();
      await wait(40);
      window.dispatchEvent(new Event("online"));
    });
    expect(manual.transports).toHaveLength(1);
  });

  test("reconnectOnResume: false leaves resuming to the app", async () => {
    const { transports } = setup({ maxRetries: 0, reconnectOnResume: false });
    await act(async () => {
      transports[0].open();
      transports[0].drop(1006);
      window.dispatchEvent(new Event("online"));
    });
    expect(transports).toHaveLength(1);
  });

  test("a transport's sessionScope keeps a separate secret per scope", async () => {
    localStorage.clear();
    let scope = "relay:wss://r#AAAA";
    const transports: FakeTransport[] = [];
    const { rerender } = renderHook(
      (props: { key: string }) =>
        useGameClient<CounterState, CounterAction>({
          initialState,
          connectionKey: props.key,
          createTransport: () => {
            const transport = Object.assign(new FakeTransport(), {
              sessionScope: scope,
            });
            transports.push(transport);
            return transport;
          },
        }),
      { initialProps: { key: "AAAA" } },
    );
    await act(async () => {
      transports[0].open();
    });
    scope = "relay:wss://r#BBBB";
    await act(async () => {
      rerender({ key: "BBBB" });
    });
    await act(async () => {
      transports[1].open();
    });

    const secretOf = (t: FakeTransport) =>
      (t.sent.find((m) => m.type === "JOIN")?.payload as { secret: string })
        .secret;
    expect(secretOf(transports[0])).not.toBe(secretOf(transports[1]));
    expect(localStorage.getItem("ck_secret:relay:wss://r#AAAA")).toBe(
      secretOf(transports[0]),
    );
    expect(localStorage.getItem("ck_secret")).toBeNull();
  });

  test("disconnect() closes the socket and stays disconnected", async () => {
    const { result, transports } = setup();
    await act(async () => {
      transports[0].open();
    });

    await act(async () => {
      result.current.disconnect();
      await wait(40);
    });

    expect(transports).toHaveLength(1);
    expect(transports[0].closeCalled).toBe(true);
    expect(result.current.status).toBe("disconnected");
  });

  test("unmounting closes the socket without reconnecting", async () => {
    const { unmount, transports } = setup();
    await act(async () => {
      transports[0].open();
    });

    unmount();
    await wait(40);

    expect(transports).toHaveLength(1);
    expect(transports[0].closeCalled).toBe(true);
  });
});

describe("useGameClient optimistic updates", () => {
  async function connected(
    overrides: Partial<ClientConfig<CounterState, CounterAction>> = {},
  ) {
    const harness = setup({ reducer, optimisticTimeoutMs: 30, ...overrides });
    await act(async () => {
      harness.transports[0].open();
      harness.transports[0].receive(welcome(1));
    });
    return harness;
  }

  test("applies an action locally and sends it to the host", async () => {
    const { result, transports } = await connected();

    await act(async () => {
      result.current.sendAction({ type: "INC" });
    });

    expect(result.current.state.count).toBe(2);
    expect(transports[0].sent.at(-1)).toEqual({
      type: "ACTION",
      payload: { type: "INC" },
    });
  });

  test("sendAction reports false and applies nothing while not connected", async () => {
    const { result, transports } = setup({ reducer });
    let sent = true;
    await act(async () => {
      sent = result.current.sendAction({ type: "INC" });
    });
    expect(sent).toBe(false);
    expect(result.current.state.count).toBe(0);
    expect(transports[0].sent).toHaveLength(0);
  });

  test("sendAction reports true once sent", async () => {
    const { result } = await connected();
    let sent = false;
    await act(async () => {
      sent = result.current.sendAction({ type: "INC" });
    });
    expect(sent).toBe(true);
  });

  test("falls back to the host's state when the host never confirms", async () => {
    const { result } = await connected();

    await act(async () => {
      result.current.sendAction({ type: "ILLEGAL" });
    });
    expect(result.current.state.count).toBe(2);

    // The host ignored the action, so it broadcasts nothing.
    await act(async () => {
      await wait(60);
    });
    expect(result.current.state.count).toBe(1);
  });

  test("a host update confirms the action and cancels the fallback", async () => {
    const { result, transports } = await connected();

    await act(async () => {
      result.current.sendAction({ type: "INC" });
      transports[0].receive(stateUpdate(2));
      await wait(60);
    });

    expect(result.current.state.count).toBe(2);
  });

  test("a host ERROR drops the optimistic update at once and reports it", async () => {
    const errors: string[] = [];
    const { result, transports } = await connected({
      optimisticTimeoutMs: 10_000,
      onError: (error) => errors.push(error.code),
    });

    await act(async () => {
      result.current.sendAction({ type: "INC" });
    });
    expect(result.current.state.count).toBe(2);

    await act(async () => {
      transports[0].receive({
        type: "ERROR",
        payload: { code: "RATE_LIMITED", message: "Too many actions" },
      });
    });

    expect(result.current.state.count).toBe(1);
    expect(errors).toEqual(["RATE_LIMITED"]);
  });

  test("optimisticTimeoutMs: 0 keeps the optimistic state until the host speaks", async () => {
    const { result } = await connected({ optimisticTimeoutMs: 0 });

    await act(async () => {
      result.current.sendAction({ type: "ILLEGAL" });
      await wait(60);
    });

    expect(result.current.state.count).toBe(2);
  });

  test("without a reducer the client renders only what the host sends", async () => {
    const { result, transports } = setup({ optimisticTimeoutMs: 30 });
    await act(async () => {
      transports[0].open();
      transports[0].receive(welcome(5));
    });

    await act(async () => {
      result.current.sendAction({ type: "INC" });
      await wait(60);
    });

    expect(result.current.state.count).toBe(5);
    expect(transports[0].sentTypes()).toContain("ACTION");
  });
});

describe("useGameClient sendActionWithResult", () => {
  async function connected(
    overrides: Partial<ClientConfig<CounterState, CounterAction>> = {},
  ) {
    const harness = setup({ reducer, optimisticTimeoutMs: 0, ...overrides });
    await act(async () => {
      harness.transports[0].open();
      harness.transports[0].receive(welcome(1));
    });
    return harness;
  }

  test("sends the action with an id and resolves on the host's ok", async () => {
    const { result, transports } = await connected();
    let promise!: Promise<unknown>;
    await act(async () => {
      promise = result.current.sendActionWithResult({ type: "INC" });
    });
    const sent = transports[0].sent.at(-1) as unknown as { id: string };
    expect(sent).toMatchObject({ type: "ACTION", payload: { type: "INC" } });
    expect(typeof sent.id).toBe("string");

    await act(async () => {
      transports[0].receive({
        type: "ACTION_RESULT",
        payload: { id: sent.id, ok: true },
      });
    });
    expect(await promise).toEqual({ ok: true });
    expect(result.current.state.count).toBe(2);
  });

  test("a refusal resolves with the reason, rolls back, and reaches onError", async () => {
    const errors: unknown[] = [];
    const { result, transports } = await connected({
      onError: (error) => errors.push(error),
    });
    let promise!: Promise<unknown>;
    await act(async () => {
      promise = result.current.sendActionWithResult({ type: "ILLEGAL" });
    });
    expect(result.current.state.count).toBe(2);
    const { id } = transports[0].sent.at(-1) as unknown as { id: string };

    await act(async () => {
      transports[0].receive({
        type: "ACTION_RESULT",
        payload: {
          id,
          ok: false,
          code: "FORBIDDEN_ACTION",
          message: "Not your turn",
        },
      });
    });

    expect(await promise).toEqual({
      ok: false,
      code: "FORBIDDEN_ACTION",
      message: "Not your turn",
    });
    expect(result.current.state.count).toBe(1);
    expect(errors).toEqual([
      { code: "FORBIDDEN_ACTION", message: "Not your turn" },
    ]);
  });

  test("settles NOT_CONNECTED without sending when offline", async () => {
    const { result, transports } = setup({ reducer });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.sendActionWithResult({ type: "INC" });
    });
    expect(outcome).toMatchObject({ ok: false, code: "NOT_CONNECTED" });
    expect(transports[0].sent).toHaveLength(0);
  });

  test("settles DISCONNECTED when the connection drops first", async () => {
    const { result, transports } = await connected();
    let promise!: Promise<unknown>;
    await act(async () => {
      promise = result.current.sendActionWithResult({ type: "INC" });
      transports[0].drop(1006);
    });
    expect(await promise).toMatchObject({ ok: false, code: "DISCONNECTED" });
  });

  test("settles NO_RESULT when an older host never answers", async () => {
    const { result } = await connected({ actionResultTimeoutMs: 20 });
    let promise!: Promise<unknown>;
    await act(async () => {
      promise = result.current.sendActionWithResult({ type: "INC" });
      await wait(40);
    });
    expect(await promise).toMatchObject({ ok: false, code: "NO_RESULT" });
  });

  test("plain sendAction carries no id", async () => {
    const { result, transports } = await connected();
    await act(async () => {
      result.current.sendAction({ type: "INC" });
    });
    expect(transports[0].sent.at(-1)).toEqual({
      type: "ACTION",
      payload: { type: "INC" },
    });
  });
});

describe("useGameClient connection health", () => {
  async function joined(
    overrides: Partial<ClientConfig<CounterState, CounterAction>> = {},
  ) {
    const harness = setup(overrides);
    await act(async () => {
      harness.transports[0].open();
      harness.transports[0].receive(welcome(1));
    });
    return harness;
  }

  test("a connection the host never welcomes is dropped and retried", async () => {
    const { transports } = setup({ handshakeTimeoutMs: 20 });
    await act(async () => {
      transports[0].open();
      await wait(45);
    });
    expect(transports[0].closeCalled).toBe(true);
    expect(transports.length).toBeGreaterThanOrEqual(2);
  });

  test("a socket stuck connecting is dropped by the handshake timeout too", async () => {
    const { transports } = setup({ handshakeTimeoutMs: 20 });
    await act(async () => {
      await wait(60);
    });
    expect(transports[0].closeCalled).toBe(true);
    expect(transports.length).toBeGreaterThanOrEqual(2);
  });

  test("WELCOME ends the handshake timeout", async () => {
    const { transports } = await joined({ handshakeTimeoutMs: 20 });
    await act(async () => {
      await wait(60);
    });
    expect(transports).toHaveLength(1);
    expect(transports[0].closeCalled).toBe(false);
  });

  test("on resume, an open connection that stays silent is dropped", async () => {
    const { result, transports } = await joined({ livenessTimeoutMs: 20 });
    const pingsBefore = transports[0]
      .sentTypes()
      .filter((t) => t === "PING").length;

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(transports[0].sentTypes().filter((t) => t === "PING").length).toBe(
      pingsBefore + 1,
    );

    await act(async () => {
      await wait(60);
    });
    expect(transports[0].closeCalled).toBe(true);
    expect(transports).toHaveLength(2);
    // A transient drop keeps the identity while reconnecting.
    expect(result.current.playerId).toBe("player-1");
  });

  test("on resume, an open connection that answers is kept", async () => {
    const { transports } = await joined({
      livenessTimeoutMs: 20,
      timeSync: false,
    });

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    const ping = transports[0].sent.findLast((m) => m.type === "PING");
    expect(ping).toBeDefined();
    const { id, timestamp } = ping?.payload as {
      id: string;
      timestamp: number;
    };
    await act(async () => {
      transports[0].receive({
        type: "PONG",
        payload: { id, origTimestamp: timestamp, serverTime: Date.now() },
      });
      await wait(60);
    });
    expect(transports).toHaveLength(1);
    expect(transports[0].closeCalled).toBe(false);
  });

  test("livenessTimeoutMs: 0 never probes", async () => {
    const { transports } = await joined({
      livenessTimeoutMs: 0,
      timeSync: false,
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(40);
    });
    expect(transports[0].sentTypes()).not.toContain("PING");
    expect(transports).toHaveLength(1);
  });

  test("JOIN_FAILED is retried on a fresh connection", async () => {
    const errors: string[] = [];
    const { transports } = setup({ onError: (e) => errors.push(e.code) });
    await act(async () => {
      transports[0].open();
      transports[0].receive({
        type: "ERROR",
        payload: { code: "JOIN_FAILED", message: "Failed" },
      });
      await wait(40);
    });
    expect(errors).toEqual(["JOIN_FAILED"]);
    expect(transports[0].closeCalled).toBe(true);
    expect(transports).toHaveLength(2);

    await act(async () => {
      transports[1].open();
    });
    expect(transports[1].sentTypes()).toContain("JOIN");
  });

  test("a host that keeps failing the JOIN exhausts the retry budget", async () => {
    const { result, transports } = setup({
      maxRetries: 2,
      keepRetrying: false,
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        transports[i].open();
        transports[i].receive({
          type: "ERROR",
          payload: { code: "JOIN_FAILED", message: "Failed" },
        });
        await wait(40);
      });
    }
    expect(transports).toHaveLength(3);
    expect(result.current.status).toBe("disconnected");
  });

  test("ROOM_FULL from the host is final and tells the UI why", async () => {
    const errors: string[] = [];
    const { result, transports } = setup({
      onError: (e) => errors.push(e.code),
    });
    await act(async () => {
      transports[0].open();
      transports[0].receive({
        type: "ERROR",
        payload: { code: "ROOM_FULL", message: "This game is full" },
      });
      await wait(60);
    });
    expect(errors).toEqual(["ROOM_FULL"]);
    expect(transports[0].closeCalled).toBe(true);
    // Not retried: knocking again would get the same answer.
    expect(transports).toHaveLength(1);
    expect(result.current.status).toBe("disconnected");
    expect(result.current.disconnectReason).toBe("ROOM_FULL");
  });

  test("JOIN_REJECTED and KICKED from the host are final and stop retries", async () => {
    const errors: { code: string; message: string }[] = [];
    const { result, transports } = setup({
      onError: (e) => errors.push(e),
    });
    await act(async () => {
      transports[0].open();
      transports[0].receive({
        type: "ERROR",
        payload: { code: "JOIN_REJECTED", message: "Round already started" },
      });
      await wait(60);
    });
    expect(errors).toEqual([
      { code: "JOIN_REJECTED", message: "Round already started" },
    ]);
    expect(transports[0].closeCalled).toBe(true);
    expect(transports).toHaveLength(1);
    expect(result.current.status).toBe("disconnected");
    expect(result.current.disconnectReason).toBe("JOIN_REJECTED");

    // Reconnect succeeds, then player gets kicked
    errors.length = 0;
    await act(async () => {
      result.current.reconnect();
      transports[1].open();
      transports[1].receive(welcome(1));
    });
    expect(result.current.playerId).toBe("player-1");

    await act(async () => {
      transports[1].receive({
        type: "ERROR",
        payload: { code: "KICKED", message: "Kicked by host" },
      });
      transports[1].drop(1000, "Kicked by host");
      await wait(60);
    });
    expect(errors).toEqual([{ code: "KICKED", message: "Kicked by host" }]);
    expect(transports[1].closeCalled).toBe(true);
    expect(transports).toHaveLength(2);
    expect(result.current.status).toBe("disconnected");
    expect(result.current.playerId).toBeNull();
    expect(result.current.disconnectReason).toBe("KICKED");
  });

  test("a terminal close clears the player id", async () => {
    const { result, transports } = await joined();
    await act(async () => {
      transports[0].drop(1008, "ROOM_NOT_FOUND");
    });
    expect(result.current.playerId).toBeNull();
  });

  test("a new connectionKey clears the old room's player id", async () => {
    const { result, transports, rerender } = await joined({
      connectionKey: "ROOM1",
    });
    expect(result.current.playerId).toBe("player-1");
    await act(async () => {
      rerender({ connectionKey: "ROOM2" });
    });
    expect(result.current.playerId).toBeNull();
    expect(transports).toHaveLength(2);
  });

  test("WELCOME seeds the server clock, even with timeSync off", async () => {
    const { result, transports } = setup({ timeSync: false });
    await act(async () => {
      transports[0].open();
      transports[0].receive({
        type: "WELCOME",
        payload: {
          playerId: "player-1",
          state: initialState,
          serverTime: Date.now() + 60_000,
        },
      });
    });
    const skew = result.current.getServerTime() - Date.now();
    expect(skew).toBeGreaterThan(59_000);
    expect(skew).toBeLessThan(61_000);
  });

  test("a PONG sets the server clock and outranks the WELCOME seed", async () => {
    const { result, transports } = setup();
    await act(async () => {
      transports[0].open();
    });
    const ping = transports[0].sent.find((m) => m.type === "PING");
    const { id, timestamp } = ping?.payload as {
      id: string;
      timestamp: number;
    };
    await act(async () => {
      transports[0].receive({
        type: "PONG",
        payload: {
          id,
          origTimestamp: timestamp,
          serverTime: Date.now() + 5_000,
        },
      });
      // A late WELCOME timestamp is only a seed: it must not override.
      transports[0].receive({
        type: "WELCOME",
        payload: {
          playerId: "player-1",
          state: initialState,
          serverTime: Date.now() - 99_000,
        },
      });
    });
    const skew = result.current.getServerTime() - Date.now();
    expect(skew).toBeGreaterThan(4_900);
    expect(skew).toBeLessThan(5_100);
  });
});

describe("useGameClient reportAssetsLoaded", () => {
  const assetsLoadedCount = (transport: FakeTransport) =>
    transport.sentTypes().filter((t) => t === "ASSETS_LOADED").length;

  test("waits for the join, then reports on every later join", async () => {
    const { result, transports } = setup();
    await act(async () => {
      result.current.reportAssetsLoaded();
      transports[0].open();
    });
    expect(assetsLoadedCount(transports[0])).toBe(0);

    await act(async () => {
      transports[0].receive(welcome(1));
    });
    expect(assetsLoadedCount(transports[0])).toBe(1);

    await act(async () => {
      transports[0].drop(1006);
      await wait(40);
    });
    await act(async () => {
      transports[1].open();
      transports[1].receive({
        type: "RECONNECTED",
        payload: { playerId: "player-1", state: initialState },
      });
    });
    expect(assetsLoadedCount(transports[1])).toBe(1);
  });

  test("reports at once when already joined", async () => {
    const { result, transports } = setup();
    await act(async () => {
      transports[0].open();
      transports[0].receive(welcome(1));
    });
    await act(async () => {
      result.current.reportAssetsLoaded();
    });
    expect(transports[0].sent.at(-1)).toEqual({
      type: "ASSETS_LOADED",
      payload: true,
    });
  });
});

describe("useGameClient state identity", () => {
  test("an update that repeats the current state does not change it or re-render", async () => {
    let renders = 0;
    const transports: FakeTransport[] = [];
    const { result } = renderHook(() => {
      renders++;
      return useGameClient<CounterState, CounterAction>({
        initialState,
        createTransport: () => {
          const transport = new FakeTransport();
          transports.push(transport);
          return transport;
        },
      });
    });
    await act(async () => {
      transports[0].open();
      transports[0].receive(stateUpdate(3));
    });
    const state = result.current.state;
    const rendersBefore = renders;

    for (let i = 0; i < 5; i++) {
      await act(async () => {
        transports[0].receive(stateUpdate(3));
      });
    }

    expect(result.current.state).toBe(state);
    expect(renders).toBe(rendersBefore);
  });

  test("slices that did not change keep their identity across updates", async () => {
    const { result, transports } = setup();
    const withPlayers = (count: number): HostMessage => ({
      type: "STATE_UPDATE",
      payload: {
        newState: {
          ...initialState,
          count,
          players: {
            a: { id: "a", name: "Ana", connected: true },
          },
        } as CounterState,
        timestamp: Date.now(),
      },
    });
    await act(async () => {
      transports[0].open();
      transports[0].receive(withPlayers(1));
    });
    const players = result.current.state.players;

    await act(async () => {
      transports[0].receive(withPlayers(2));
    });

    expect(result.current.state.count).toBe(2);
    expect(result.current.state.players).toBe(players);
  });
});
