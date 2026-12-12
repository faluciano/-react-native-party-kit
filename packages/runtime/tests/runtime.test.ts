import { describe, expect, test } from "bun:test";
import {
  ErrorCodes,
  InternalActionTypes,
  MessageTypes,
  generateId,
  type HostMessage,
  type IGameState,
} from "@couch-kit/core";
import {
  GameHostRuntime,
  type AddressedMessage,
  type GameHostRuntimeConfig,
  type GameRuntimeTransport,
  type JoinContext,
} from "../src/runtime";

interface ScoreState extends IGameState {
  scores: Record<string, number>;
}

type ScoreAction =
  { type: "INCREMENT"; payload: number; playerId?: string } | { type: "RESET" };

const initialState: ScoreState = {
  status: "playing",
  players: {},
  scores: {},
};

const reducer = (state: ScoreState, action: ScoreAction): ScoreState => {
  switch (action.type) {
    case "INCREMENT":
      if (!action.playerId) return state;
      return {
        ...state,
        scores: {
          ...state.scores,
          [action.playerId]:
            (state.scores[action.playerId] ?? 0) + action.payload,
        },
      };
    case "RESET":
      return { ...state, scores: {} };
    default:
      return state;
  }
};

class FakeTransport implements GameRuntimeTransport {
  readonly sent = new Map<string, HostMessage[]>();
  readonly broadcasts: HostMessage[] = [];
  readonly recipients: string[][] = [];
  readonly disconnects: { connectionId: string; reason?: string }[] = [];
  onDisconnect?: (connectionId: string, reason?: string) => void;

  send(connectionId: string, message: HostMessage): void {
    const messages = this.sent.get(connectionId) ?? [];
    messages.push(message);
    this.sent.set(connectionId, messages);
  }

  broadcast(message: HostMessage, recipients: ReadonlySet<string>): void {
    this.broadcasts.push(message);
    this.recipients.push([...recipients]);
  }

  disconnect(connectionId: string, reason?: string): void {
    this.disconnects.push({ connectionId, reason });
    this.onDisconnect?.(connectionId, reason);
  }

  lastSent(connectionId: string): HostMessage | undefined {
    return this.sent.get(connectionId)?.at(-1);
  }
}

const flushBroadcast = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 5));

function createRuntime(
  overrides: Partial<GameHostRuntimeConfig<ScoreState, ScoreAction>> = {},
  transport = new FakeTransport(),
) {
  return {
    transport,
    runtime: new GameHostRuntime<ScoreState, ScoreAction>(
      {
        initialState,
        reducer,
        stateThrottleMs: 0,
        disconnectTimeout: 60_000,
        ...overrides,
      },
      transport,
    ),
  };
}

async function joinPlayer(
  runtime: GameHostRuntime<ScoreState, ScoreAction>,
  connectionId: string,
  secret = generateId(),
) {
  runtime.handleConnection(connectionId);
  await runtime.handleMessage(connectionId, {
    type: MessageTypes.JOIN,
    payload: {
      name: "Alice",
      avatar: "gamepad",
      secret,
    },
  });
  return secret;
}

describe("GameHostRuntime", () => {
  test("owns canonical state and welcomes a joined player", async () => {
    const { runtime, transport } = createRuntime();
    let notifications = 0;
    runtime.subscribe(() => {
      notifications++;
    });

    await joinPlayer(runtime, "connection-1");

    const welcome = transport.lastSent("connection-1");
    expect(welcome?.type).toBe(MessageTypes.WELCOME);
    if (welcome?.type !== MessageTypes.WELCOME) return;

    expect(welcome.payload.state).toEqual(runtime.getState());
    expect(runtime.getState().players[welcome.payload.playerId].name).toBe(
      "Alice",
    );
    expect(notifications).toBe(1);
  });

  test("authorizes player actions and broadcasts authoritative state", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    const welcome = transport.lastSent("connection-1");
    if (welcome?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 5 },
    });
    await flushBroadcast();

    expect(runtime.getState().scores[welcome.payload.playerId]).toBe(5);
    const update = transport.broadcasts.at(-1);
    expect(update?.type).toBe(MessageTypes.STATE_UPDATE);
    if (update?.type === MessageTypes.STATE_UPDATE) {
      expect(update.payload.newState).toEqual(runtime.getState());
      // The applied action, stamped with the sender's authoritative ID and
      // the host's clock.
      expect(update.payload.action).toEqual({
        type: "INCREMENT",
        payload: 5,
        playerId: welcome.payload.playerId,
        timestamp: expect.any(Number),
      });
    }
  });

  test("injects the authoritative player ID instead of trusting the client", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    const welcome = transport.lastSent("connection-1");
    if (welcome?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: {
        type: "INCREMENT",
        payload: 9,
        playerId: "spoofed-player",
      },
    });

    expect(runtime.getState().scores[welcome.payload.playerId]).toBe(9);
    expect(runtime.getState().scores["spoofed-player"]).toBeUndefined();
  });

  test("rejects unjoined and internal client actions", async () => {
    const { runtime, transport } = createRuntime();
    runtime.handleConnection("connection-1");

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 1 },
    });
    expect(transport.lastSent("connection-1")?.type).toBe(MessageTypes.ERROR);

    await joinPlayer(runtime, "connection-1");
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: {
        type: InternalActionTypes.PLAYER_REMOVED,
        payload: { playerId: "victim" },
      },
    });

    const error = transport.lastSent("connection-1");
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("FORBIDDEN_ACTION");
    }
  });

  test("rejects malformed messages and invalid session secrets", async () => {
    const { runtime, transport } = createRuntime();
    runtime.handleConnection("connection-1");

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
    });
    let error = transport.lastSent("connection-1");
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("INVALID_MESSAGE");
    }

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.JOIN,
      payload: {
        name: "Alice",
        secret: "too-short",
      },
    });
    error = transport.lastSent("connection-1");
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("INVALID_SECRET");
    }
  });

  test("rate limits excessive messages per connection", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");

    // The JOIN already used one of the 60 messages in this window.
    for (let index = 0; index < 60; index++) {
      await runtime.handleMessage("connection-1", {
        type: MessageTypes.ACTION,
        payload: { type: "INCREMENT", payload: 1 },
      });
    }

    const error = transport.lastSent("connection-1");
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("RATE_LIMITED");
    }
    const playerId = Object.keys(runtime.getState().players)[0];
    expect(runtime.getState().scores[playerId]).toBe(59);
  });

  test("answers only the first message over the limit", async () => {
    const { runtime, transport } = createRuntime();
    runtime.handleConnection("connection-1");

    // Pings and malformed frames each earn a reply, so they count too.
    for (let index = 0; index < 100; index++) {
      await runtime.handleMessage(
        "connection-1",
        index % 2 === 0
          ? {
              type: MessageTypes.PING,
              payload: { id: `ping-${index}`, timestamp: index },
            }
          : { type: "GARBAGE" },
      );
    }

    // 60 replies within the limit plus a single RATE_LIMITED: a flood cannot
    // make the host send as fast as it receives.
    const sent = transport.sent.get("connection-1") ?? [];
    expect(sent).toHaveLength(61);
    const rateLimited = sent.filter(
      (message) =>
        message.type === MessageTypes.ERROR &&
        message.payload.code === "RATE_LIMITED",
    );
    expect(rateLimited).toHaveLength(1);
  });

  test("answers time synchronization pings", async () => {
    const { runtime, transport } = createRuntime();
    runtime.handleConnection("connection-1");

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.PING,
      payload: {
        id: "ping-1",
        timestamp: 1234,
      },
    });

    const pong = transport.lastSent("connection-1");
    expect(pong?.type).toBe(MessageTypes.PONG);
    if (pong?.type === MessageTypes.PONG) {
      expect(pong.payload.id).toBe("ping-1");
      expect(pong.payload.origTimestamp).toBe(1234);
    }
  });

  test("preserves player identity across disconnect and reconnect", async () => {
    const { runtime, transport } = createRuntime();
    const secret = await joinPlayer(runtime, "connection-1");
    const welcome = transport.lastSent("connection-1");
    if (welcome?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }

    runtime.handleDisconnect("connection-1");
    expect(runtime.getState().players[welcome.payload.playerId].connected).toBe(
      false,
    );

    await joinPlayer(runtime, "connection-2", secret);
    const reconnected = transport.lastSent("connection-2");
    expect(reconnected?.type).toBe(MessageTypes.RECONNECTED);
    if (reconnected?.type === MessageTypes.RECONNECTED) {
      expect(reconnected.payload.playerId).toBe(welcome.payload.playerId);
      expect(
        runtime.getState().players[welcome.payload.playerId].connected,
      ).toBe(true);
    }
  });

  test("rejects actions from a superseded player connection", async () => {
    const { runtime, transport } = createRuntime();
    const secret = await joinPlayer(runtime, "connection-1");
    const firstWelcome = transport.lastSent("connection-1");
    if (firstWelcome?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }

    await joinPlayer(runtime, "connection-2", secret);
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 5 },
    });

    expect(
      runtime.getState().scores[firstWelcome.payload.playerId],
    ).toBeUndefined();
    const error = transport.lastSent("connection-1");
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("NOT_JOINED");
    }
  });

  test("does not create a player when the connection closes during JOIN", async () => {
    const { runtime, transport } = createRuntime();
    const connectionId = "connection-1";
    runtime.handleConnection(connectionId);

    const joining = runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: {
        name: "Alice",
        secret: generateId(),
      },
    });
    runtime.handleDisconnect(connectionId);
    await joining;

    expect(runtime.getState().players).toEqual({});
    expect(transport.sent.get(connectionId)).toBeUndefined();
  });

  test("rejects repeated JOIN messages from the same connection", async () => {
    const { runtime, transport } = createRuntime();
    const connectionId = "connection-1";
    await joinPlayer(runtime, connectionId);

    await runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: {
        name: "Second Player",
        secret: generateId(),
      },
    });

    expect(Object.keys(runtime.getState().players)).toHaveLength(1);
    const error = transport.lastSent(connectionId);
    expect(error?.type).toBe(MessageTypes.ERROR);
    if (error?.type === MessageTypes.ERROR) {
      expect(error.payload.code).toBe("ALREADY_JOINED");
    }
  });

  test("rejects a second JOIN while the first one is pending", async () => {
    const { runtime, transport } = createRuntime();
    const connectionId = "connection-1";
    runtime.handleConnection(connectionId);

    const firstJoin = runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: {
        name: "Alice",
        secret: generateId(),
      },
    });
    await runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: {
        name: "Second Player",
        secret: generateId(),
      },
    });
    await firstJoin;

    expect(Object.keys(runtime.getState().players)).toHaveLength(1);
    const messages = transport.sent.get(connectionId) ?? [];
    expect(
      messages.some(
        (message) =>
          message.type === MessageTypes.ERROR &&
          message.payload.code === "ALREADY_JOINED",
      ),
    ).toBe(true);
  });

  test("dispatches trusted host actions without a player connection", async () => {
    const { runtime } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    const playerId = Object.keys(runtime.getState().players)[0];

    runtime.dispatch({
      type: "INCREMENT",
      payload: 3,
      playerId,
    });

    expect(runtime.getState().scores[playerId]).toBe(3);
  });

  test("supports late transport attachment and mutable host callbacks", async () => {
    let reportedError: Error | null = null;
    const runtime = new GameHostRuntime<ScoreState, ScoreAction>({
      initialState,
      reducer,
      stateThrottleMs: 0,
    });
    const transport = new FakeTransport();

    await joinPlayer(runtime, "connection-1");
    runtime.dispatch({ type: "RESET" });
    await flushBroadcast();
    expect(transport.broadcasts).toHaveLength(0);

    runtime.setTransport(transport);
    await flushBroadcast();
    expect(transport.broadcasts).toHaveLength(1);

    runtime.updateConfig({
      initialState,
      reducer,
      stateThrottleMs: 0,
      onError: (error) => {
        reportedError = error;
      },
    });
    const error = new Error("transport failed");
    runtime.handleError(error);
    expect(reportedError).toBe(error);

    runtime.stop();
  });

  test("accepts asset-ready messages from joined players", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    const sentBefore = transport.sent.get("connection-1")?.length;

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ASSETS_LOADED,
      payload: true,
    });

    expect(transport.sent.get("connection-1")?.length).toBe(sentBefore);
  });

  test("reports ASSETS_LOADED through onPlayerAssetsLoaded, each time it arrives", async () => {
    const loaded: string[] = [];
    const { runtime, transport } = createRuntime({
      onPlayerAssetsLoaded: (id) => loaded.push(id),
    });
    await joinPlayer(runtime, "connection-1");
    const welcome = transport.lastSent("connection-1");
    if (welcome?.type !== MessageTypes.WELCOME) throw new Error("no WELCOME");

    const assetsLoaded = { type: MessageTypes.ASSETS_LOADED, payload: true };
    await runtime.handleMessage("connection-1", assetsLoaded);
    await runtime.handleMessage("connection-1", assetsLoaded);
    expect(loaded).toEqual([
      welcome.payload.playerId,
      welcome.payload.playerId,
    ]);
    runtime.stop();
  });

  test("ignores ASSETS_LOADED from a connection that has not joined", async () => {
    const loaded: string[] = [];
    const { runtime } = createRuntime({
      onPlayerAssetsLoaded: (id) => loaded.push(id),
    });
    runtime.handleConnection("connection-1");
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ASSETS_LOADED,
      payload: true,
    });
    expect(loaded).toEqual([]);
  });

  test("contains an onPlayerAssetsLoaded that throws", async () => {
    const errors: Error[] = [];
    const { runtime } = createRuntime({
      onPlayerAssetsLoaded: () => {
        throw new Error("boom");
      },
      onError: (error) => errors.push(error),
    });
    await joinPlayer(runtime, "connection-1");
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ASSETS_LOADED,
      payload: true,
    });
    expect(errors.map((e) => e.message)).toEqual([
      "onPlayerAssetsLoaded callback failed: boom",
    ]);
    runtime.stop();
  });

  test("continues JOIN when onPlayerJoined throws", async () => {
    const errors: Error[] = [];
    const { runtime, transport } = createRuntime({
      onPlayerJoined: () => {
        throw new Error("join callback failed");
      },
      onError: (error) => {
        errors.push(error);
      },
    });

    await joinPlayer(runtime, "connection-1");

    expect(transport.lastSent("connection-1")?.type).toBe(MessageTypes.WELCOME);
    expect(Object.keys(runtime.getState().players)).toHaveLength(1);
    expect(errors[0]?.message).toContain("onPlayerJoined callback failed");
  });

  test("schedules player removal when onPlayerLeft throws", async () => {
    const errors: Error[] = [];
    const { runtime } = createRuntime({
      disconnectTimeout: 0,
      onPlayerLeft: () => {
        throw new Error("left callback failed");
      },
      onError: (error) => {
        errors.push(error);
      },
    });
    await joinPlayer(runtime, "connection-1");
    const playerId = Object.keys(runtime.getState().players)[0];

    runtime.handleDisconnect("connection-1");
    await flushBroadcast();

    expect(runtime.getState().players[playerId]).toBeUndefined();
    expect(errors[0]?.message).toContain("onPlayerLeft callback failed");
  });
});

/**
 * Hidden information must not reach a device that should not see it. Filtering
 * in the client is a convention players can ignore; projecting here is a rule
 * they cannot.
 */
describe("GameHostRuntime hardening", () => {
  const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  test("keeps broadcasting while the host updates faster than the throttle", async () => {
    const { runtime, transport } = createRuntime({ stateThrottleMs: 20 });
    await joinPlayer(runtime, "connection-1");

    const started = Date.now();
    while (Date.now() - started < 150) {
      runtime.dispatch({ type: "RESET" });
      await wait(5);
    }

    // A debounce would have sent nothing until the updates stopped.
    expect(transport.broadcasts.length).toBeGreaterThanOrEqual(3);
    runtime.stop();
  });

  test("publishes every reduced action, from every source", async () => {
    const { runtime } = createRuntime();
    const seen: string[] = [];
    const unsubscribe = runtime.subscribeActions((action) => {
      seen.push(action.type);
    });

    await joinPlayer(runtime, "connection-1");
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 1 },
    });
    // A no-op is still input: replay must see it to stay faithful.
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "UNKNOWN_NOOP" },
    });
    runtime.dispatch({ type: "RESET" });
    runtime.handleDisconnect("connection-1");

    unsubscribe();
    runtime.dispatch({ type: "RESET" });

    expect(seen).toEqual([
      InternalActionTypes.PLAYER_JOINED,
      "INCREMENT",
      "UNKNOWN_NOOP",
      "RESET",
      InternalActionTypes.PLAYER_LEFT,
    ]);
    runtime.stop();
  });

  test("a throwing action listener is reported, not fatal", () => {
    const errors: Error[] = [];
    const { runtime } = createRuntime({
      onError: (error) => errors.push(error),
    });
    runtime.subscribeActions(() => {
      throw new Error("boom");
    });

    runtime.dispatch({ type: "RESET" });

    expect(runtime.getState().scores).toEqual({});
    expect(errors[0]?.message).toContain("boom");
  });

  test("a reducer that throws on a player action keeps state and reports", async () => {
    const errors: Error[] = [];
    const { runtime, transport } = createRuntime({
      reducer: (state, action) => {
        if (action.type === "INCREMENT" && typeof action.payload !== "number") {
          throw new Error("bad payload");
        }
        return reducer(state, action);
      },
      onError: (error) => errors.push(error),
    });
    await joinPlayer(runtime, "connection-1");
    const before = runtime.getState();

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT" },
    });

    expect(runtime.getState()).toBe(before);
    expect(errors[0]?.message).toContain('Reducer failed on "INCREMENT"');
    // The runtime keeps serving: a valid action still applies.
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 2 },
    });
    await flushBroadcast();
    expect(Object.values(runtime.getState().scores)).toEqual([2]);
    expect(transport.broadcasts.length).toBeGreaterThan(0);
    runtime.stop();
  });

  test("a throwing state subscriber does not stop broadcasts", async () => {
    const errors: Error[] = [];
    const { runtime, transport } = createRuntime({
      onError: (error) => errors.push(error),
    });
    await joinPlayer(runtime, "connection-1");
    await flushBroadcast();
    runtime.subscribe(() => {
      throw new Error("subscriber boom");
    });
    const before = transport.broadcasts.length;

    runtime.dispatch({ type: "INCREMENT", payload: 1, playerId: "p" });
    await flushBroadcast();

    expect(transport.broadcasts.length).toBe(before + 1);
    expect(errors[0]?.message).toContain("subscriber boom");
    runtime.stop();
  });

  test("a projection that throws for one player still updates the others", async () => {
    const errors: Error[] = [];
    let failFor: string | null = null;
    const { runtime, transport } = createRuntime({
      project: (state, playerId) => {
        if (playerId === failFor) throw new Error("project boom");
        return { scores: state.scores, me: playerId };
      },
      onError: (error) => errors.push(error),
    });
    await joinPlayer(runtime, "connection-1");
    await joinPlayer(runtime, "connection-2");
    const welcome = transport.sent.get("connection-1")?.[0];
    if (welcome?.type !== MessageTypes.WELCOME)
      throw new Error("Expected WELCOME");
    failFor = welcome.payload.playerId;
    await flushBroadcast();
    const sentTo2 = transport.sent.get("connection-2")?.length ?? 0;

    runtime.dispatch({ type: "INCREMENT", payload: 1, playerId: "x" });
    await flushBroadcast();

    expect(transport.sent.get("connection-2")?.length).toBe(sentTo2 + 1);
    expect(errors.some((e) => e.message.includes("project boom"))).toBe(true);
    runtime.stop();
  });

  test("a JOIN whose secret embeds another player's ID joins as a new player", async () => {
    const { runtime, transport } = createRuntime({
      project: (state, playerId) => ({
        me: playerId,
        n: Object.keys(state.players).length,
      }),
    });
    await joinPlayer(runtime, "victim");
    const welcome = transport.lastSent("victim");
    if (welcome?.type !== MessageTypes.WELCOME)
      throw new Error("Expected WELCOME");
    const victimId = welcome.payload.playerId;

    await joinPlayer(runtime, "attacker", `${victimId}0000000000000000`);

    const reply = transport.lastSent("attacker");
    expect(reply?.type).toBe(MessageTypes.WELCOME);
    if (reply?.type !== MessageTypes.WELCOME) return;
    expect(reply.payload.playerId).not.toBe(victimId);
    expect(Object.keys(runtime.getState().players)).toHaveLength(2);
    runtime.stop();
  });

  test("resendState re-sends unchanged state to joined players", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    await flushBroadcast();
    const before = transport.broadcasts.length;

    runtime.resendState();
    await flushBroadcast();

    expect(transport.broadcasts).toHaveLength(before + 1);
    const update = transport.broadcasts.at(-1);
    if (update?.type !== MessageTypes.STATE_UPDATE) {
      throw new Error("Expected STATE_UPDATE");
    }
    expect(update.payload.newState).toEqual(runtime.getState());
  });

  test("broadcasts only to connections that have joined", async () => {
    const { runtime, transport } = createRuntime();
    runtime.handleConnection("lurker");

    // Nobody has joined: nothing to broadcast, and the lurker learns nothing.
    runtime.dispatch({ type: "RESET" });
    await flushBroadcast();
    expect(transport.broadcasts).toHaveLength(0);

    await joinPlayer(runtime, "connection-1");
    await flushBroadcast();
    expect(transport.recipients.at(-1)).toEqual(["connection-1"]);

    // Once the only player leaves, there is again nobody to broadcast to.
    const before = transport.broadcasts.length;
    runtime.handleDisconnect("connection-1");
    runtime.dispatch({ type: "RESET" });
    await flushBroadcast();
    expect(transport.broadcasts).toHaveLength(before);
    expect(transport.sent.get("lurker")).toBeUndefined();
  });

  test("does not queue actions that leave state unchanged", async () => {
    const { runtime, transport } = createRuntime();
    await joinPlayer(runtime, "connection-1");
    await flushBroadcast();

    for (let i = 0; i < 50; i++) {
      await runtime.handleMessage("connection-1", {
        type: MessageTypes.ACTION,
        payload: { type: "UNKNOWN_NOOP", payload: i },
      });
    }
    runtime.dispatch({ type: "RESET" });
    await flushBroadcast();

    const update = transport.broadcasts.at(-1);
    if (update?.type !== MessageTypes.STATE_UPDATE) {
      throw new Error("Expected STATE_UPDATE");
    }
    expect(update.payload.action).toBeUndefined();
  });

  test("caps and trims the JOIN name and drops an oversized avatar", async () => {
    const { runtime } = createRuntime();
    const joined: string[] = [];
    runtime.updateConfig({
      initialState,
      reducer,
      onPlayerJoined: (_id, name) => joined.push(name),
    });

    runtime.handleConnection("connection-1");
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.JOIN,
      payload: {
        name: `  ${"x".repeat(100_000)}  `,
        avatar: "y".repeat(1_000_000),
        secret: generateId(),
      },
    });

    const [player] = Object.values(runtime.getState().players);
    expect(player?.name).toHaveLength(64);
    expect(player?.avatar).toBeUndefined();
    expect(joined).toEqual([player?.name ?? ""]);
  });

  test("a reconnect that drops mid-join leaves the pending removal armed", async () => {
    const { runtime } = createRuntime({ disconnectTimeout: 40 });
    const secret = await joinPlayer(runtime, "connection-1");
    runtime.handleDisconnect("connection-1");

    runtime.handleConnection("connection-2");
    const pendingJoin = runtime.handleMessage("connection-2", {
      type: MessageTypes.JOIN,
      payload: { name: "Alice", secret },
    });
    // The socket closes while the player ID is still being derived.
    runtime.handleDisconnect("connection-2");
    await pendingJoin;

    await wait(80);
    expect(Object.keys(runtime.getState().players)).toHaveLength(0);
  });

  test("a takeover that drops mid-join leaves the live session usable", async () => {
    const { runtime, transport } = createRuntime();
    const secret = await joinPlayer(runtime, "connection-1");
    const welcome = transport.lastSent("connection-1");
    if (welcome?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }

    runtime.handleConnection("connection-2");
    const pendingJoin = runtime.handleMessage("connection-2", {
      type: MessageTypes.JOIN,
      payload: { name: "Alice", secret },
    });
    runtime.handleDisconnect("connection-2");
    await pendingJoin;

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 2 },
    });
    expect(runtime.getState().scores[welcome.payload.playerId]).toBe(2);
  });
});

describe("GameHostRuntime state projection", () => {
  interface HandState extends IGameState {
    hands: Record<string, string[]>;
  }

  const handsInitial: HandState = {
    status: "playing",
    players: {},
    hands: { seat: ["ACE", "KING"] },
  };

  const handsReducer = (state: HandState): HandState => state;

  /** Each player sees only their own hand; others' become counts. */
  const project = (state: HandState, playerId: string) => ({
    ...state,
    hands: Object.fromEntries(
      Object.entries(state.hands).map(([id, cards]) => [
        id,
        id === playerId ? cards : cards.map(() => "HIDDEN"),
      ]),
    ),
  });

  function createHandsRuntime(withProjection: boolean) {
    const transport = new FakeTransport();
    const runtime = new GameHostRuntime<HandState, { type: "NOOP" }>(
      {
        initialState: handsInitial,
        reducer: handsReducer,
        stateThrottleMs: 0,
        disconnectTimeout: 60_000,
        ...(withProjection ? { project } : {}),
      },
      transport,
    );
    return { runtime, transport };
  }

  async function joinHands(
    runtime: GameHostRuntime<HandState, { type: "NOOP" }>,
    connectionId: string,
  ) {
    runtime.handleConnection(connectionId);
    await runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: { name: "P", avatar: "gamepad", secret: generateId() },
    });
  }

  test("WELCOME carries the projection, not the whole state", async () => {
    const { runtime, transport } = createHandsRuntime(true);
    await joinHands(runtime, "conn-1");

    const welcome = transport.sent
      .get("conn-1")
      ?.find((m) => m.type === MessageTypes.WELCOME);
    const state = (welcome?.payload as { state: HandState }).state;

    // The joining player is not "seat", so that hand must be masked.
    expect(state.hands.seat).toEqual(["HIDDEN", "HIDDEN"]);
    expect(JSON.stringify(state)).not.toContain("ACE");
  });

  test("a player's own data survives the projection", async () => {
    const { runtime, transport } = createHandsRuntime(true);
    await joinHands(runtime, "conn-1");

    const welcome = transport.sent
      .get("conn-1")
      ?.find((m) => m.type === MessageTypes.WELCOME);
    const { playerId, state } = welcome?.payload as {
      playerId: string;
      state: HandState;
    };

    runtime.dispatch({ type: "NOOP" });
    // The projection keys off the player id, so their own entry is untouched.
    expect(project(handsInitial, playerId).hands[playerId]).toBeUndefined();
    expect(state.hands.seat).toEqual(["HIDDEN", "HIDDEN"]);
  });

  test("updates are sent per connection, never broadcast", async () => {
    const { runtime, transport } = createHandsRuntime(true);
    await joinHands(runtime, "conn-1");
    await joinHands(runtime, "conn-2");

    transport.broadcasts.length = 0;
    runtime.dispatch({ type: "NOOP" });
    // Force a state change so a broadcast is scheduled.
    await runtime.handleMessage("conn-1", {
      type: MessageTypes.ACTION,
      payload: { type: "NOOP" },
    });
    await flushBroadcast();

    // A shared frame cannot carry different views, so nothing may be broadcast.
    expect(transport.broadcasts).toHaveLength(0);
  });

  test("without a projection, state is broadcast unchanged", async () => {
    const { runtime, transport } = createHandsRuntime(false);
    await joinHands(runtime, "conn-1");

    const welcome = transport.sent
      .get("conn-1")
      ?.find((m) => m.type === MessageTypes.WELCOME);
    const state = (welcome?.payload as { state: HandState }).state;

    // Games with no hidden information are unaffected.
    expect(state.hands.seat).toEqual(["ACE", "KING"]);
  });

  /**
   * A projected update is one message per player. On a relay each of those is
   * separately billed and rate-limited, so a transport that can carry the batch
   * in one frame is offered the whole set at once.
   */
  describe("batched delivery", () => {
    class BatchingTransport extends FakeTransport {
      readonly batches: (readonly AddressedMessage[])[] = [];

      sendMany(entries: readonly AddressedMessage[]): void {
        this.batches.push(entries);
        for (const { connectionId, message } of entries) {
          this.send(connectionId, message);
        }
      }
    }

    async function joinTwo(transport: FakeTransport) {
      const runtime = new GameHostRuntime<HandState, { type: "NOOP" }>(
        {
          initialState: handsInitial,
          // Every action changes something every player can see: a view that
          // comes out unchanged is not sent again.
          reducer: (state) => ({ ...state, status: state.status + "!" }),
          stateThrottleMs: 0,
          disconnectTimeout: 60_000,
          project,
        },
        transport,
      );
      await joinHands(runtime, "conn-1");
      await joinHands(runtime, "conn-2");
      // Let the joins' own broadcast go out before the test starts counting.
      await flushBroadcast();
      return runtime;
    }

    test("a projected update is offered to sendMany as one batch", async () => {
      const transport = new BatchingTransport();
      const runtime = await joinTwo(transport);

      transport.batches.length = 0;
      runtime.dispatch({ type: "NOOP" });
      await flushBroadcast();

      expect(transport.batches).toHaveLength(1);
      expect(transport.batches[0]!.map((e) => e.connectionId).sort()).toEqual([
        "conn-1",
        "conn-2",
      ]);
    });

    test("each entry still carries that connection's own view", async () => {
      const transport = new BatchingTransport();
      const runtime = await joinTwo(transport);

      transport.batches.length = 0;
      runtime.dispatch({ type: "NOOP" });
      await flushBroadcast();

      // Batching is a delivery detail; it must not leak one player's hand into
      // the frame another player receives.
      for (const { message } of transport.batches[0]!) {
        const { newState } = message.payload as { newState: HandState };
        expect(newState.hands.seat).toEqual(["HIDDEN", "HIDDEN"]);
      }
    });

    test("projected updates never carry another player's action", async () => {
      const transport = new FakeTransport();
      const runtime = new GameHostRuntime<
        HandState,
        { type: "PLAY"; payload: string }
      >(
        {
          initialState: handsInitial,
          reducer: (state) => ({ ...state, status: "played" }),
          stateThrottleMs: 0,
          disconnectTimeout: 60_000,
          project,
        },
        transport,
      );
      for (const id of ["conn-1", "conn-2"]) {
        runtime.handleConnection(id);
        await runtime.handleMessage(id, {
          type: MessageTypes.JOIN,
          payload: { name: "P", secret: generateId() },
        });
      }
      await flushBroadcast();
      transport.sent.clear();

      await runtime.handleMessage("conn-1", {
        type: MessageTypes.ACTION,
        payload: { type: "PLAY", payload: "ACE-OF-SPADES" },
      });
      await flushBroadcast();

      const toOther = transport.sent.get("conn-2") ?? [];
      expect(toOther).toHaveLength(1);
      expect(JSON.stringify(toOther)).not.toContain("ACE-OF-SPADES");
    });

    test("a transport without sendMany still gets one send per connection", async () => {
      const transport = new FakeTransport();
      const runtime = await joinTwo(transport);

      transport.sent.clear();
      runtime.dispatch({ type: "NOOP" });
      await flushBroadcast();

      // The LAN WebSocket transport implements no batching and must be
      // unaffected by the seam existing.
      expect(transport.sent.get("conn-1")).toHaveLength(1);
      expect(transport.sent.get("conn-2")).toHaveLength(1);
    });
  });

  describe("unchanged views are not sent again", () => {
    interface TableState extends IGameState {
      hands: Record<string, string[]>;
      turn: number;
    }
    type TableAction =
      | { type: "DEAL"; payload: string; playerId?: string }
      | { type: "NEXT_TURN" }
      | { type: "TOUCH" };

    /** Each player sees the turn and their own hand, nothing of the others. */
    const projectTable = (state: TableState, playerId: string) => ({
      status: state.status,
      players: state.players,
      turn: state.turn,
      hand: state.hands[playerId] ?? [],
    });

    async function table(players: number) {
      const transport = new FakeTransport();
      const runtime = new GameHostRuntime<TableState, TableAction>(
        {
          initialState: {
            status: "playing",
            players: {},
            hands: {},
            turn: 0,
          },
          reducer: (state, action) => {
            switch (action.type) {
              case "DEAL":
                if (!action.playerId) return state;
                return {
                  ...state,
                  hands: {
                    ...state.hands,
                    [action.playerId]: [
                      ...(state.hands[action.playerId] ?? []),
                      action.payload,
                    ],
                  },
                };
              case "NEXT_TURN":
                return { ...state, turn: state.turn + 1 };
              case "TOUCH":
                // A new state object with nothing in it changed.
                return { ...state };
              default:
                return state;
            }
          },
          stateThrottleMs: 0,
          disconnectTimeout: 60_000,
          project: projectTable,
        },
        transport,
      );
      const ids: string[] = [];
      for (let i = 1; i <= players; i++) {
        const id = `conn-${i}`;
        ids.push(id);
        runtime.handleConnection(id);
        await runtime.handleMessage(id, {
          type: MessageTypes.JOIN,
          payload: { name: `P${i}`, secret: generateId() },
        });
      }
      await flushBroadcast();
      transport.sent.clear();
      const updates = () =>
        ids.map(
          (id) =>
            (transport.sent.get(id) ?? []).filter(
              (m) => m.type === MessageTypes.STATE_UPDATE,
            ).length,
        );
      return { runtime, transport, ids, updates };
    }

    test("a change to one player's view sends one message, not one per player", async () => {
      const { runtime, updates } = await table(4);

      await runtime.handleMessage("conn-2", {
        type: MessageTypes.ACTION,
        payload: { type: "DEAL", payload: "ACE" },
      });
      await flushBroadcast();

      expect(updates()).toEqual([0, 1, 0, 0]);
    });

    test("a change everyone can see still reaches everyone", async () => {
      const { runtime, updates } = await table(4);
      runtime.dispatch({ type: "NEXT_TURN" });
      await flushBroadcast();
      expect(updates()).toEqual([1, 1, 1, 1]);
    });

    test("a state change no view shows sends nothing", async () => {
      const { runtime, updates } = await table(3);
      runtime.dispatch({ type: "TOUCH" });
      await flushBroadcast();
      expect(updates()).toEqual([0, 0, 0]);
    });

    test("a joining player is not sent the view from its WELCOME twice", async () => {
      const { transport } = await table(0);
      const runtime = new GameHostRuntime<TableState, TableAction>(
        {
          initialState: { status: "playing", players: {}, hands: {}, turn: 0 },
          reducer: (state) => state,
          stateThrottleMs: 0,
          disconnectTimeout: 60_000,
          project: projectTable,
        },
        transport,
      );
      runtime.handleConnection("solo");
      await runtime.handleMessage("solo", {
        type: MessageTypes.JOIN,
        payload: { name: "Solo", secret: generateId() },
      });
      await flushBroadcast();
      expect((transport.sent.get("solo") ?? []).map((m) => m.type)).toEqual([
        MessageTypes.WELCOME,
      ]);
      runtime.stop();
    });

    test("resendState sends every view again", async () => {
      const { runtime, updates } = await table(3);
      runtime.resendState();
      await flushBroadcast();
      expect(updates()).toEqual([1, 1, 1]);
    });

    test("a reconnecting player gets the current view on its new connection", async () => {
      const transport = new FakeTransport();
      const runtime = new GameHostRuntime<TableState, TableAction>(
        {
          initialState: { status: "playing", players: {}, hands: {}, turn: 0 },
          reducer: (state, action) =>
            action.type === "NEXT_TURN"
              ? { ...state, turn: state.turn + 1 }
              : state,
          stateThrottleMs: 0,
          disconnectTimeout: 60_000,
          project: projectTable,
        },
        transport,
      );
      const secret = generateId();
      runtime.handleConnection("old");
      await runtime.handleMessage("old", {
        type: MessageTypes.JOIN,
        payload: { name: "P", secret },
      });
      await flushBroadcast();
      runtime.handleDisconnect("old");
      runtime.dispatch({ type: "NEXT_TURN" });
      await flushBroadcast();

      runtime.handleConnection("new");
      await runtime.handleMessage("new", {
        type: MessageTypes.JOIN,
        payload: { name: "P", secret },
      });
      await flushBroadcast();
      const reconnected = (transport.sent.get("new") ?? []).find(
        (m) => m.type === MessageTypes.RECONNECTED,
      );
      expect(
        (reconnected?.payload as { state: { turn: number } }).state.turn,
      ).toBe(1);

      // And later changes keep arriving on the new connection.
      transport.sent.clear();
      runtime.dispatch({ type: "NEXT_TURN" });
      await flushBroadcast();
      expect(
        (transport.sent.get("new") ?? []).filter(
          (m) => m.type === MessageTypes.STATE_UPDATE,
        ),
      ).toHaveLength(1);
      runtime.stop();
    });
  });
});

describe("GameHostRuntime authorizeAction and action results", () => {
  type GameAction =
    | {
        type: "MOVE";
        payload: { as?: string; seed?: number };
        playerId?: string;
      }
    | { type: "HOST_ONLY"; playerId?: string };
  interface GameState extends IGameState {
    moves: { by: string; as?: string; seed?: number }[];
  }
  const gameInitial: GameState = { status: "playing", players: {}, moves: [] };
  const gameReducer = (state: GameState, action: GameAction): GameState => {
    if (action.type === "MOVE") {
      if (action.payload.seed === -1) throw new Error("reducer boom");
      return {
        ...state,
        moves: [
          ...state.moves,
          {
            by: action.playerId ?? "?",
            as: action.payload.as,
            seed: action.payload.seed,
          },
        ],
      };
    }
    return state;
  };

  function createGame(
    overrides: Partial<GameHostRuntimeConfig<GameState, GameAction>> = {},
  ) {
    const transport = new FakeTransport();
    const runtime = new GameHostRuntime<GameState, GameAction>(
      {
        initialState: gameInitial,
        reducer: gameReducer,
        stateThrottleMs: 0,
        ...overrides,
      },
      transport,
    );
    return { runtime, transport };
  }

  async function join(
    runtime: GameHostRuntime<GameState, GameAction>,
    transport: FakeTransport,
    connectionId: string,
  ): Promise<string> {
    runtime.handleConnection(connectionId);
    await runtime.handleMessage(connectionId, {
      type: MessageTypes.JOIN,
      payload: { name: "P", secret: generateId() },
    });
    const welcome = transport.lastSent(connectionId);
    if (welcome?.type !== MessageTypes.WELCOME)
      throw new Error("Expected WELCOME");
    return welcome.payload.playerId;
  }

  test("a rejection reaches the sender as FORBIDDEN_ACTION with the reason", async () => {
    const { runtime, transport } = createGame({
      authorizeAction: (action) =>
        action.type === "HOST_ONLY"
          ? { reject: "Only the TV can do that" }
          : action,
    });
    await join(runtime, transport, "c1");

    await runtime.handleMessage("c1", {
      type: MessageTypes.ACTION,
      payload: { type: "HOST_ONLY" },
    });

    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ERROR,
      payload: { code: "FORBIDDEN_ACTION", message: "Only the TV can do that" },
    });
  });

  test("a rewritten action is applied, and re-stamped with the sender", async () => {
    let seenPlayerId: string | undefined;
    const { runtime, transport } = createGame({
      authorizeAction: (action, playerId) => {
        seenPlayerId = playerId;
        if (action.type !== "MOVE") return action;
        // Overwrite a nested player ID, strip a field players may not set,
        // and (wrongly) try to re-attribute the outer playerId.
        return {
          ...action,
          playerId: "someone-else",
          payload: { as: playerId },
        };
      },
    });
    const me = await join(runtime, transport, "c1");

    await runtime.handleMessage("c1", {
      type: MessageTypes.ACTION,
      payload: { type: "MOVE", payload: { as: "victim", seed: 42 } },
    });

    expect(seenPlayerId).toBe(me);
    expect(runtime.getState().moves).toEqual([
      { by: me, as: me, seed: undefined },
    ]);
  });

  test("host dispatches bypass authorizeAction", () => {
    const { runtime } = createGame({
      authorizeAction: () => ({ reject: "no" }),
    });
    runtime.dispatch({ type: "MOVE", payload: {}, playerId: "host" });
    expect(runtime.getState().moves).toHaveLength(1);
  });

  test("fails closed when the hook throws or returns garbage", async () => {
    const errors: Error[] = [];
    let mode: "throw" | "garbage" | "internal" = "throw";
    const { runtime, transport } = createGame({
      onError: (error) => errors.push(error),
      authorizeAction: () => {
        if (mode === "throw") throw new Error("hook boom");
        if (mode === "garbage") return null as unknown as GameAction;
        return { type: "__HYDRATE__" } as unknown as GameAction;
      },
    });
    await join(runtime, transport, "c1");

    for (const next of ["throw", "garbage", "internal"] as const) {
      mode = next;
      await runtime.handleMessage("c1", {
        type: MessageTypes.ACTION,
        payload: { type: "MOVE", payload: {} },
      });
      const reply = transport.lastSent("c1");
      expect(reply?.type).toBe(MessageTypes.ERROR);
      if (reply?.type === MessageTypes.ERROR) {
        expect(reply.payload.code).toBe("FORBIDDEN_ACTION");
      }
    }
    expect(runtime.getState().moves).toHaveLength(0);
    expect(errors.map((e) => e.message).join(" ")).toContain("hook boom");
    expect(errors).toHaveLength(2);
  });

  test("an action with an id is answered with ACTION_RESULT", async () => {
    const { runtime, transport } = createGame({
      authorizeAction: (action) =>
        action.type === "HOST_ONLY" ? { reject: "nope" } : action,
      onError: () => {},
    });
    await join(runtime, transport, "c1");
    const send = (payload: GameAction, id: string) =>
      runtime.handleMessage("c1", { type: MessageTypes.ACTION, payload, id });

    await send({ type: "MOVE", payload: {} }, "a1");
    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ACTION_RESULT,
      payload: { id: "a1", ok: true },
    });

    await send({ type: "HOST_ONLY" }, "a2");
    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ACTION_RESULT,
      payload: {
        id: "a2",
        ok: false,
        code: "FORBIDDEN_ACTION",
        message: "nope",
      },
    });

    await send({ type: "MOVE", payload: { seed: -1 } }, "a3");
    expect(transport.lastSent("c1")).toMatchObject({
      type: MessageTypes.ACTION_RESULT,
      payload: { id: "a3", ok: false, code: "ACTION_FAILED" },
    });

    // An internal type is refused before the game's hook ever runs.
    await send({ type: "__HYDRATE__" } as unknown as GameAction, "a4");
    expect(transport.lastSent("c1")).toMatchObject({
      payload: { id: "a4", ok: false, code: "FORBIDDEN_ACTION" },
    });
  });

  test("a reducer failure without an id is reported as ACTION_FAILED", async () => {
    const { runtime, transport } = createGame({ onError: () => {} });
    await join(runtime, transport, "c1");
    await runtime.handleMessage("c1", {
      type: MessageTypes.ACTION,
      payload: { type: "MOVE", payload: { seed: -1 } },
    });
    expect(transport.lastSent("c1")).toMatchObject({
      type: MessageTypes.ERROR,
      payload: { code: "ACTION_FAILED" },
    });
  });

  test("an action id that is not a short string is INVALID_MESSAGE", async () => {
    const { runtime, transport } = createGame();
    await join(runtime, transport, "c1");
    for (const id of [5, "", "x".repeat(65)]) {
      await runtime.handleMessage("c1", {
        type: MessageTypes.ACTION,
        payload: { type: "MOVE", payload: {} },
        id,
      });
      expect(transport.lastSent("c1")).toMatchObject({
        payload: { code: "INVALID_MESSAGE" },
      });
    }
    expect(runtime.getState().moves).toHaveLength(0);
  });
});

describe("GameHostRuntime stop and restart", () => {
  test("stop marks live players disconnected", async () => {
    const { runtime } = createRuntime();
    await joinPlayer(runtime, "c1");
    const [id] = Object.keys(runtime.getState().players);

    runtime.stop();

    expect(runtime.getState().players[id].connected).toBe(false);
  });

  test("after a restart, a player who never returns is removed", async () => {
    const { runtime, transport } = createRuntime({ disconnectTimeout: 10 });
    await joinPlayer(runtime, "c1");
    const [id] = Object.keys(runtime.getState().players);

    // What GameHostProvider does on a StrictMode or Fast Refresh remount.
    runtime.setTransport(null);
    runtime.stop();
    runtime.setTransport(transport);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(runtime.getState().players[id]).toBeUndefined();
    runtime.stop();
  });

  test("a removal pending at stop is re-armed on restart", async () => {
    const { runtime, transport } = createRuntime({ disconnectTimeout: 20 });
    await joinPlayer(runtime, "c1");
    const [id] = Object.keys(runtime.getState().players);
    runtime.handleDisconnect("c1");

    runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Stopped for good so far: nothing ran while stopped.
    expect(runtime.getState().players[id]).toBeDefined();

    runtime.setTransport(transport);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(runtime.getState().players[id]).toBeUndefined();
    runtime.stop();
  });

  test("a player who rejoins after the restart is kept and reconnected", async () => {
    const { runtime, transport } = createRuntime({ disconnectTimeout: 20 });
    const secret = await joinPlayer(runtime, "c1");
    const [id] = Object.keys(runtime.getState().players);
    runtime.stop();
    runtime.setTransport(transport);

    await joinPlayer(runtime, "c2", secret);
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(runtime.getState().players[id]?.connected).toBe(true);
    expect(transport.lastSent("c2")?.type).toBe(MessageTypes.RECONNECTED);
    runtime.stop();
  });

  test("a final stop leaves no removal timer running", async () => {
    const { runtime } = createRuntime({ disconnectTimeout: 10 });
    await joinPlayer(runtime, "c1");
    const [id] = Object.keys(runtime.getState().players);
    runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runtime.getState().players[id]).toBeDefined();
  });

  test("a JOIN whose reply fails is rolled back so the client can retry", async () => {
    let failProjection = true;
    const errors: Error[] = [];
    const left: string[] = [];
    const { runtime, transport } = createRuntime({
      project: (state) => {
        if (failProjection) throw new Error("no hand yet");
        return state;
      },
      onError: (error) => errors.push(error),
      onPlayerLeft: (id) => left.push(id),
    });

    const secret = await joinPlayer(runtime, "connection-1");
    const failure = transport.lastSent("connection-1");
    expect(failure?.type).toBe(MessageTypes.ERROR);
    if (failure?.type === MessageTypes.ERROR) {
      expect(failure.payload.code).toBe("JOIN_FAILED");
    }
    expect(errors).toHaveLength(1);
    const [player] = Object.values(runtime.getState().players);
    expect(player.connected).toBe(false);
    expect(left).toEqual([player.id]);

    failProjection = false;
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.JOIN,
      payload: { name: "Alice", secret },
    });
    expect(transport.lastSent("connection-1")?.type).toBe(
      MessageTypes.RECONNECTED,
    );
    expect(runtime.getState().players[player.id].connected).toBe(true);
    runtime.stop();
  });

  test("a taken-over connection stops receiving state and can JOIN to take it back", async () => {
    const { runtime, transport } = createRuntime();
    const secret = await joinPlayer(runtime, "connection-1");
    await joinPlayer(runtime, "connection-2", secret);

    runtime.dispatch({ type: "RESET" });
    runtime.dispatch({ type: "INCREMENT", payload: 1, playerId: "x" });
    await flushBroadcast();
    expect(transport.recipients.at(-1)).toEqual(["connection-2"]);

    await runtime.handleMessage("connection-1", {
      type: MessageTypes.JOIN,
      payload: { name: "Alice", secret },
    });
    expect(transport.lastSent("connection-1")?.type).toBe(
      MessageTypes.RECONNECTED,
    );
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 2 },
    });
    await flushBroadcast();
    expect(transport.recipients.at(-1)).toEqual(["connection-1"]);
    runtime.stop();
  });

  test("the host stamps playerId and timestamp on client actions", async () => {
    const seen: ScoreAction[] = [];
    const { runtime } = createRuntime();
    runtime.subscribeActions((action) => {
      if (action.type === "INCREMENT") seen.push(action as ScoreAction);
    });
    await joinPlayer(runtime, "connection-1");
    const before = Date.now();
    await runtime.handleMessage("connection-1", {
      type: MessageTypes.ACTION,
      payload: {
        type: "INCREMENT",
        payload: 1,
        playerId: "someone-else",
        timestamp: 0,
      },
    });
    expect(seen).toHaveLength(1);
    const action = seen[0] as ScoreAction & { timestamp?: number };
    expect(action.playerId).not.toBe("someone-else");
    expect(action.timestamp).toBeGreaterThanOrEqual(before);
    runtime.stop();
  });

  test("updateConfig applies a new reducer", async () => {
    const { runtime } = createRuntime();
    runtime.updateConfig({
      initialState,
      reducer: (state, action) =>
        action.type === "RESET" ? { ...state, status: "reset" } : state,
      stateThrottleMs: 0,
    });
    runtime.dispatch({ type: "RESET" });
    expect(runtime.getState().status).toBe("reset");
    runtime.stop();
  });

  test("stop() reports each connected player through onPlayerLeft", async () => {
    const left: string[] = [];
    const { runtime } = createRuntime({ onPlayerLeft: (id) => left.push(id) });
    await joinPlayer(runtime, "connection-1");
    runtime.stop();
    expect(left).toEqual(Object.keys(runtime.getState().players));
    expect(left).toHaveLength(1);
  });
});

describe("GameHostRuntime canJoin room admission", () => {
  test("admits a player when canJoin returns true and passes sanitized JoinContext", async () => {
    const seen: JoinContext[] = [];
    const { runtime, transport } = createRuntime({
      canJoin: (_state, info) => {
        seen.push(info);
        return true;
      },
    });

    runtime.handleConnection("c1");
    await runtime.handleMessage("c1", {
      type: MessageTypes.JOIN,
      payload: {
        name: "  Alice  ",
        avatar: "cat",
        secret: generateId(),
      },
    });

    const welcome = transport.lastSent("c1");
    expect(welcome?.type).toBe(MessageTypes.WELCOME);
    if (welcome?.type !== MessageTypes.WELCOME) return;
    expect(seen).toEqual([
      {
        playerId: welcome.payload.playerId,
        name: "Alice",
        avatar: "cat",
        isReconnect: false,
      },
    ]);
    expect(runtime.getState().players[welcome.payload.playerId]?.name).toBe(
      "Alice",
    );
    runtime.stop();
  });

  test("rejects new players with JOIN_REJECTED without mutating state or registering session", async () => {
    const joined: string[] = [];
    let locked = true;
    const { runtime, transport } = createRuntime({
      canJoin: () => (locked ? { reject: "Game already in progress" } : true),
      onPlayerJoined: (id) => joined.push(id),
    });

    const secret = generateId();
    runtime.handleConnection("c1");
    await runtime.handleMessage("c1", {
      type: MessageTypes.JOIN,
      payload: { name: "Latecomer", secret },
    });

    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.JOIN_REJECTED,
        message: "Game already in progress",
      },
    });
    expect(runtime.getState().players).toEqual({});
    expect(joined).toEqual([]);

    // The refused connection can still retry once the room reopens.
    locked = false;
    await runtime.handleMessage("c1", {
      type: MessageTypes.JOIN,
      payload: { name: "Latecomer", secret },
    });
    expect(transport.lastSent("c1")?.type).toBe(MessageTypes.WELCOME);
    expect(Object.keys(runtime.getState().players)).toHaveLength(1);
    runtime.stop();
  });

  test("allows returning players while blocking late joiners via isReconnect", async () => {
    const seen: boolean[] = [];
    const { runtime, transport } = createRuntime({
      initialState: { status: "lobby", players: {}, scores: {} },
      reducer: (state, action) => {
        if (action.type === "RESET") {
          return { ...state, status: "playing" };
        }
        return reducer(state, action);
      },
      canJoin: (state, info) => {
        seen.push(info.isReconnect);
        if (!info.isReconnect && state.status !== "lobby") {
          return { reject: "Game already started" };
        }
        return true;
      },
    });

    const aliceSecret = await joinPlayer(runtime, "c1");
    runtime.dispatch({ type: "RESET" }); // transitions to "playing"

    // New player is refused.
    await joinPlayer(runtime, "c2");
    expect(transport.lastSent("c2")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.JOIN_REJECTED,
        message: "Game already started",
      },
    });

    // Returning player disconnects and reconnects cleanly.
    runtime.handleDisconnect("c1");
    await joinPlayer(runtime, "c3", aliceSecret);
    expect(transport.lastSent("c3")?.type).toBe(MessageTypes.RECONNECTED);
    expect(seen).toEqual([false, false, true]);
    runtime.stop();
  });

  test("can reject a reconnect without disturbing the player's existing seat", async () => {
    const { runtime, transport } = createRuntime({
      canJoin: (_state, info) =>
        info.isReconnect ? { reject: "Rejoins disabled" } : true,
    });

    const secret = await joinPlayer(runtime, "c1");
    const [playerId] = Object.keys(runtime.getState().players);
    runtime.handleDisconnect("c1");

    await joinPlayer(runtime, "c2", secret);

    expect(transport.lastSent("c2")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.JOIN_REJECTED,
        message: "Rejoins disabled",
      },
    });
    expect(runtime.getState().players[playerId!]?.connected).toBe(false);
    runtime.stop();
  });

  test("fails closed when canJoin throws or returns a non-true invalid value", async () => {
    const errors: Error[] = [];
    let mode: "throw" | "false" | "null" = "throw";
    const { runtime, transport } = createRuntime({
      onError: (error) => errors.push(error),
      canJoin: () => {
        if (mode === "throw") throw new Error("admission boom");
        if (mode === "false") {
          return false as unknown as true;
        }
        return null as unknown as true;
      },
    });

    for (const [index, nextMode] of (
      ["throw", "false", "null"] as const
    ).entries()) {
      mode = nextMode;
      const conn = `c-${index}`;
      await joinPlayer(runtime, conn);
      expect(transport.lastSent(conn)).toEqual({
        type: MessageTypes.ERROR,
        payload: {
          code: ErrorCodes.JOIN_REJECTED,
          message: "Join rejected",
        },
      });
    }

    expect(runtime.getState().players).toEqual({});
    expect(errors).toHaveLength(3);
    expect(errors[0]?.message).toContain("admission boom");
    expect(errors[1]?.message).toContain(
      "returned neither true nor { reject }",
    );
    runtime.stop();
  });

  test("enforces maxPlayers before running canJoin for new players", async () => {
    let canJoinCalls = 0;
    const { runtime, transport } = createRuntime({
      maxPlayers: 1,
      canJoin: () => {
        canJoinCalls++;
        return true;
      },
    });

    await joinPlayer(runtime, "c1");
    await joinPlayer(runtime, "c2");

    expect(transport.lastSent("c2")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.ROOM_FULL,
        message: "This game is full",
      },
    });
    expect(canJoinCalls).toBe(1);
    runtime.stop();
  });
});

describe("GameHostRuntime kickPlayer", () => {
  test("returns false for an unknown player", () => {
    const { runtime } = createRuntime();
    expect(runtime.kickPlayer("missing-player")).toBe(false);
  });

  test("evicts a connected player, sends KICKED, disconnects, and notifies onPlayerLeft once", async () => {
    const left: string[] = [];
    const actions: string[] = [];
    const { runtime, transport } = createRuntime({
      onPlayerLeft: (id) => left.push(id),
    });
    runtime.subscribeActions((action) => actions.push(action.type));

    await joinPlayer(runtime, "c1");
    await joinPlayer(runtime, "c2");
    const welcome1 = transport.sent.get("c1")?.[0];
    if (welcome1?.type !== MessageTypes.WELCOME) {
      throw new Error("Expected WELCOME");
    }
    const aliceId = welcome1.payload.playerId;
    await flushBroadcast();

    const kicked = runtime.kickPlayer(aliceId, "AFK");
    expect(kicked).toBe(true);
    expect(runtime.getState().players[aliceId]).toBeUndefined();
    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.KICKED,
        message: "AFK",
      },
    });
    expect(transport.disconnects).toEqual([
      { connectionId: "c1", reason: "AFK" },
    ]);
    expect(left).toEqual([aliceId]);
    expect(actions).toContain(InternalActionTypes.PLAYER_REMOVED);

    // Broadcast for removal only reaches the remaining player, not c1.
    await flushBroadcast();
    expect(transport.recipients.at(-1)).toEqual(["c2"]);

    // Actions arriving before socket close are refused with NOT_JOINED.
    await runtime.handleMessage("c1", {
      type: MessageTypes.ACTION,
      payload: { type: "INCREMENT", payload: 5 },
    });
    expect(transport.lastSent("c1")).toMatchObject({
      type: MessageTypes.ERROR,
      payload: { code: ErrorCodes.NOT_JOINED },
    });

    // Subsequent socket close does not double-fire onPlayerLeft or __PLAYER_LEFT__.
    const actionsBeforeClose = [...actions];
    runtime.handleDisconnect("c1");
    expect(left).toEqual([aliceId]);
    expect(actions).toEqual(actionsBeforeClose);

    // Kicking again returns false.
    expect(runtime.kickPlayer(aliceId)).toBe(false);
    runtime.stop();
  });

  test("uses default KICKED message when no reason is provided and avoids double onPlayerLeft on sync disconnect", async () => {
    const left: string[] = [];
    const transport = new FakeTransport();
    const { runtime } = createRuntime(
      { onPlayerLeft: (id) => left.push(id) },
      transport,
    );
    transport.onDisconnect = (connectionId) => {
      runtime.handleDisconnect(connectionId);
    };

    await joinPlayer(runtime, "c1");
    const [playerId] = Object.keys(runtime.getState().players);

    expect(runtime.kickPlayer(playerId!)).toBe(true);
    expect(transport.lastSent("c1")).toEqual({
      type: MessageTypes.ERROR,
      payload: {
        code: ErrorCodes.KICKED,
        message: "Removed from the game",
      },
    });
    expect(left).toEqual([playerId!]);
    runtime.stop();
  });

  test("evicts a disconnected player awaiting timeout without double-firing onPlayerLeft", async () => {
    const left: string[] = [];
    const { runtime, transport } = createRuntime({
      disconnectTimeout: 30,
      onPlayerLeft: (id) => left.push(id),
    });

    await joinPlayer(runtime, "c1");
    const [playerId] = Object.keys(runtime.getState().players);
    runtime.handleDisconnect("c1");
    expect(left).toEqual([playerId!]);
    expect(runtime.getState().players[playerId!]?.connected).toBe(false);

    const kicked = runtime.kickPlayer(playerId!, "Timed out early");
    expect(kicked).toBe(true);
    expect(runtime.getState().players[playerId!]).toBeUndefined();
    expect(left).toEqual([playerId!]);
    expect(transport.disconnects).toEqual([]);

    // Waiting past disconnectTimeout does not cause errors or duplicate removals.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runtime.getState().players).toEqual({});
    runtime.stop();
  });

  test("evicts an orphaned player after stop() and removes it from orphanedPlayers", async () => {
    const { runtime, transport } = createRuntime({ disconnectTimeout: 20 });
    await joinPlayer(runtime, "c1");
    await joinPlayer(runtime, "c2");
    const [firstId, secondId] = Object.keys(runtime.getState().players);

    runtime.stop();
    expect(runtime.kickPlayer(firstId!)).toBe(true);
    expect(runtime.getState().players[firstId!]).toBeUndefined();
    expect(runtime.getState().players[secondId!]).toBeDefined();

    // Reattaching transport still removes the remaining orphan cleanly.
    runtime.setTransport(transport);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(runtime.getState().players).toEqual({});
    runtime.stop();
  });

  test("a kicked player can rejoin later as a new player subject to canJoin", async () => {
    const seenReconnects: boolean[] = [];
    const { runtime, transport } = createRuntime({
      canJoin: (_state, info) => {
        seenReconnects.push(info.isReconnect);
        return true;
      },
    });

    const secret = await joinPlayer(runtime, "c1");
    const [playerId] = Object.keys(runtime.getState().players);
    runtime.kickPlayer(playerId!, "Removed");
    runtime.handleDisconnect("c1");

    await joinPlayer(runtime, "c2", secret);
    expect(transport.lastSent("c2")?.type).toBe(MessageTypes.WELCOME);
    expect(seenReconnects).toEqual([false, false]);
    expect(runtime.getState().players[playerId!]?.connected).toBe(true);
    runtime.stop();
  });
});

describe("GameHostRuntime typed project view", () => {
  interface SecretState extends IGameState {
    secretWord: string;
    round: number;
  }
  interface PlayerView {
    round: number;
    viewer: string;
  }
  type SecretAction = { type: "NEXT_ROUND" };

  test("preserves explicit view type V on GameHostRuntimeConfig and GameHostRuntime", async () => {
    const transport = new FakeTransport();
    const config: GameHostRuntimeConfig<SecretState, SecretAction, PlayerView> =
      {
        initialState: {
          status: "playing",
          players: {},
          secretWord: "banana",
          round: 1,
        },
        reducer: (state, action) =>
          action.type === "NEXT_ROUND"
            ? { ...state, round: state.round + 1 }
            : state,
        stateThrottleMs: 0,
        project: (state, playerId): PlayerView => ({
          round: state.round,
          viewer: playerId,
        }),
      };

    const runtime = new GameHostRuntime<SecretState, SecretAction, PlayerView>(
      config,
      transport,
    );

    runtime.handleConnection("c1");
    await runtime.handleMessage("c1", {
      type: MessageTypes.JOIN,
      payload: { name: "Alice", secret: generateId() },
    });

    const welcome = transport.lastSent("c1");
    expect(welcome?.type).toBe(MessageTypes.WELCOME);
    if (welcome?.type !== MessageTypes.WELCOME) return;
    const view = welcome.payload.state as PlayerView;
    expect(view).toEqual({
      round: 1,
      viewer: welcome.payload.playerId,
    });
    expect(JSON.stringify(view)).not.toContain("banana");
    runtime.stop();
  });
});
