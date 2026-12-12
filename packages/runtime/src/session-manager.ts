import {
  DEFAULT_DISCONNECT_TIMEOUT,
  InternalActionTypes,
  derivePlayerId,
  type IGameState,
  type InternalAction,
} from "@couch-kit/core";

export interface SessionTimerScheduler<TTimer> {
  setTimeout(callback: () => void, delayMs: number): TTimer;
  clearTimeout(timer: TTimer): void;
}

const defaultSessionTimerScheduler: SessionTimerScheduler<
  ReturnType<typeof setTimeout>
> = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (timer) => clearTimeout(timer),
};

export interface JoinSessionPayload {
  name: string;
  avatar?: string;
  secret: string;
}

export interface HostSessionManagerOptions<TTimer> {
  disconnectTimeout?: number;
  getDisconnectTimeout?: () => number;
  scheduler?: SessionTimerScheduler<TTimer>;
  derivePlayerId?: (secret: string) => Promise<string>;
}

export type JoinSessionResult<S extends IGameState> = {
  playerId: string;
  socketId: string;
  secret: string;
  isReconnect: boolean;
  action: InternalAction<S>;
};

export type DisconnectSessionResult<S extends IGameState> =
  | { kind: "unknown" }
  | { kind: "stale"; playerId: string; secret: string }
  | {
      kind: "left";
      playerId: string;
      secret: string;
      action: InternalAction<S>;
    };

type PlayersSource<S extends IGameState> = S["players"] | (() => S["players"]);

/**
 * Tracks transport-neutral player sessions by secret and connection ID,
 * including reconnects and delayed cleanup of disconnected players.
 */
export class HostSessionManager<TTimer = ReturnType<typeof setTimeout>> {
  private readonly sessions = new Map<string, string>();
  private readonly reverseMap = new Map<string, string>();
  private readonly cleanupTimers = new Map<
    string,
    { timer: TTimer; secret: string }
  >();
  private readonly socketIdToPlayerId = new Map<string, string>();
  private readonly scheduler: SessionTimerScheduler<TTimer>;
  private readonly getDisconnectTimeout: () => number;
  private readonly derivePlayerIdFn: (secret: string) => Promise<string>;

  constructor(options: HostSessionManagerOptions<TTimer> = {}) {
    this.scheduler =
      options.scheduler ??
      (defaultSessionTimerScheduler as unknown as SessionTimerScheduler<TTimer>);
    this.getDisconnectTimeout =
      options.getDisconnectTimeout ??
      (() => options.disconnectTimeout ?? DEFAULT_DISCONNECT_TIMEOUT);
    this.derivePlayerIdFn = options.derivePlayerId ?? derivePlayerId;
  }

  /**
   * Derives the public player ID for a secret without touching session state.
   *
   * Split from {@link HostSessionManager.registerJoin} so a caller can check
   * that the connection is still alive after the (asynchronous) hash and before
   * anything is recorded — a join for a socket that already closed must not
   * displace the player's live session or cancel their pending removal.
   */
  derivePlayerIdFor(secret: string): Promise<string> {
    return this.derivePlayerIdFn(secret);
  }

  async handleJoin<S extends IGameState>(
    socketId: string,
    payload: JoinSessionPayload,
    playersSource: PlayersSource<S>,
  ): Promise<JoinSessionResult<S>> {
    const hashedId = await this.derivePlayerIdFn(payload.secret);
    return this.registerJoin<S>(socketId, payload, hashedId, playersSource);
  }

  /**
   * Records a join whose player ID was already derived with
   * {@link HostSessionManager.derivePlayerIdFor}. Synchronous, so the session
   * maps and the removal timer change atomically with the caller's own checks.
   */
  registerJoin<S extends IGameState>(
    socketId: string,
    payload: JoinSessionPayload,
    hashedId: string,
    playersSource: PlayersSource<S>,
  ): JoinSessionResult<S> {
    const players =
      typeof playersSource === "function" ? playersSource() : playersSource;
    // The hashed ID is the only identity a secret maps to. There is deliberately
    // no fallback to another derivation: player IDs are public (they key
    // `state.players`), so any fallback computable from the secret lets a
    // client pick a secret that resolves to someone else's ID.
    const playerId = hashedId;

    this.socketIdToPlayerId.set(socketId, playerId);
    this.sessions.set(payload.secret, socketId);
    this.reverseMap.set(socketId, payload.secret);
    this.cancelRemoval(playerId);

    const isReconnect = !!players[playerId];
    const action = isReconnect
      ? ({
          type: InternalActionTypes.PLAYER_RECONNECTED,
          payload: { playerId, name: payload.name, avatar: payload.avatar },
        } as InternalAction<S>)
      : ({
          type: InternalActionTypes.PLAYER_JOINED,
          payload: { id: playerId, name: payload.name, avatar: payload.avatar },
        } as InternalAction<S>);

    return {
      playerId,
      socketId,
      secret: payload.secret,
      isReconnect,
      action,
    };
  }

  handleDisconnect<S extends IGameState>(
    socketId: string,
  ): DisconnectSessionResult<S> {
    const playerId = this.socketIdToPlayerId.get(socketId);
    this.socketIdToPlayerId.delete(socketId);

    const secret = this.reverseMap.get(socketId);
    this.reverseMap.delete(socketId);

    if (!playerId || !secret) return { kind: "unknown" };

    if (this.sessions.get(secret) !== socketId) {
      return { kind: "stale", playerId, secret };
    }

    return {
      kind: "left",
      playerId,
      secret,
      action: {
        type: InternalActionTypes.PLAYER_LEFT,
        payload: { playerId },
      } as InternalAction<S>,
    };
  }

  scheduleRemoval(
    playerId: string,
    secret: string,
    onRemove: (playerId: string) => void,
  ): void {
    this.cancelRemoval(playerId);
    const timer = this.scheduler.setTimeout(() => {
      this.cleanupTimers.delete(playerId);
      this.sessions.delete(secret);
      onRemove(playerId);
    }, this.getDisconnectTimeout());

    this.cleanupTimers.set(playerId, { timer, secret });
  }

  cancelRemoval(playerId: string): void {
    const existing = this.cleanupTimers.get(playerId);
    if (existing) {
      this.scheduler.clearTimeout(existing.timer);
      this.cleanupTimers.delete(playerId);
    }
  }

  /**
   * Cancels every pending removal and returns what was pending, so a caller
   * that is pausing (not ending) can schedule them again later.
   */
  clearRemovalTimers(): { playerId: string; secret: string }[] {
    const pending: { playerId: string; secret: string }[] = [];
    for (const [playerId, { timer, secret }] of this.cleanupTimers) {
      this.scheduler.clearTimeout(timer);
      pending.push({ playerId, secret });
    }
    this.cleanupTimers.clear();
    return pending;
  }

  getPlayerIdForSocket(socketId: string): string | undefined {
    const secret = this.reverseMap.get(socketId);
    if (!secret || this.sessions.get(secret) !== socketId) {
      return undefined;
    }
    return this.socketIdToPlayerId.get(socketId);
  }

  abandonConnection(socketId: string): void {
    const secret = this.reverseMap.get(socketId);
    this.socketIdToPlayerId.delete(socketId);
    this.reverseMap.delete(socketId);

    if (secret && this.sessions.get(secret) === socketId) {
      this.sessions.delete(secret);
    }
  }

  /**
   * Permanently removes a player's session mappings and cancels any pending
   * disconnect removal timer. Returns the player's active connection ID if
   * they were currently connected.
   */
  removePlayer(
    playerId: string,
    knownSecret?: string,
  ): { connectionId?: string } {
    const pending = this.cleanupTimers.get(playerId);
    if (pending) {
      this.scheduler.clearTimeout(pending.timer);
      this.cleanupTimers.delete(playerId);
      this.sessions.delete(pending.secret);
    }
    if (knownSecret !== undefined) {
      this.sessions.delete(knownSecret);
    }

    let connectionId: string | undefined;
    for (const [socketId, mappedPlayerId] of this.socketIdToPlayerId) {
      if (mappedPlayerId !== playerId) continue;
      const secret = this.reverseMap.get(socketId);
      if (secret && this.sessions.get(secret) === socketId) {
        connectionId = socketId;
        this.sessions.delete(secret);
      }
      this.socketIdToPlayerId.delete(socketId);
      this.reverseMap.delete(socketId);
    }

    return { connectionId };
  }

  getSocketIdForSecret(secret: string): string | undefined {
    return this.sessions.get(secret);
  }

  hasPendingRemoval(playerId: string): boolean {
    return this.cleanupTimers.has(playerId);
  }
}
