import { describe, expect, mock, test } from "bun:test";
import {
  ErrorCodes,
  MessageTypes,
  generateId,
  type HostMessage,
  type IGameState,
} from "@couch-kit/core";
import {
  DEFAULT_MAX_PLAYERS,
  GameHostRuntime,
  MAX_ECHOED_ACTION_CHARS,
  MAX_ECHOED_ACTIONS_TOTAL_CHARS,
  type GameHostRuntimeConfig,
  type GameRuntimeTransport,
} from "../src/runtime";

interface CountState extends IGameState {
  count: number;
}
type CountAction = { type: "BUMP"; playerId?: string; junk?: string };

const initialState: CountState = { status: "playing", players: {}, count: 0 };
const reducer = (state: CountState, action: CountAction): CountState =>
  action.type === "BUMP" ? { ...state, count: state.count + 1 } : state;

class FakeTransport implements GameRuntimeTransport {
  readonly sent = new Map<string, HostMessage[]>();
  readonly broadcasts: HostMessage[] = [];
  send(connectionId: string, message: HostMessage): void {
    this.sent.set(connectionId, [
      ...(this.sent.get(connectionId) ?? []),
      message,
    ]);
  }
  broadcast(message: HostMessage): void {
    this.broadcasts.push(message);
  }
  last(connectionId: string): HostMessage | undefined {
    return this.sent.get(connectionId)?.at(-1);
  }
}

function createRuntime(
  overrides: Partial<GameHostRuntimeConfig<CountState, CountAction>> = {},
) {
  const transport = new FakeTransport();
  const runtime = new GameHostRuntime<CountState, CountAction>(
    {
      initialState,
      reducer,
      stateThrottleMs: 0,
      disconnectTimeout: 60_000,
      ...overrides,
    },
    transport,
  );
  return { runtime, transport };
}

async function join(
  runtime: GameHostRuntime<CountState, CountAction>,
  connectionId: string,
  secret = generateId(),
) {
  runtime.handleConnection(connectionId);
  await runtime.handleMessage(connectionId, {
    type: MessageTypes.JOIN,
    payload: { name: connectionId, secret },
  });
  return secret;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/** The actions echoed in a STATE_UPDATE, always as a list. */
function echoed(message: HostMessage | undefined): unknown[] {
  if (message?.type !== MessageTypes.STATE_UPDATE) return [];
  const { action } = message.payload as { action?: unknown };
  if (action === undefined) return [];
  return Array.isArray(action) ? action : [action];
}

describe("maxPlayers", () => {
  test("refuses a new player once the game is full", async () => {
    const { runtime, transport } = createRuntime({ maxPlayers: 2 });
    await join(runtime, "a");
    await join(runtime, "b");
    await join(runtime, "c");

    const refusal = transport.last("c");
    expect(refusal).toEqual({
      type: MessageTypes.ERROR,
      payload: { code: ErrorCodes.ROOM_FULL, message: "This game is full" },
    });
    expect(Object.keys(runtime.getState().players)).toHaveLength(2);

    // The refused connection never joined: its actions are not accepted.
    await runtime.handleMessage("c", {
      type: MessageTypes.ACTION,
      payload: { type: "BUMP" },
    });
    expect(runtime.getState().count).toBe(0);
    runtime.stop();
  });

  test("always lets a player who is already in the game back in", async () => {
    const { runtime, transport } = createRuntime({ maxPlayers: 2 });
    const secret = await join(runtime, "a");
    await join(runtime, "b");

    // A disconnected player still holds their seat...
    runtime.handleDisconnect("a");
    await join(runtime, "c");
    expect(transport.last("c")?.type).toBe(MessageTypes.ERROR);

    // ...and gets it back.
    await join(runtime, "a2", secret);
    expect(transport.last("a2")?.type).toBe(MessageTypes.RECONNECTED);
    runtime.stop();
  });

  test("a refused connection may try again once a seat frees up", async () => {
    const { runtime, transport } = createRuntime({
      maxPlayers: 1,
      disconnectTimeout: 1,
    });
    await join(runtime, "a");
    const secret = await join(runtime, "b");
    expect(transport.last("b")?.type).toBe(MessageTypes.ERROR);

    runtime.handleDisconnect("a");
    await flush();
    await runtime.handleMessage("b", {
      type: MessageTypes.JOIN,
      payload: { name: "b", secret },
    });
    expect(transport.last("b")?.type).toBe(MessageTypes.WELCOME);
    runtime.stop();
  });

  test("defaults to a cap that bounds the state", async () => {
    const { runtime, transport } = createRuntime();
    for (let i = 0; i < DEFAULT_MAX_PLAYERS + 3; i++) {
      await join(runtime, `c${i}`);
    }
    expect(Object.keys(runtime.getState().players)).toHaveLength(
      DEFAULT_MAX_PLAYERS,
    );
    expect(transport.last(`c${DEFAULT_MAX_PLAYERS}`)?.type).toBe(
      MessageTypes.ERROR,
    );
    runtime.stop();
  });
});

describe("actions echoed in a state update", () => {
  test("an oversized action is applied but not echoed", async () => {
    const { runtime, transport } = createRuntime();
    await join(runtime, "a");
    await runtime.handleMessage("a", {
      type: MessageTypes.ACTION,
      payload: { type: "BUMP", junk: "x".repeat(MAX_ECHOED_ACTION_CHARS) },
    });
    await runtime.handleMessage("a", {
      type: MessageTypes.ACTION,
      payload: { type: "BUMP" },
    });
    await flush();

    expect(runtime.getState().count).toBe(2);
    const actions = echoed(transport.broadcasts.at(-1));
    expect(actions).toHaveLength(1);
    expect((actions[0] as CountAction).junk).toBeUndefined();
    runtime.stop();
  });

  test("the echo for one update is bounded in total", async () => {
    const { runtime, transport } = createRuntime();
    await join(runtime, "a");
    const junk = "x".repeat(MAX_ECHOED_ACTION_CHARS - 200);
    for (let i = 0; i < 20; i++) {
      await runtime.handleMessage("a", {
        type: MessageTypes.ACTION,
        payload: { type: "BUMP", junk },
      });
    }
    await flush();

    expect(runtime.getState().count).toBe(20);
    const total = JSON.stringify(echoed(transport.broadcasts.at(-1))).length;
    expect(total).toBeLessThanOrEqual(MAX_ECHOED_ACTIONS_TOTAL_CHARS + 100);
    expect(total).toBeGreaterThan(MAX_ECHOED_ACTIONS_TOTAL_CHARS / 2);
    runtime.stop();
  });
});

describe("debug logging", () => {
  test("never prints a player's session secret", async () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = mock((...args: unknown[]) => {
      lines.push(args.map((arg) => JSON.stringify(arg)).join(" "));
    });
    try {
      const { runtime } = createRuntime({ debug: true });
      const secret = await join(runtime, "a");
      // A malformed JOIN is logged too, and may still carry a secret.
      await runtime.handleMessage("a", {
        type: MessageTypes.JOIN,
        payload: { name: 7, secret },
      });
      runtime.stop();

      const output = lines.join("\n");
      expect(output).toContain("[redacted]");
      expect(output).not.toContain(secret);
    } finally {
      console.log = original;
    }
  });
});
