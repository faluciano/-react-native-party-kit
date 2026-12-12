import { describe, expect, test } from "bun:test";
import {
  DEFAULT_DISCONNECT_TIMEOUT,
  InternalActionTypes,
  type IPlayer,
} from "@couch-kit/core";
import {
  HostSessionManager,
  type SessionTimerScheduler,
} from "../src/session-manager";

interface TestState {
  status: string;
  players: Record<string, IPlayer>;
}

class FakeScheduler implements SessionTimerScheduler<number> {
  readonly tasks = new Map<number, { callback: () => void; delayMs: number }>();
  private nextId = 1;

  setTimeout(callback: () => void, delayMs: number): number {
    const id = this.nextId;
    this.nextId++;
    this.tasks.set(id, { callback, delayMs });
    return id;
  }

  clearTimeout(timer: number): void {
    this.tasks.delete(timer);
  }

  run(timer: number): void {
    const task = this.tasks.get(timer);
    if (!task) return;
    this.tasks.delete(timer);
    task.callback();
  }
}

function createPlayer(id: string, connected = true): IPlayer {
  return {
    id,
    name: "Alice",
    isHost: false,
    connected,
  };
}

function createManager(scheduler = new FakeScheduler()) {
  return {
    scheduler,
    manager: new HostSessionManager<number>({
      scheduler,
      derivePlayerId: async (secret) => `hashed-${secret}`,
    }),
  };
}

describe("runtime HostSessionManager", () => {
  test("derives a stable player ID for the same secret", async () => {
    const { manager } = createManager();
    const secret = "secret-a";

    const first = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    const second = await manager.handleJoin<TestState>(
      "socket-2",
      { name: "Alice", secret },
      {},
    );

    expect(first.playerId).toBe(`hashed-${secret}`);
    expect(second.playerId).toBe(first.playerId);
    expect(manager.getPlayerIdForSocket("socket-2")).toBe(first.playerId);
    expect(manager.getSocketIdForSecret(secret)).toBe("socket-2");
  });

  test("returns PLAYER_RECONNECTED for an existing player and treats old sockets as stale", async () => {
    const { manager } = createManager();
    const secret = "secret-a";
    const joined = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );

    const reconnected = await manager.handleJoin<TestState>(
      "socket-2",
      { name: "Alicia", avatar: "cat", secret },
      { [joined.playerId]: createPlayer(joined.playerId, false) },
    );
    const staleDisconnect = manager.handleDisconnect<TestState>("socket-1");

    expect(reconnected.playerId).toBe(joined.playerId);
    expect(reconnected.isReconnect).toBe(true);
    // The rejoining JOIN's name and avatar ride along, so a rename sticks.
    expect(reconnected.action).toEqual({
      type: InternalActionTypes.PLAYER_RECONNECTED,
      payload: { playerId: joined.playerId, name: "Alicia", avatar: "cat" },
    });
    expect(staleDisconnect).toEqual({
      kind: "stale",
      playerId: joined.playerId,
      secret,
    });
    expect(manager.getPlayerIdForSocket("socket-1")).toBeUndefined();
    expect(manager.getPlayerIdForSocket("socket-2")).toBe(joined.playerId);
  });

  test("a secret built from another player's public ID does not resolve to that player", async () => {
    // Player IDs are public: they key `state.players`, which every client
    // receives. A secret that starts with a victim's ID must not reconnect as
    // the victim (the old legacy derivation was `secret.slice(0, 16)`).
    const manager = new HostSessionManager<number>({
      scheduler: new FakeScheduler(),
    });
    const victimSecret = "0123456789abcdef0123456789abcdef";
    const victim = await manager.handleJoin<TestState>(
      "socket-victim",
      { name: "Victim", secret: victimSecret },
      {},
    );
    const players = { [victim.playerId]: createPlayer(victim.playerId) };

    const attacker = await manager.handleJoin<TestState>(
      "socket-attacker",
      { name: "Mallory", secret: `${victim.playerId}0000000000000000` },
      players,
    );

    expect(attacker.playerId).not.toBe(victim.playerId);
    expect(attacker.isReconnect).toBe(false);
    expect(attacker.action.type).toBe(InternalActionTypes.PLAYER_JOINED);
    expect(manager.getPlayerIdForSocket("socket-victim")).toBe(victim.playerId);
  });

  test("classifies reconnects against latest players after async ID derivation", async () => {
    const secret = "secret-a";
    const playerId = `hashed-${secret}`;
    let resolveDerivation: (playerId: string) => void = () => {};
    let latestPlayers: TestState["players"] = {
      [playerId]: createPlayer(playerId, false),
    };
    const manager = new HostSessionManager<number>({
      scheduler: new FakeScheduler(),
      derivePlayerId: () =>
        new Promise((resolve) => {
          resolveDerivation = resolve;
        }),
    });

    const join = manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      () => latestPlayers,
    );
    latestPlayers = {};
    resolveDerivation(playerId);
    const result = await join;

    expect(result.isReconnect).toBe(false);
    expect(result.action).toEqual({
      type: InternalActionTypes.PLAYER_JOINED,
      payload: { id: playerId, name: "Alice", avatar: undefined },
    });
  });

  test("schedules PLAYER_REMOVED after the default five-minute disconnect timeout", async () => {
    const { manager, scheduler } = createManager();
    const secret = "secret-a";
    const joined = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    const disconnect = manager.handleDisconnect<TestState>("socket-1");
    const removed: string[] = [];

    expect(disconnect.kind).toBe("left");
    if (disconnect.kind !== "left") return;

    manager.scheduleRemoval(
      disconnect.playerId,
      disconnect.secret,
      (playerId) => {
        removed.push(playerId);
      },
    );

    expect(scheduler.tasks.size).toBe(1);
    const [timer, task] = Array.from(scheduler.tasks.entries())[0];
    expect(task.delayMs).toBe(DEFAULT_DISCONNECT_TIMEOUT);

    scheduler.run(timer);

    expect(removed).toEqual([joined.playerId]);
    expect(manager.getSocketIdForSecret(secret)).toBeUndefined();
  });

  test("cancels pending removal when the player reconnects before timeout", async () => {
    const { manager, scheduler } = createManager();
    const secret = "secret-a";
    const joined = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    const disconnect = manager.handleDisconnect<TestState>("socket-1");
    const removed: string[] = [];

    expect(disconnect.kind).toBe("left");
    if (disconnect.kind !== "left") return;

    manager.scheduleRemoval(
      disconnect.playerId,
      disconnect.secret,
      (playerId) => {
        removed.push(playerId);
      },
    );
    await manager.handleJoin<TestState>(
      "socket-2",
      { name: "Alice", secret },
      { [joined.playerId]: createPlayer(joined.playerId, false) },
    );

    expect(scheduler.tasks.size).toBe(0);
    expect(removed).toEqual([]);
    expect(manager.getSocketIdForSecret(secret)).toBe("socket-2");
  });

  test("abandons a connection and removes its active session mapping", async () => {
    const { manager } = createManager();
    const secret = "secret-a";
    await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );

    manager.abandonConnection("socket-1");

    expect(manager.getPlayerIdForSocket("socket-1")).toBeUndefined();
    expect(manager.getSocketIdForSecret(secret)).toBeUndefined();
  });

  test("removePlayer clears active and superseded sockets for a connected player", async () => {
    const { manager } = createManager();
    const secret = "secret-a";
    const first = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    await manager.handleJoin<TestState>(
      "socket-2",
      { name: "Alice", secret },
      { [first.playerId]: createPlayer(first.playerId, true) },
    );

    const removed = manager.removePlayer(first.playerId);

    expect(removed).toEqual({ connectionId: "socket-2" });
    expect(manager.getPlayerIdForSocket("socket-1")).toBeUndefined();
    expect(manager.getPlayerIdForSocket("socket-2")).toBeUndefined();
    expect(manager.getSocketIdForSecret(secret)).toBeUndefined();
    expect(manager.handleDisconnect<TestState>("socket-1")).toEqual({
      kind: "unknown",
    });
    expect(manager.handleDisconnect<TestState>("socket-2")).toEqual({
      kind: "unknown",
    });
  });

  test("removePlayer cancels pending removal timers and clears secret mappings", async () => {
    const { manager, scheduler } = createManager();
    const secret = "secret-a";
    const joined = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    const disconnect = manager.handleDisconnect<TestState>("socket-1");
    expect(disconnect.kind).toBe("left");
    if (disconnect.kind !== "left") return;

    const removedCallbacks: string[] = [];
    manager.scheduleRemoval(
      disconnect.playerId,
      disconnect.secret,
      (playerId) => {
        removedCallbacks.push(playerId);
      },
    );
    expect(manager.hasPendingRemoval(joined.playerId)).toBe(true);

    const result = manager.removePlayer(joined.playerId);

    expect(result).toEqual({ connectionId: undefined });
    expect(manager.hasPendingRemoval(joined.playerId)).toBe(false);
    expect(scheduler.tasks.size).toBe(0);
    expect(manager.getSocketIdForSecret(secret)).toBeUndefined();
    expect(removedCallbacks).toEqual([]);
  });

  test("removePlayer clears a known orphaned secret and ignores unknown players", async () => {
    const { manager } = createManager();
    const secret = "secret-a";
    const joined = await manager.handleJoin<TestState>(
      "socket-1",
      { name: "Alice", secret },
      {},
    );
    manager.handleDisconnect<TestState>("socket-1");

    expect(manager.getSocketIdForSecret(secret)).toBe("socket-1");
    expect(manager.removePlayer(joined.playerId, secret)).toEqual({
      connectionId: undefined,
    });
    expect(manager.getSocketIdForSecret(secret)).toBeUndefined();
    expect(manager.removePlayer("nonexistent")).toEqual({
      connectionId: undefined,
    });
  });
});
