import {
  DEFAULT_DISCONNECT_TIMEOUT,
  ErrorCodes,
  InternalActionTypes,
  MessageTypes,
  createGameReducer,
  isInternalActionType,
  isValidSecret,
  type GameReducer,
  type HostMessage,
  type IAction,
  type IGameState,
  type InternalAction,
} from "@couch-kit/core";
import {
  authorizeClientAction,
  isActionRejection,
  type AuthorizeAction,
} from "./action-authorization.js";
import {
  BroadcastScheduler,
  DEFAULT_STATE_THROTTLE_MS,
  createStateUpdateMessage,
} from "./broadcast-scheduler.js";
import {
  isValidClientMessage,
  sanitizePlayerAvatar,
  sanitizePlayerName,
} from "./message-validation.js";
import { ActionRateLimiter } from "./rate-limiter.js";
import {
  HostSessionManager,
  type JoinSessionPayload,
} from "./session-manager.js";

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Most client actions kept for the next `STATE_UPDATE`. A transport that is
 * detached for a while must not grow the queue without bound; the newest
 * actions are the ones a debug log wants.
 */
const MAX_QUEUED_ACTIONS = 64;

/**
 * Largest action (as JSON, in characters) echoed to the other players in a
 * `STATE_UPDATE`, and the most echoed per update in total. The echo is a
 * convenience for logs and animations; the state is what matters. Without a
 * bound, a player could pad an action so that the update carrying it exceeds
 * a relay's frame limit and is dropped for everyone.
 */
export const MAX_ECHOED_ACTION_CHARS = 2 * 1024;
export const MAX_ECHOED_ACTIONS_TOTAL_CHARS = 16 * 1024;

/**
 * Default cap on players in a game, connected or waiting out their
 * disconnect timeout. See {@link GameHostRuntimeConfig.maxPlayers}.
 */
export const DEFAULT_MAX_PLAYERS = 32;

/** One connection's share of a {@link GameRuntimeTransport.sendMany} delivery. */
export interface AddressedMessage {
  connectionId: string;
  message: HostMessage;
}

/** Minimal message-delivery surface required by the authoritative runtime. */
export interface GameRuntimeTransport {
  send(connectionId: string, message: HostMessage): void;
  /**
   * Delivers one message to every player.
   *
   * @param recipients - The connections that have completed a JOIN. A
   *   transport that addresses sockets itself (the LAN WebSocket server) should
   *   send to these only: a socket that connected but never joined has not
   *   identified itself and has no business receiving game state. A transport
   *   that can only fan out to everyone (a relay room broadcast) may ignore it.
   */
  broadcast(message: HostMessage, recipients: ReadonlySet<string>): void;
  /**
   * Delivers a batch of per-connection messages, for transports that can carry
   * them in one frame.
   *
   * Optional: the runtime falls back to a {@link GameRuntimeTransport.send} per
   * entry, which is what a plain LAN WebSocket transport wants anyway. It earns
   * its keep on the relay, where each frame the display sends is separately
   * billed and rate-limited, so a projected state update costs one message
   * rather than one per player.
   */
  sendMany?(entries: readonly AddressedMessage[]): void;
  /**
   * Closes a client connection from the host side (for example, after
   * {@link GameHostRuntime.kickPlayer}).
   *
   * Optional: transports that cannot directly close an individual client
   * socket may omit it; the runtime still sends `KICKED`, detaches the
   * connection from state updates, and rejects further actions from it.
   */
  disconnect?(connectionId: string, reason?: string): void;
}

/** Context passed to {@link CanJoin} when evaluating an incoming `JOIN`. */
export interface JoinContext {
  playerId: string;
  name: string;
  avatar?: string;
  isReconnect: boolean;
}

/**
 * A game's rule for admitting or refusing a player's `JOIN`.
 *
 * Runs after secret validation and `maxPlayers`, with the player's derived
 * `playerId`, sanitized `name`/`avatar`, and whether they already have a seat
 * in `state.players` (`isReconnect`). Return `true` to admit the player, or
 * `{ reject: reason }` to refuse them with `ErrorCodes.JOIN_REJECTED`.
 *
 * Fails closed: a hook that throws or returns anything other than `true`
 * refuses the join and reports through `onError`.
 */
export type CanJoin<S extends IGameState> = (
  state: S,
  info: JoinContext,
) => true | { reject: string };

/**
 * Receives every action the runtime reduces: host dispatches, player actions
 * (stamped with the sender's `playerId`), and the internal lifecycle actions
 * the runtime generates itself (`__PLAYER_JOINED__` and friends).
 */
export type RuntimeActionListener<S extends IGameState, A extends IAction> = (
  action: A | InternalAction<S>,
) => void;

/** Configuration shared by every authoritative Couch Kit host transport. */
export interface GameHostRuntimeConfig<
  S extends IGameState,
  A extends IAction,
  V = unknown,
> {
  initialState: S;
  reducer: GameReducer<S, A>;
  /**
   * Narrows the authoritative state to what one player is allowed to see.
   *
   * Without it, every player receives the whole state and any hiding is left to
   * the client — which makes hidden information a convention rather than a
   * rule. With it, the data a player must not see never reaches their device:
   * the runtime sends each connection its own projection instead of one shared
   * broadcast.
   *
   * Omit for games with no hidden information; state is broadcast as before.
   *
   * The projection is what clients receive, so their state type is the *view*,
   * not `S`. A client cannot run the game reducer over a partial view, so
   * `useGameClient` must be used without a `reducer` (no optimistic updates)
   * when a projection is configured.
   *
   * @param state - Current authoritative state.
   * @param playerId - Player the projection is for.
   */
  project?: (state: S, playerId: string) => V;
  /**
   * The game's rule for player actions: return the action to apply (possibly
   * rewritten) or `{ reject: reason }`. See {@link AuthorizeAction}.
   *
   * Without it, any action type a player sends reaches the reducer, stamped
   * with their `playerId` — so host-only actions and player IDs nested inside a
   * payload are the reducer's to police.
   */
  authorizeAction?: AuthorizeAction<S, A>;
  /**
   * The game's rule for admitting or refusing a player's `JOIN`. See
   * {@link CanJoin}.
   *
   * Without it, any valid `JOIN` within `maxPlayers` is admitted.
   */
  canJoin?: CanJoin<S>;
  debug?: boolean;
  /** Timeout before a disconnected player is permanently removed. */
  disconnectTimeout?: number;
  /**
   * Most players the game holds, counting disconnected players still inside
   * their `disconnectTimeout`. A JOIN from a new player beyond it is refused
   * with `ROOM_FULL`; a returning player always gets back in. Default
   * {@link DEFAULT_MAX_PLAYERS}. Each player is part of every broadcast, so
   * without a cap anyone who can reach the host could grow the state until
   * updates stop fitting in a frame.
   */
  maxPlayers?: number;
  /** Minimum interval between full-state broadcasts. */
  stateThrottleMs?: number;
  onPlayerJoined?: (playerId: string, name: string) => void;
  onPlayerLeft?: (playerId: string) => void;
  /**
   * Called when a joined player's controller reports that it finished
   * preloading assets (`ASSETS_LOADED`). It may fire more than once for a
   * player: a controller reports again after each reconnect.
   */
  onPlayerAssetsLoaded?: (playerId: string) => void;
  onError?: (error: Error) => void;
}

/**
 * Owns the canonical game state and protocol lifecycle independently of React
 * Native, WebSockets, or any future WebRTC transport.
 */
export class GameHostRuntime<
  S extends IGameState,
  A extends IAction,
  V = unknown,
> {
  private config: GameHostRuntimeConfig<S, A, V>;
  private reducer: GameReducer<S, A | InternalAction<S>>;
  private state: S;
  private transport: GameRuntimeTransport | null;
  private readonly listeners = new Set<() => void>();
  private readonly actionListeners = new Set<RuntimeActionListener<S, A>>();
  private readonly sessionManager: HostSessionManager;
  private readonly rateLimiter = new ActionRateLimiter();
  private readonly broadcastScheduler: BroadcastScheduler;
  private readonly activeConnections = new Map<string, number>();
  private readonly joinedConnections = new Set<string>();
  private readonly pendingJoins = new Set<string>();
  private actionQueue: unknown[] = [];
  private actionQueueChars = 0;
  /**
   * What each connection of a projected game was last sent, as JSON. A change
   * to one player's hand re-projects everyone, but most views come out the
   * same; those are not sent again. Emptied whenever a connection may have
   * missed something (see {@link GameHostRuntime.resendState}).
   */
  private readonly lastSentViews = new Map<
    string,
    { view: unknown; json: string | undefined }
  >();
  /**
   * Players who were connected, or waiting to be removed, when the runtime
   * stopped. Their removal is scheduled again when a transport is attached, so
   * a restart (React StrictMode, Fast Refresh, a provider remount) does not
   * leave them in the game forever, and a final stop leaves no timers behind.
   */
  private orphanedPlayers: { playerId: string; secret: string }[] = [];
  private stateDirty = false;
  private nextConnectionGeneration = 1;

  constructor(
    config: GameHostRuntimeConfig<S, A, V>,
    transport: GameRuntimeTransport | null = null,
  ) {
    this.config = config;
    this.state = config.initialState;
    this.reducer = createGameReducer(config.reducer);
    this.transport = transport;
    this.sessionManager = new HostSessionManager({
      getDisconnectTimeout: () =>
        this.config.disconnectTimeout ?? DEFAULT_DISCONNECT_TIMEOUT,
    });
    this.broadcastScheduler = new BroadcastScheduler({
      stateThrottleMs: config.stateThrottleMs ?? DEFAULT_STATE_THROTTLE_MS,
    });
  }

  /** Returns the current canonical state snapshot. */
  readonly getState = (): S => this.state;

  /** Subscribes to canonical state changes. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Subscribes to every action the runtime reduces, whatever its source and
   * whether or not it changed state — the complete input log, in order.
   * Replaying it through `createGameReducer(reducer)` from the state at
   * subscription time reproduces the canonical state; `useActionRecorder`
   * builds recordings from it.
   */
  readonly subscribeActions = (
    listener: RuntimeActionListener<S, A>,
  ): (() => void) => {
    this.actionListeners.add(listener);
    return () => {
      this.actionListeners.delete(listener);
    };
  };

  /** Replaces the active message transport without resetting game state. */
  setTransport(transport: GameRuntimeTransport | null): void {
    this.transport = transport;
    // Nothing is known about what a different transport delivered.
    this.lastSentViews.clear();
    if (!transport) return;
    this.rearmOrphanedRemovals();
    if (this.stateDirty) {
      this.broadcastScheduler.schedule(this.broadcastState);
    }
  }

  /**
   * Schedules a state update to every joined connection, as though the state
   * had just changed. For a transport that may have lost updates — a relay
   * connection that dropped and came back — so players do not wait for the
   * next real change to catch up.
   */
  resendState(): void {
    this.lastSentViews.clear();
    this.stateDirty = true;
    this.broadcastScheduler.schedule(this.broadcastState);
  }

  /**
   * Updates callbacks, the reducer and timing options while preserving state.
   * `initialState` is only read by the constructor and is ignored here.
   */
  updateConfig(config: GameHostRuntimeConfig<S, A, V>): void {
    // A new reducer reference (Fast Refresh, or one that closes over props)
    // takes effect for the next action instead of being silently dropped.
    if (config.reducer !== this.config.reducer) {
      this.reducer = createGameReducer(config.reducer);
    }
    this.config = config;
    this.broadcastScheduler.setStateThrottleMs(
      config.stateThrottleMs ?? DEFAULT_STATE_THROTTLE_MS,
    );
  }

  /** Dispatches a trusted action originating from the host display. */
  readonly dispatch = (action: A): void => {
    this.applyAction(action);
  };

  /**
   * Removes a player from the game immediately.
   *
   * If the player has an active connection, sends an `ERROR` with
   * {@link ErrorCodes.KICKED}, detaches them from state broadcasts, asks the
   * transport to close their connection, and invokes `onPlayerLeft`. Any
   * pending disconnect removal timer is cancelled, and `__PLAYER_REMOVED__` is
   * dispatched immediately.
   *
   * @returns `true` if the player was in `state.players` and removed, `false` otherwise.
   */
  readonly kickPlayer = (playerId: string, reason?: string): boolean => {
    if (!this.state.players[playerId]) return false;

    let orphanedSecret: string | undefined;
    if (this.orphanedPlayers.length > 0) {
      const remaining: { playerId: string; secret: string }[] = [];
      for (const entry of this.orphanedPlayers) {
        if (entry.playerId === playerId) {
          orphanedSecret = entry.secret;
        } else {
          remaining.push(entry);
        }
      }
      this.orphanedPlayers = remaining;
    }

    const { connectionId } = this.sessionManager.removePlayer(
      playerId,
      orphanedSecret,
    );

    if (connectionId !== undefined) {
      this.send(connectionId, {
        type: MessageTypes.ERROR,
        payload: {
          code: ErrorCodes.KICKED,
          message: reason ?? "Removed from the game",
        },
      });
      this.joinedConnections.delete(connectionId);
      this.lastSentViews.delete(connectionId);
    }

    this.applyAction({
      type: InternalActionTypes.PLAYER_REMOVED,
      payload: { playerId },
    } as InternalAction<S>);

    if (connectionId !== undefined) {
      this.transport?.disconnect?.(connectionId, reason);
      this.notifyPlayerLeft(playerId);
    }

    return true;
  };

  /** Records a newly opened transport connection for optional debug logging. */
  handleConnection(connectionId: string): void {
    this.activeConnections.set(connectionId, this.nextConnectionGeneration++);
    this.log(`[GameRuntime] Client connected: ${connectionId}`);
  }

  /** Validates and processes one parsed client protocol message. */
  async handleMessage(
    connectionId: string,
    rawMessage: unknown,
  ): Promise<void> {
    const connectionGeneration = this.activeConnections.get(connectionId);
    if (connectionGeneration === undefined) {
      this.log(
        `[GameRuntime] Ignoring message from inactive connection: ${connectionId}`,
      );
      return;
    }

    // Every message counts, not just actions: pings, malformed frames and
    // forbidden actions each cost a reply too. Only the first message over the
    // limit is answered. Replying to each would let a flooding client make the
    // host send as fast as it receives — and over the relay, those replies
    // count against the display's own budget, whose overrun closes the room.
    const rate = this.rateLimiter.record(connectionId);
    if (!rate.allowed) {
      this.log(`[GameRuntime] Rate limited ${connectionId}`);
      if (rate.firstRejection) {
        this.send(connectionId, {
          type: MessageTypes.ERROR,
          payload: {
            code: "RATE_LIMITED",
            message: "Too many messages, slow down",
          },
        });
      }
      return;
    }

    if (!isValidClientMessage(rawMessage)) {
      this.log(
        `[GameRuntime] Invalid message from ${connectionId}:`,
        redactSecret(rawMessage),
      );
      this.send(connectionId, {
        type: MessageTypes.ERROR,
        payload: {
          code: "INVALID_MESSAGE",
          message: "Malformed message",
        },
      });
      return;
    }

    const message = rawMessage;
    if (this.config.debug) {
      this.log(
        `[GameRuntime] Msg from ${connectionId}:`,
        redactSecret(message),
      );
    }

    switch (message.type) {
      case MessageTypes.JOIN: {
        const { secret } = message.payload;

        if (!secret || typeof secret !== "string" || !isValidSecret(secret)) {
          this.send(connectionId, {
            type: MessageTypes.ERROR,
            payload: {
              code: "INVALID_SECRET",
              message: "Invalid or missing session secret",
            },
          });
          return;
        }

        if (
          this.joinedConnections.has(connectionId) ||
          this.pendingJoins.has(connectionId)
        ) {
          this.send(connectionId, {
            type: MessageTypes.ERROR,
            payload: {
              code: "ALREADY_JOINED",
              message: "This connection has already joined the game",
            },
          });
          return;
        }

        this.pendingJoins.add(connectionId);
        let registered = false;
        try {
          const joinPayload: JoinSessionPayload = {
            name: sanitizePlayerName(message.payload.name),
            avatar: sanitizePlayerAvatar(message.payload.avatar),
            secret,
          };
          const hashedId = await this.sessionManager.derivePlayerIdFor(secret);

          // The socket closed while the ID was being derived. Nothing has been
          // recorded yet, so the player's previous session and any pending
          // removal are left exactly as they were.
          if (
            this.activeConnections.get(connectionId) !== connectionGeneration
          ) {
            return;
          }

          const isExistingPlayer = Boolean(this.state.players[hashedId]);

          // A new player, and the game is full. Players who left but may still
          // come back count: their seats are what keeps the state bounded.
          const maxPlayers = this.config.maxPlayers ?? DEFAULT_MAX_PLAYERS;
          if (
            !isExistingPlayer &&
            Object.keys(this.state.players).length >= maxPlayers
          ) {
            this.send(connectionId, {
              type: MessageTypes.ERROR,
              payload: {
                code: ErrorCodes.ROOM_FULL,
                message: "This game is full",
              },
            });
            return;
          }

          const admission = this.evaluateCanJoin({
            playerId: hashedId,
            name: joinPayload.name,
            ...(joinPayload.avatar !== undefined
              ? { avatar: joinPayload.avatar }
              : {}),
            isReconnect: isExistingPlayer,
          });
          if (admission !== true) {
            this.send(connectionId, {
              type: MessageTypes.ERROR,
              payload: {
                code: ErrorCodes.JOIN_REJECTED,
                message: admission.reject,
              },
            });
            return;
          }

          // Another socket holding this secret (a second tab, or a phone
          // whose old socket has not timed out yet) is taken over: it stops
          // receiving state, and may JOIN again to take the session back.
          const previousConnection =
            this.sessionManager.getSocketIdForSecret(secret);
          if (
            previousConnection !== undefined &&
            previousConnection !== connectionId
          ) {
            this.joinedConnections.delete(previousConnection);
            this.lastSentViews.delete(previousConnection);
          }

          const { playerId, isReconnect, action } =
            this.sessionManager.registerJoin<S>(
              connectionId,
              joinPayload,
              hashedId,
              this.state.players,
            );
          registered = true;

          this.applyAction(action);
          this.joinedConnections.add(connectionId);
          this.invokeLifecycleCallback(
            "onPlayerJoined",
            this.config.onPlayerJoined
              ? () => {
                  this.config.onPlayerJoined?.(playerId, joinPayload.name);
                }
              : undefined,
          );

          if (isReconnect) {
            this.send(connectionId, {
              type: MessageTypes.RECONNECTED,
              payload: {
                playerId,
                state: this.welcomeView(connectionId, playerId),
              },
            });
          } else {
            this.send(connectionId, {
              type: MessageTypes.WELCOME,
              payload: {
                playerId,
                state: this.welcomeView(connectionId, playerId),
                serverTime: Date.now(),
              },
            });
          }
        } catch (error) {
          const cause = toError(error);
          this.notifyError(
            new Error(`Join failed: ${cause.message}`, { cause }),
          );
          // The join was recorded before the reply failed (a `project` that
          // throws for the new player, say). Undo it as a disconnect would, so
          // the client's retry is a reconnect rather than ALREADY_JOINED.
          if (registered) this.releaseConnection(connectionId);
          this.send(connectionId, {
            type: MessageTypes.ERROR,
            payload: {
              code: "JOIN_FAILED",
              message: "Failed to process join request",
            },
          });
        } finally {
          this.pendingJoins.delete(connectionId);
        }
        break;
      }

      case MessageTypes.ACTION: {
        const actionPayload = message.payload as A;
        const actionId = message.id;
        // Refusals go back as an ACTION_RESULT when the client asked for one
        // (it sent an id), and as an ERROR otherwise, as they always have.
        const refuse = (code: string, reason: string): void => {
          this.log(
            `[GameRuntime] Rejected action from ${connectionId} (${code}):`,
            actionPayload.type,
          );
          this.send(
            connectionId,
            actionId === undefined
              ? {
                  type: MessageTypes.ERROR,
                  payload: { code, message: reason },
                }
              : {
                  type: MessageTypes.ACTION_RESULT,
                  payload: { id: actionId, ok: false, code, message: reason },
                },
          );
        };

        const playerId = this.sessionManager.getPlayerIdForSocket(connectionId);
        const authorization = authorizeClientAction(
          actionPayload.type,
          playerId,
        );
        if (authorization.kind === "reject") {
          refuse(authorization.code, authorization.message);
          return;
        }

        // `playerId` and `timestamp` are set by the host: a client must not
        // be able to act as someone else, or backdate an action to win a race.
        const stamped = {
          ...actionPayload,
          playerId: authorization.playerId,
          timestamp: Date.now(),
        } as A;
        const action = this.authorizeGameAction(
          stamped,
          authorization.playerId,
        );
        if (isActionRejection(action)) {
          refuse(ErrorCodes.FORBIDDEN_ACTION, action.reject);
          return;
        }

        const outcome = this.applyAction(action);
        if (outcome === "failed") {
          refuse(
            ErrorCodes.ACTION_FAILED,
            "The host could not apply this action",
          );
          return;
        }
        if (actionId !== undefined) {
          this.send(connectionId, {
            type: MessageTypes.ACTION_RESULT,
            payload: { id: actionId, ok: true },
          });
        }
        // Only actions that changed state ride along with the next update: a
        // no-op schedules no broadcast, so queueing it would grow the queue
        // until some unrelated change flushed the lot. Projected games never
        // attach actions (see broadcastState), so nothing is queued for them.
        if (outcome === "changed" && !this.config.project) {
          this.queueActionEcho(action);
        }
        break;
      }

      case MessageTypes.PING:
        this.send(connectionId, {
          type: MessageTypes.PONG,
          payload: {
            id: message.payload.id,
            origTimestamp: message.payload.timestamp,
            serverTime: Date.now(),
          },
        });
        break;

      case MessageTypes.ASSETS_LOADED: {
        // Only from a connection that currently holds a session: one that
        // has not joined yet, or was taken over, speaks for nobody.
        const playerId = this.sessionManager.getPlayerIdForSocket(connectionId);
        if (!playerId) break;
        this.log(`[GameRuntime] Assets loaded for ${playerId}`);
        this.invokeLifecycleCallback(
          "onPlayerAssetsLoaded",
          this.config.onPlayerAssetsLoaded
            ? () => {
                this.config.onPlayerAssetsLoaded?.(playerId);
              }
            : undefined,
        );
        break;
      }
    }
  }

  /** Processes a transport disconnect and starts session recovery cleanup. */
  handleDisconnect(connectionId: string): void {
    this.log(`[GameRuntime] Client disconnected: ${connectionId}`);
    this.activeConnections.delete(connectionId);
    this.rateLimiter.reset(connectionId);
    this.releaseConnection(connectionId);
  }

  /**
   * Detaches a connection from its player: marks them left (unless a newer
   * connection already took the session over) and starts their removal timer.
   */
  private releaseConnection(connectionId: string): void {
    this.joinedConnections.delete(connectionId);
    this.lastSentViews.delete(connectionId);
    const result = this.sessionManager.handleDisconnect<S>(connectionId);
    if (result.kind !== "left") return;

    this.applyAction(result.action);
    this.notifyPlayerLeft(result.playerId);
    this.scheduleRemoval(result.playerId, result.secret);
  }

  private notifyPlayerLeft(playerId: string): void {
    this.invokeLifecycleCallback(
      "onPlayerLeft",
      this.config.onPlayerLeft
        ? () => {
            this.config.onPlayerLeft?.(playerId);
          }
        : undefined,
    );
  }

  /** Surfaces transport failures through the configured host callback. */
  handleError(error: Error): void {
    this.log("[GameRuntime] Transport error:", error);
    this.notifyError(error);
  }

  /**
   * Cancels runtime timers and releases transport-specific state.
   *
   * Every connection is closed as far as the runtime is concerned: their
   * players are marked disconnected now (and `onPlayerLeft` fires for each),
   * since the old transport's disconnect events will be ignored. If a transport is attached again, those players and
   * any already waiting to be removed get a fresh removal timeout, and each is
   * kept if they rejoin before it expires.
   */
  stop(): void {
    for (const connectionId of [...this.activeConnections.keys()]) {
      const result = this.sessionManager.handleDisconnect<S>(connectionId);
      if (result.kind !== "left") continue;
      this.applyAction(result.action);
      this.notifyPlayerLeft(result.playerId);
      this.orphanedPlayers.push({
        playerId: result.playerId,
        secret: result.secret,
      });
    }
    this.orphanedPlayers.push(...this.sessionManager.clearRemovalTimers());
    this.broadcastScheduler.cancel();
    this.actionQueue = [];
    this.actionQueueChars = 0;
    this.rateLimiter.clear();
    this.activeConnections.clear();
    this.joinedConnections.clear();
    this.lastSentViews.clear();
    this.pendingJoins.clear();
    this.transport = null;
  }

  /** See {@link GameHostRuntime.orphanedPlayers}. */
  private rearmOrphanedRemovals(): void {
    const orphans = this.orphanedPlayers;
    this.orphanedPlayers = [];
    for (const { playerId, secret } of orphans) {
      const player = this.state.players[playerId];
      if (!player || player.connected) continue;
      this.scheduleRemoval(playerId, secret);
    }
  }

  private scheduleRemoval(playerId: string, secret: string): void {
    this.sessionManager.scheduleRemoval(playerId, secret, (removedId) => {
      this.applyAction({
        type: InternalActionTypes.PLAYER_REMOVED,
        payload: { playerId: removedId },
      } as InternalAction<S>);
    });
  }

  /**
   * Runs the game's `canJoin`, failing closed. Throws or non-`true` return
   * values refuse the join without registering a session.
   */
  private evaluateCanJoin(info: JoinContext): true | { reject: string } {
    const canJoin = this.config.canJoin;
    if (!canJoin) return true;

    let result: unknown;
    try {
      result = canJoin(this.state, info);
    } catch (error) {
      const cause = toError(error);
      this.notifyError(
        new Error(`canJoin failed for "${info.playerId}": ${cause.message}`, {
          cause,
        }),
      );
      return { reject: "Join rejected" };
    }

    if (result === true) return true;
    if (
      typeof result === "object" &&
      result !== null &&
      typeof (result as { reject?: unknown }).reject === "string"
    ) {
      return { reject: (result as { reject: string }).reject };
    }

    this.notifyError(
      new Error(
        `canJoin returned neither true nor { reject } for "${info.playerId}"`,
      ),
    );
    return { reject: "Join rejected" };
  }

  /**
   * Runs the game's `authorizeAction`, failing closed. The result is
   * re-stamped with the sender's ID, so a hook cannot (even by mistake) make
   * one player's action count as another's.
   */
  private authorizeGameAction(
    action: A,
    playerId: string,
  ): A | { reject: string } {
    const authorize = this.config.authorizeAction;
    if (!authorize) return action;

    let result: unknown;
    try {
      result = authorize(action, playerId, this.state);
    } catch (error) {
      const cause = toError(error);
      this.notifyError(
        new Error(
          `authorizeAction failed on "${action.type}": ${cause.message}`,
          {
            cause,
          },
        ),
      );
      return { reject: "Action rejected" };
    }

    if (isActionRejection(result)) return result;
    if (
      typeof result !== "object" ||
      result === null ||
      typeof (result as { type?: unknown }).type !== "string"
    ) {
      this.notifyError(
        new Error(
          `authorizeAction returned neither an action nor { reject } for "${action.type}"`,
        ),
      );
      return { reject: "Action rejected" };
    }
    const authorized = result as A;
    if (isInternalActionType(authorized.type)) {
      return {
        reject: "Internal action types cannot be dispatched by clients",
      };
    }
    return { ...authorized, playerId } as A;
  }

  /** Reduces one action: whether it changed the state, or the reducer threw. */
  private applyAction(
    action: A | InternalAction<S>,
  ): "changed" | "unchanged" | "failed" {
    // A reducer that throws leaves the state as it was. Player actions are
    // untrusted input; a malformed payload must cost that action, not the
    // message handler (or, from a timer, an uncaught exception).
    let nextState: S;
    try {
      nextState = this.reducer(this.state, action);
    } catch (error) {
      const cause = toError(error);
      this.notifyError(
        new Error(`Reducer failed on "${action.type}": ${cause.message}`, {
          cause,
        }),
      );
      return "failed";
    }
    const changed = !Object.is(nextState, this.state);
    if (changed) this.state = nextState;

    // Before the change listeners, so a recorder sees the action ahead of any
    // re-render the new state triggers.
    for (const listener of this.actionListeners) {
      try {
        listener(action);
      } catch (error) {
        const cause = toError(error);
        this.notifyError(
          new Error(`Action listener failed: ${cause.message}`, { cause }),
        );
      }
    }

    if (!changed) return "unchanged";

    this.stateDirty = true;
    // Scheduled before the listeners run, so a listener that throws cannot
    // keep the change from reaching players.
    this.broadcastScheduler.schedule(this.broadcastState);

    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        const cause = toError(error);
        this.notifyError(
          new Error(`State listener failed: ${cause.message}`, { cause }),
        );
      }
    }

    return "changed";
  }

  /**
   * What `playerId` is allowed to see. Identity unless a projection is
   * configured, so games without hidden information are unaffected.
   */
  private viewFor(playerId: string): S | V {
    const project = this.config.project;
    return project ? project(this.state, playerId) : this.state;
  }

  /**
   * Queues a player's action to ride along with the next state update, unless
   * it is too large to be worth echoing (see {@link MAX_ECHOED_ACTION_CHARS}).
   * The action was applied either way; only the echo is skipped.
   */
  private queueActionEcho(action: A): void {
    if (this.actionQueue.length >= MAX_QUEUED_ACTIONS) return;
    let chars: number;
    try {
      chars = JSON.stringify(action)?.length ?? 0;
    } catch {
      return;
    }
    if (chars === 0 || chars > MAX_ECHOED_ACTION_CHARS) return;
    if (this.actionQueueChars + chars > MAX_ECHOED_ACTIONS_TOTAL_CHARS) return;
    this.actionQueue.push(action);
    this.actionQueueChars += chars;
  }

  /**
   * The view a joining connection is welcomed with. For a projected game it
   * is remembered as sent, so the broadcast the join itself triggers does not
   * deliver the same view a second time.
   */
  private welcomeView(connectionId: string, playerId: string): S | V {
    const view = this.viewFor(playerId);
    if (this.config.project) this.sameAsLastSent(connectionId, view);
    return view;
  }

  private readonly broadcastState = (): void => {
    const transport = this.transport;
    if (!transport) return;

    const actions = this.actionQueue;
    this.actionQueue = [];
    this.actionQueueChars = 0;
    this.stateDirty = false;

    if (!this.config.project) {
      if (this.joinedConnections.size === 0) return;
      transport.broadcast(
        createStateUpdateMessage(this.state, actions),
        this.joinedConnections,
      );
      return;
    }

    // Projected games get one message per connection rather than a broadcast:
    // a shared frame cannot carry different views. Transports that can batch
    // (see GameRuntimeTransport.sendMany) still put them on the wire as a
    // single frame; the rest fall back to N sends, bounded by players-per-room.
    //
    // No actions are attached: a player's action payload is exactly the kind
    // of thing a projection exists to hide from everyone else.
    const entries: AddressedMessage[] = [];
    for (const connectionId of this.joinedConnections) {
      const playerId = this.sessionManager.getPlayerIdForSocket(connectionId);
      if (!playerId) continue;
      // A projection that throws for one player skips that player's update
      // only. This runs from the throttle timer, so an escaped exception would
      // be uncaught and lose the update for everyone.
      let view: unknown;
      try {
        view = this.viewFor(playerId);
      } catch (error) {
        const cause = toError(error);
        this.notifyError(
          new Error(`project failed for player ${playerId}: ${cause.message}`, {
            cause,
          }),
        );
        continue;
      }
      if (this.sameAsLastSent(connectionId, view)) continue;
      entries.push({
        connectionId,
        message: createStateUpdateMessage(view, []),
      });
    }
    if (entries.length === 0) return;

    if (transport.sendMany) {
      transport.sendMany(entries);
      return;
    }
    for (const { connectionId, message } of entries) {
      this.send(connectionId, message);
    }
  };

  /**
   * Whether `view` is what this connection was last sent, recording it as
   * sent when it is not. The same object is the same view; otherwise the JSON
   * decides, since a projection usually builds a new object every time.
   */
  private sameAsLastSent(connectionId: string, view: unknown): boolean {
    const last = this.lastSentViews.get(connectionId);
    if (last && Object.is(last.view, view)) return true;

    let json: string | undefined;
    try {
      json = JSON.stringify(view);
    } catch {
      // Not serializable here; let the transport deal with it as before.
      json = undefined;
    }
    const same = last !== undefined && json !== undefined && last.json === json;
    this.lastSentViews.set(connectionId, { view, json });
    return same;
  }

  private send(connectionId: string, message: HostMessage): void {
    this.transport?.send(connectionId, message);
  }

  private invokeLifecycleCallback(
    name: string,
    callback: (() => void) | undefined,
  ): void {
    if (!callback) return;

    try {
      callback();
    } catch (error) {
      const cause = toError(error);
      this.notifyError(
        new Error(`${name} callback failed: ${cause.message}`, { cause }),
      );
    }
  }

  private notifyError(error: Error): void {
    const onError = this.config.onError;
    if (!onError) {
      console.error("[GameRuntime] Unhandled error:", error);
      return;
    }

    try {
      onError(error);
    } catch (callbackError) {
      console.error("[GameRuntime] onError callback failed:", callbackError);
    }
  }

  private log(...args: unknown[]): void {
    if (this.config.debug) {
      console.log(...args);
    }
  }
}

/** A copy of a client message that is safe to log: a JOIN's secret is the player's credential. */
function redactSecret(message: unknown): unknown {
  if (typeof message !== "object" || message === null) return message;
  const { payload } = message as { payload?: unknown };
  if (typeof payload !== "object" || payload === null) return message;
  if (!("secret" in payload)) return message;
  return { ...message, payload: { ...payload, secret: "[redacted]" } };
}
