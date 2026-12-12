import { registerDom, unregisterDom } from "./helpers/dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { StrictMode, useEffect } from "react";
import {
  act,
  cleanup,
  configure,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import type { IAction, IGameState } from "@couch-kit/core";
import { RelayErrorCodes, RelayMessageTypes } from "@couch-kit/client";
import { RelayDisplayHost, RelayError } from "../src/relay-display-host";
import {
  RelayDisplayProvider,
  useRelayDisplay,
  useRelayDisplayHost,
  type RelayDisplayHostOptions,
  type RelayDisplayHostResult,
  type RelayDisplayStatus,
} from "../src/react";

interface TestState extends IGameState {
  score: number;
}
type TestAction =
  | (IAction & { type: "BUMP" })
  | (IAction & { type: "BOOM" })
  | (IAction & { type: "NOOP" });

const initialState: TestState = { status: "lobby", players: {}, score: 0 };

const reducer = (state: TestState, action: TestAction): TestState => {
  if (action.type === "BUMP") return { ...state, score: state.score + 1 };
  if (action.type === "BOOM") throw new Error("kaboom");
  return state;
};

const SECRET = "11111111-1111-1111-1111-111111111111";
const RESUME_TOKEN = "ab".repeat(16);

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

  open(): void {
    this.onopen?.();
  }

  fromServer(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  serverClose(code = 1006, reason = ""): void {
    this.onclose?.({ code, reason });
  }

  frames(): Array<Record<string, unknown>> {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
  }
}

const flush = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms));

const liveSockets = () => MockWebSocket.all.filter((ws) => !ws.closed);

async function nextSocket(after: MockWebSocket): Promise<MockWebSocket> {
  for (let i = 0; i < 100 && MockWebSocket.last === after; i++) {
    await flush(10);
  }
  expect(MockWebSocket.last).not.toBe(after);
  return MockWebSocket.last!;
}

async function joinPeer(
  ws: MockWebSocket,
  peerId: string,
  roomId = "ROOM",
  secret = SECRET,
) {
  ws.fromServer({
    type: RelayMessageTypes.PEER_JOINED,
    roomId,
    peerId,
  });
  ws.fromServer({
    type: RelayMessageTypes.DATA,
    roomId,
    from: peerId,
    data: JSON.stringify({
      type: "JOIN",
      payload: { name: peerId, secret },
    }),
  });
  await flush();
}

function baseOptions(
  overrides: Partial<RelayDisplayHostOptions<TestState, TestAction>> = {},
): RelayDisplayHostOptions<TestState, TestAction> {
  return {
    url: "wss://relay.test",
    reducer,
    initialState,
    stateThrottleMs: 1,
    reconnect: { baseDelayMs: 5 },
    ...overrides,
  };
}

let originalWebSocket: unknown;

beforeAll(registerDom);

afterAll(() => {
  unregisterDom();
});

beforeEach(() => {
  originalWebSocket = (globalThis as Record<string, unknown>).WebSocket;
  (globalThis as Record<string, unknown>).WebSocket = MockWebSocket;
  MockWebSocket.last = null;
  MockWebSocket.all = [];
});

afterEach(() => {
  cleanup();
  configure({ reactStrictMode: false });
  (globalThis as Record<string, unknown>).WebSocket = originalWebSocket;
});

describe("useRelayDisplayHost", () => {
  test("exposes initial state, status, roomCode, and host instance", () => {
    const { result } = renderHook(() => useRelayDisplayHost(baseOptions()));

    expect(result.current.state).toEqual(initialState);
    expect(result.current.status).toBe("connecting");
    expect(result.current.roomCode).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.host).toBeInstanceOf(RelayDisplayHost);
    expect(MockWebSocket.all).toHaveLength(1);
    expect(MockWebSocket.last!.url).toBe("wss://relay.test/new");
  });

  test("exposes caller-supplied roomId immediately and transitions to open on ROOM_CREATED", () => {
    const codes: string[] = [];
    const statuses: RelayDisplayStatus[] = [];
    const { result } = renderHook(() =>
      useRelayDisplayHost(
        baseOptions({
          roomId: "ABCD",
          onRoomCode: (code) => codes.push(code),
          onStatusChange: (status) => statuses.push(status),
        }),
      ),
    );

    expect(result.current.roomCode).toBe("ABCD");
    expect(result.current.status).toBe("connecting");

    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ABCD",
        peerId: "h",
      });
    });

    expect(result.current.roomCode).toBe("ABCD");
    expect(result.current.status).toBe("open");
    expect(codes).toEqual(["ABCD"]);
    expect(statuses).toEqual(["open"]);
  });

  test("receives a relay-minted room code on ROOM_CREATED", () => {
    const codes: string[] = [];
    const { result } = renderHook(() =>
      useRelayDisplayHost(
        baseOptions({ onRoomCode: (code) => codes.push(code) }),
      ),
    );

    expect(result.current.roomCode).toBeNull();

    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "K7M2QX",
        peerId: "h",
      });
    });

    expect(result.current.roomCode).toBe("K7M2QX");
    expect(result.current.status).toBe("open");
    expect(codes).toEqual(["K7M2QX"]);
  });

  test("updates state reactively on dispatch and exposes synchronous getState", () => {
    const { result } = renderHook(() => useRelayDisplayHost(baseOptions()));
    const { dispatch, getState, subscribeActions } = result.current;

    act(() => {
      dispatch({ type: "BUMP" });
      expect(getState().score).toBe(1);
    });

    expect(result.current.state.score).toBe(1);
    expect(result.current.dispatch).toBe(dispatch);
    expect(result.current.getState).toBe(getState);
    expect(result.current.subscribeActions).toBe(subscribeActions);
  });

  test("subscribeActions observes host dispatches and player lifecycle actions", async () => {
    const { result } = renderHook(() =>
      useRelayDisplayHost(baseOptions({ roomId: "ROOM" })),
    );
    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ROOM",
        peerId: "h",
      });
    });

    const seen: string[] = [];
    const unsub = result.current.subscribeActions((action) => {
      seen.push(action.type);
    });

    act(() => {
      result.current.dispatch({ type: "NOOP" });
    });

    await act(async () => {
      await joinPeer(ws, "p1", "ROOM");
    });

    unsub();

    act(() => {
      result.current.dispatch({ type: "BUMP" });
    });

    expect(seen).toEqual(["NOOP", "__PLAYER_JOINED__"]);
    expect(result.current.state.score).toBe(1);
  });

  test("tracks latest error and clears it on reconnect and open", async () => {
    const errors: Error[] = [];
    const { result } = renderHook(() =>
      useRelayDisplayHost(
        baseOptions({
          onError: (err) => errors.push(err),
        }),
      ),
    );
    const ws = MockWebSocket.last!;

    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ROOM",
        peerId: "h",
        resumeToken: RESUME_TOKEN,
      });
    });
    expect(result.current.error).toBeNull();

    // A reducer failure surfaces through onError and sets `error`.
    act(() => {
      result.current.dispatch({ type: "BOOM" });
    });
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toContain("kaboom");
    expect(errors).toHaveLength(1);

    // Dropping the socket begins reconnecting and clears the stale error.
    act(() => {
      ws.serverClose(1006);
    });
    expect(result.current.status).toBe("reconnecting");
    expect(result.current.error).toBeNull();

    // A relay error while reconnecting is captured, then cleared on ROOM_RESUMED -> open.
    const next = await nextSocket(ws);
    act(() => {
      next.open();
      next.fromServer({
        type: RelayMessageTypes.ERROR,
        code: RelayErrorCodes.RATE_LIMITED,
        message: "slow down",
      });
    });
    expect(result.current.error).toBeInstanceOf(RelayError);
    expect((result.current.error as RelayError).code).toBe(
      RelayErrorCodes.RATE_LIMITED,
    );

    act(() => {
      next.fromServer({
        type: RelayMessageTypes.ROOM_RESUMED,
        roomId: "ROOM",
        peerId: "h2",
        peers: [],
      });
    });
    expect(result.current.status).toBe("open");
    expect(result.current.error).toBeNull();
  });

  test("keeps terminal close error visible when room ends", () => {
    const { result } = renderHook(() =>
      useRelayDisplayHost(baseOptions({ onError: () => {} })),
    );
    const ws = MockWebSocket.last!;

    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ERROR,
        code: RelayErrorCodes.SERVER_BUSY,
        message: "Too many rooms",
      });
    });

    expect(result.current.status).toBe("closed");
    expect(result.current.error).toBeInstanceOf(RelayError);
    expect((result.current.error as RelayError).code).toBe(
      RelayErrorCodes.SERVER_BUSY,
    );
  });

  test("updates callbacks, reducer, project, and authorizeAction without reconnecting", async () => {
    const firstJoined: string[] = [];
    const secondJoined: string[] = [];
    const firstErrors: Error[] = [];
    const secondErrors: Error[] = [];
    const firstCodes: string[] = [];
    const secondCodes: string[] = [];
    const firstStatuses: RelayDisplayStatus[] = [];
    const secondStatuses: RelayDisplayStatus[] = [];

    const { result, rerender } = renderHook(
      (props: Partial<RelayDisplayHostOptions<TestState, TestAction>>) =>
        useRelayDisplayHost(baseOptions(props)),
      {
        initialProps: {
          onRoomCode: (code: string) => firstCodes.push(code),
          onStatusChange: (s: RelayDisplayStatus) => firstStatuses.push(s),
          onError: (e: Error) => firstErrors.push(e),
          onPlayerJoined: (id: string) => firstJoined.push(id),
        } as Partial<RelayDisplayHostOptions<TestState, TestAction>>,
      },
    );

    const firstHost = result.current.host;
    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
    });

    const addFive = (state: TestState, action: TestAction): TestState =>
      action.type === "BUMP" ? { ...state, score: state.score + 5 } : state;

    rerender({
      reducer: addFive,
      authorizeAction: (action) =>
        action.type === "BUMP" ? { reject: "locked" } : action,
      project: (state, playerId) => ({
        score: state.score,
        viewer: playerId,
      }),
      onRoomCode: (code: string) => secondCodes.push(code),
      onStatusChange: (s: RelayDisplayStatus) => secondStatuses.push(s),
      onError: (e: Error) => secondErrors.push(e),
      onPlayerJoined: (id: string) => secondJoined.push(id),
      stateThrottleMs: 1,
      disconnectTimeout: 1000,
      maxPlayers: 4,
      debug: false,
    });

    // Exact same host & socket — never recreated!
    expect(MockWebSocket.all).toHaveLength(1);
    expect(ws.closed).toBe(false);
    expect(result.current.host).toBe(firstHost);

    act(() => {
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "STAY01",
        peerId: "h",
      });
    });

    expect(firstCodes).toEqual([]);
    expect(secondCodes).toEqual(["STAY01"]);
    expect(firstStatuses).toEqual([]);
    expect(secondStatuses).toEqual(["open"]);

    // New reducer runs on host dispatch.
    act(() => {
      result.current.dispatch({ type: "BUMP" });
    });
    expect(result.current.state.score).toBe(5);

    // New onPlayerJoined & authorizeAction & project are active.
    await act(async () => {
      await joinPeer(ws, "p1", "STAY01");
      ws.fromServer({
        type: RelayMessageTypes.DATA,
        roomId: "STAY01",
        from: "p1",
        data: JSON.stringify({ type: "ACTION", payload: { type: "BUMP" } }),
      });
      await flush();
    });

    expect(firstJoined).toEqual([]);
    expect(secondJoined).toHaveLength(1);
    // Player's BUMP was rejected by the updated authorizeAction.
    expect(result.current.state.score).toBe(5);

    // New onError is active.
    act(() => {
      ws.fromServer({
        type: RelayMessageTypes.ERROR,
        code: RelayErrorCodes.RATE_LIMITED,
        message: "slow",
      });
    });
    expect(firstErrors).toEqual([]);
    expect(secondErrors).toHaveLength(1);
  });

  test("recreates host and resets status, roomCode, and error when url changes", () => {
    const { result, rerender } = renderHook(
      (props: { url: string }) =>
        useRelayDisplayHost(baseOptions({ url: props.url, onError: () => {} })),
      { initialProps: { url: "wss://relay-a.test" } },
    );

    const firstHost = result.current.host;
    const ws1 = MockWebSocket.last!;
    act(() => {
      ws1.open();
      ws1.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ROOM_A",
        peerId: "h",
      });
      result.current.dispatch({ type: "BOOM" });
    });

    expect(result.current.roomCode).toBe("ROOM_A");
    expect(result.current.status).toBe("open");
    expect(result.current.error).not.toBeNull();

    rerender({ url: "wss://relay-b.test" });

    expect(ws1.closed).toBe(true);
    expect(ws1.closeCode).toBe(1000);
    expect(MockWebSocket.all).toHaveLength(2);
    expect(MockWebSocket.last!.url).toBe("wss://relay-b.test/new");
    expect(result.current.host).not.toBe(firstHost);
    expect(result.current.roomCode).toBeNull();
    expect(result.current.status).toBe("connecting");
    expect(result.current.error).toBeNull();
  });

  test("recreates host when roomId or resume changes", () => {
    const { result, rerender } = renderHook(
      (props: { roomId?: string; resume?: boolean }) =>
        useRelayDisplayHost(
          baseOptions({
            roomId: props.roomId,
            resume: props.resume,
            onError: () => {},
          }),
        ),
      { initialProps: { roomId: "AAA", resume: true } },
    );

    const ws1 = MockWebSocket.last!;
    expect(ws1.url).toBe("wss://relay.test/r/AAA");

    rerender({ roomId: "BBB", resume: true });
    expect(ws1.closed).toBe(true);
    const ws2 = MockWebSocket.last!;
    expect(ws2.url).toBe("wss://relay.test/r/BBB");
    expect(result.current.roomCode).toBe("BBB");

    rerender({ roomId: "BBB", resume: false });
    expect(ws2.closed).toBe(true);
    const ws3 = MockWebSocket.last!;
    expect(MockWebSocket.all).toHaveLength(3);

    // With resume: false, a drop ends the room immediately instead of reconnecting.
    act(() => {
      ws3.open();
      ws3.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "BBB",
        peerId: "h",
        resumeToken: RESUME_TOKEN,
      });
      ws3.serverClose(1006);
    });
    expect(result.current.status).toBe("closed");
  });

  test("unmount stops the host cleanly without firing late callbacks", () => {
    const statuses: RelayDisplayStatus[] = [];
    const errors: Error[] = [];
    const { unmount } = renderHook(() =>
      useRelayDisplayHost(
        baseOptions({
          onStatusChange: (s) => statuses.push(s),
          onError: (e) => errors.push(e),
        }),
      ),
    );
    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ROOM",
        peerId: "h",
      });
    });

    unmount();
    ws.serverClose(1006);

    expect(ws.closed).toBe(true);
    expect(ws.closeCode).toBe(1000);
    expect(statuses).toEqual(["open"]);
    expect(errors).toEqual([]);
  });

  test("StrictMode double mount closes the discarded socket and leaves one live room", () => {
    configure({ reactStrictMode: true });
    const statuses: RelayDisplayStatus[] = [];
    const codes: string[] = [];

    const { result } = renderHook(() =>
      useRelayDisplayHost(
        baseOptions({
          onRoomCode: (code) => codes.push(code),
          onStatusChange: (status) => statuses.push(status),
        }),
      ),
    );

    expect(MockWebSocket.all).toHaveLength(2);
    expect(MockWebSocket.all[0]!.closed).toBe(true);
    expect(MockWebSocket.all[0]!.closeCode).toBe(1000);
    expect(liveSockets()).toHaveLength(1);
    expect(statuses).toEqual([]);

    // Late close from the discarded first socket has no effect.
    act(() => {
      MockWebSocket.all[0]!.serverClose(1000);
    });
    expect(result.current.status).toBe("connecting");
    expect(result.current.error).toBeNull();

    // The surviving socket works normally.
    const surviving = liveSockets()[0]!;
    act(() => {
      surviving.open();
      surviving.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "STRICT1",
        peerId: "h",
      });
    });

    expect(result.current.status).toBe("open");
    expect(result.current.roomCode).toBe("STRICT1");
    expect(codes).toEqual(["STRICT1"]);
    expect(statuses).toEqual(["open"]);

    act(() => {
      result.current.dispatch({ type: "BUMP" });
    });
    expect(result.current.state.score).toBe(1);
  });
});

describe("RelayDisplayProvider and useRelayDisplay", () => {
  type DisplayCtx = RelayDisplayHostResult<TestState, TestAction>;

  function renderProvider(
    config = baseOptions(),
    { strict = false }: { strict?: boolean } = {},
  ) {
    const latest: { current: DisplayCtx | null } = { current: null };
    function Probe() {
      latest.current = useRelayDisplay<TestState, TestAction>();
      return <span>{latest.current.roomCode ?? "pending"}</span>;
    }
    const buildTree = (cfg: RelayDisplayHostOptions<TestState, TestAction>) => {
      const node = (
        <RelayDisplayProvider config={cfg}>
          <Probe />
        </RelayDisplayProvider>
      );
      return strict ? <StrictMode>{node}</StrictMode> : node;
    };
    const view = render(buildTree(config));
    return {
      ...view,
      display: () => latest.current!,
      rerenderWith: (cfg: RelayDisplayHostOptions<TestState, TestAction>) =>
        view.rerender(buildTree(cfg)),
    };
  }

  test("throws when useRelayDisplay is called outside a RelayDisplayProvider", () => {
    const originalError = console.error;
    console.error = () => {};
    try {
      expect(() => renderHook(() => useRelayDisplay())).toThrow(
        "useRelayDisplay must be used within a RelayDisplayProvider",
      );
    } finally {
      console.error = originalError;
    }
  });

  test("renders children and provides reactive display state and roomCode", () => {
    const { display, getByText } = renderProvider();
    expect(getByText("pending")).toBeDefined();

    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "PROV99",
        peerId: "h",
      });
    });

    expect(getByText("PROV99")).toBeDefined();
    expect(display().status).toBe("open");

    act(() => {
      display().dispatch({ type: "BUMP" });
    });
    expect(display().state.score).toBe(1);
  });

  test("child mount effects using subscribeActions and dispatch work before parent host mounts", async () => {
    const seen: string[] = [];
    let initialReadScore = -1;

    function EarlyChild() {
      const { state, dispatch, getState, subscribeActions } = useRelayDisplay<
        TestState,
        TestAction
      >();
      if (initialReadScore === -1) {
        initialReadScore = getState().score;
      }
      useEffect(() => {
        const unsub = subscribeActions((action) => {
          seen.push(action.type);
        });
        dispatch({ type: "BUMP" });
        return unsub;
      }, [dispatch, subscribeActions]);
      return <span data-testid="score">{state.score}</span>;
    }

    const { getByTestId } = render(
      <RelayDisplayProvider config={baseOptions()}>
        <EarlyChild />
      </RelayDisplayProvider>,
    );

    await waitFor(() => {
      expect(getByTestId("score").textContent).toBe("1");
    });
    expect(initialReadScore).toBe(0);
    expect(seen).toEqual(["BUMP"]);
  });

  test("handles inline config updates without recreating the room", () => {
    const { display, rerenderWith } = renderProvider(baseOptions());
    const ws = MockWebSocket.last!;
    act(() => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "KEEP1",
        peerId: "h",
      });
    });

    const onError = () => {};
    rerenderWith(baseOptions({ onError }));

    expect(MockWebSocket.all).toHaveLength(1);
    expect(ws.closed).toBe(false);
    expect(display().roomCode).toBe("KEEP1");
    expect(display().status).toBe("open");
  });

  test("works cleanly under React StrictMode with one surviving socket", () => {
    const { display } = renderProvider(baseOptions(), { strict: true });

    expect(MockWebSocket.all).toHaveLength(2);
    expect(liveSockets()).toHaveLength(1);

    const surviving = liveSockets()[0]!;
    act(() => {
      surviving.open();
      surviving.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "STR99",
        peerId: "h",
      });
    });

    expect(display().roomCode).toBe("STR99");
    expect(display().status).toBe("open");
  });

  test("exposes stable kickPlayer from useRelayDisplayHost and useRelayDisplay", async () => {
    let kickedBeforeMount: boolean | null = null;
    function KickObserver() {
      const { kickPlayer } = useRelayDisplay<TestState, TestAction>();
      if (kickedBeforeMount === null) {
        kickedBeforeMount = kickPlayer("nobody");
      }
      return null;
    }

    let latest!: RelayDisplayHostResult<TestState, TestAction>;
    function Capture() {
      latest = useRelayDisplay<TestState, TestAction>();
      return null;
    }

    render(
      <RelayDisplayProvider config={baseOptions({ roomId: "ROOM" })}>
        <KickObserver />
        <Capture />
      </RelayDisplayProvider>,
    );

    expect(kickedBeforeMount).toBe(false);
    const firstKickFn = latest.kickPlayer;

    const ws = MockWebSocket.last!;
    await act(async () => {
      ws.open();
      ws.fromServer({
        type: RelayMessageTypes.ROOM_CREATED,
        roomId: "ROOM",
        peerId: "h",
      });
      await joinPeer(ws, "p1");
    });

    const playerIds = Object.keys(latest.state.players);
    expect(playerIds).toHaveLength(1);
    const playerId = playerIds[0]!;

    let removed = false;
    act(() => {
      removed = latest.kickPlayer(playerId, "Host removed you");
    });

    expect(removed).toBe(true);
    expect(latest.kickPlayer).toBe(firstKickFn);
    expect(latest.state.players[playerId]).toBeUndefined();
    expect(latest.kickPlayer(playerId)).toBe(false);
  });
});
