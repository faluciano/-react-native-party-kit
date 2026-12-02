/**
 * What a hostile phone can do to a room, end to end: the real relay routing
 * core wired to the real display host, with nothing faked but the socket
 * between them. Each test is an attack that used to work.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IAction, IGameState } from "@couch-kit/core";
import { RelayRooms } from "../../../services/relay/src/rooms";
import { RelayDisplayHost, RelayError } from "../src/relay-display-host";

interface TestState extends IGameState {
  n: number;
  blob?: string;
}
type TestAction = IAction & { type: "BUMP" | "GROW" };

const reducer = (state: TestState, action: IAction): TestState => {
  if (action.type === "BUMP") return { ...state, n: state.n + 1 };
  if (action.type === "GROW") {
    return { ...state, blob: "a".repeat(Number(action.payload)) };
  }
  return state;
};

const secret = (i: number) => i.toString(16).padStart(32, "0");
const tick = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

interface Close {
  code: number;
  reason: string;
}

/** A relay and a display joined by an in-memory socket. */
function setup() {
  const rooms = new RelayRooms();
  let hostClose: Close | null = null;
  let hosts = 0;

  class LoopbackSocket {
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: Close) => void) | null = null;
    onerror: (() => void) | null = null;
    private closed = false;
    private readonly conn = {
      id: `host-${hosts++}`,
      send: (data: string) => this.onmessage?.({ data }),
      close: (code: number, reason: string) => this.end({ code, reason }),
    };

    constructor(readonly url: string) {
      queueMicrotask(() => this.onopen?.());
    }
    private end(close: Close): void {
      if (this.closed) return;
      this.closed = true;
      hostClose = close;
      rooms.handleClose(this.conn);
      this.onclose?.(close);
    }
    send(data: string): void {
      if (this.closed) return;
      const close = rooms.handleMessage(this.conn, data);
      if (close) this.end(close);
    }
    close(): void {
      if (this.closed) return;
      this.closed = true;
      rooms.handleClose(this.conn);
    }
  }
  (globalThis as { WebSocket: unknown }).WebSocket = LoopbackSocket;

  const errors: Error[] = [];
  const statuses: string[] = [];
  let roomCode = "";
  const host = new RelayDisplayHost<TestState, TestAction>({
    url: "wss://relay.test",
    initialState: { status: "lobby", players: {}, n: 0 },
    reducer,
    stateThrottleMs: 0,
    onRoomCode: (code) => (roomCode = code),
    onError: (error) => errors.push(error),
    onStatusChange: (status) => statuses.push(status),
  });

  let peers = 0;
  function player() {
    const inbox: { type: string; data?: string; code?: string }[] = [];
    let closed: Close | null = null;
    const conn = {
      id: `peer-${peers++}`,
      send: (data: string) => inbox.push(JSON.parse(data)),
      close: (code: number, reason: string) => {
        closed = { code, reason };
      },
    };
    const raw = (message: unknown) => {
      const close = rooms.handleMessage(conn, JSON.stringify(message));
      if (close) {
        closed = close;
        rooms.handleClose(conn);
      }
    };
    return {
      get closed() {
        return closed;
      },
      relayFrames: inbox,
      joinRoom: () => raw({ type: "JOIN_ROOM", roomId: roomCode }),
      game: (message: unknown) =>
        raw({ type: "DATA", roomId: roomCode, data: JSON.stringify(message) }),
      join(name: string, id: number, avatar?: string) {
        this.joinRoom();
        this.game({
          type: "JOIN",
          payload: { name, secret: secret(id), avatar },
        });
      },
      leave: () => rooms.handleClose(conn),
      /** Game messages the display sent this phone. */
      received: () =>
        inbox
          .filter((frame) => frame.type === "DATA")
          .map((frame) => JSON.parse(frame.data as string)),
    };
  }

  return {
    host,
    player,
    errors,
    statuses,
    get hostClose() {
      return hostClose;
    },
  };
}

type Player = ReturnType<ReturnType<typeof setup>["player"]>;

/** The newest state this phone was sent. */
function latestState(phone: Player): TestState | undefined {
  const withState = phone
    .received()
    .filter((message) => message.type === "STATE_UPDATE");
  return withState.at(-1)?.payload.newState;
}

let originalWebSocket: unknown;
let game: ReturnType<typeof setup>;
beforeEach(async () => {
  originalWebSocket = (globalThis as { WebSocket: unknown }).WebSocket;
  game = setup();
  await tick(10);
});
afterEach(() => {
  game.host.stop();
  (globalThis as { WebSocket: unknown }).WebSocket = originalWebSocket;
});

describe("a hostile phone in the room", () => {
  test("cannot freeze everyone's updates with oversized avatars", async () => {
    const victim = game.player();
    victim.join("Victim", 1);
    await tick();

    // 16 KiB of control characters, which JSON-escape to several bytes each:
    // three of these used to put every broadcast over the relay's frame limit.
    for (let i = 0; i < 3; i++) {
      game.player().join(`Attacker ${i}`, 100 + i, "\u0001".repeat(16_384));
    }
    await tick();
    game.host.dispatch({ type: "BUMP" });
    await tick();

    expect(latestState(victim)?.n).toBe(1);
    expect(Object.keys(game.host.getState().players)).toHaveLength(4);
    for (const joined of Object.values(game.host.getState().players)) {
      expect(joined.avatar).toBeUndefined();
    }
    expect(game.errors).toEqual([]);
  });

  test("cannot drop a state update by padding its actions", async () => {
    const victim = game.player();
    victim.join("Victim", 1);
    const attacker = game.player();
    attacker.join("Attacker", 2);
    await tick();

    // Two 135 KB actions in one throttle window: echoed to every player, they
    // used to make the update that carried them too large to deliver.
    const junk = "x".repeat(135_000);
    attacker.game({ type: "ACTION", payload: { type: "BUMP", junk } });
    attacker.game({ type: "ACTION", payload: { type: "BUMP", junk } });
    await tick();

    expect(game.host.getState().n).toBe(2);
    expect(latestState(victim)?.n).toBe(2);
    // The padding was not passed on to the other player.
    const largest = Math.max(
      ...victim.relayFrames.map((frame) => frame.data?.length ?? 0),
    );
    expect(largest).toBeLessThan(10_000);
    expect(game.errors).toEqual([]);
  });

  test("cannot end the room by making the display answer too much", async () => {
    const victim = game.player();
    victim.join("Victim", 1);
    await tick();

    // Every new connection has a fresh allowance at the display, which answers
    // each PING. Cycling connections used to push the display's replies over
    // its own relay budget, and a display over budget is closed: room over.
    for (let cycle = 0; cycle < 100 && !game.hostClose; cycle++) {
      const attacker = game.player();
      attacker.joinRoom();
      for (let i = 0; i < 60; i++) {
        attacker.game({ type: "PING", payload: { id: `p${i}`, timestamp: 1 } });
      }
      attacker.leave();
    }
    await tick();

    expect(game.hostClose).toBeNull();
    expect(game.statuses.at(-1)).toBe("open");
    expect(victim.closed).toBeNull();

    // And the room still works for the player who was there all along.
    game.host.dispatch({ type: "BUMP" });
    await tick();
    expect(latestState(victim)?.n).toBe(1);
  });
});

describe("a broadcast too large for the relay", () => {
  test("is reported once, instead of being sent and silently dropped", async () => {
    const phone = game.player();
    phone.join("Ana", 1);
    await tick();

    game.host.dispatch({ type: "GROW", payload: 300_000 });
    await tick();
    game.host.dispatch({ type: "BUMP" });
    await tick();

    expect(game.errors).toHaveLength(1);
    expect(game.errors[0]).toBeInstanceOf(RelayError);
    expect((game.errors[0] as RelayError).code).toBe("MESSAGE_TOO_LARGE");
    // Nothing oversized went out, so the relay had nothing to refuse.
    expect(phone.relayFrames.some((frame) => frame.type === "ERROR")).toBe(
      false,
    );
    expect(game.hostClose).toBeNull();

    // Once the state fits again, updates resume.
    game.host.dispatch({ type: "GROW", payload: 10 });
    await tick();
    expect(latestState(phone)?.blob).toBe("a".repeat(10));
  });
});
