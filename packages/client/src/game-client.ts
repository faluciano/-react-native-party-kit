import {
  MessageTypes,
  DEFAULT_MAX_RETRIES,
  DEFAULT_BASE_DELAY,
  DEFAULT_MAX_DELAY,
  ErrorCodes,
  generateId,
  shareStructure,
  type ActionResult,
  type HostMessage,
  type IGameState,
  type IAction,
} from "@couch-kit/core";
import {
  resolveWebSocketUrl,
  computeBackoffDelay,
  computeSteadyRetryDelay,
  shouldReconnect,
  isRecoverableClose,
  resolveSessionSecret,
  interpretHostMessage,
  DEFAULT_OPTIMISTIC_TIMEOUT,
  type HostError,
} from "./connection";
import {
  TransportReadyState,
  createWebSocketTransport,
  type ClientTransport,
  type CreateClientTransport,
} from "./transport";
import { TimeSyncTracker } from "./time-sync-core";

/** Connection status reported by {@link GameClient} and {@link useGameClient}. */
export type ClientStatus =
  "connecting" | "connected" | "disconnected" | "error";

/**
 * Immutable snapshot returned by {@link GameClient.getSnapshot}.
 *
 * Referentially stable across calls until one of its fields actually changes,
 * making it directly compatible with React's `useSyncExternalStore`.
 */
export interface GameClientSnapshot<S> {
  readonly status: ClientStatus;
  readonly state: S;
  readonly playerId: string | null;
  readonly disconnectReason: string | null;
  readonly rtt: number;
}

export interface ClientConfig<S = IGameState, A extends IAction = IAction> {
  url?: string; // Full WebSocket URL (overrides auto-detection)
  wsPort?: number; // WebSocket port (default: auto-detected as HTTP port + 2)
  /**
   * Applies actions locally for an optimistic update before the host confirms.
   *
   * **Omit it when the host projects state per player** (`project` in
   * `GameHostRuntimeConfig`): the client then holds a *view* rather than the
   * whole state, and the game reducer cannot run over a partial view. Without a
   * reducer the client simply renders what the host sends — a round trip that
   * is imperceptible for turn-based games, and the price of hidden information
   * never reaching the device.
   */
  reducer?: (state: S, action: A) => S;
  initialState: S;
  name?: string; // Player display name (default: "Player")
  avatar?: string; // Player avatar emoji (default: "\u{1F600}")
  /**
   * Connect automatically when `GameClient` is constructed (default: `true`).
   * Set to `false` to defer connecting until {@link GameClient.connect} is
   * called. Ignored by `useGameClient`, which ties connection to mount/unmount.
   */
  autoConnect?: boolean;
  /**
   * How many reconnection attempts back off exponentially (default: 5). After
   * them the client does not give up: it keeps trying every `maxDelay` or so
   * while the page is visible (see `keepRetrying`).
   */
  maxRetries?: number;
  /** Base delay (ms) for exponential backoff reconnection (default: 1000). */
  baseDelay?: number;
  /** Maximum delay (ms) cap for reconnection backoff (default: 10000). */
  maxDelay?: number;
  /**
   * Keep reconnecting after the `maxRetries` exponential attempts, at about
   * one attempt per `maxDelay`, for as long as the page is visible (default:
   * true). A TV app that takes a minute to relaunch, or a relay deploy, then
   * costs the players nothing. A hidden page stops and reconnects when it is
   * shown again (`reconnectOnResume`). Final closes (a wrong room code, a full
   * game) are never retried. `false` gives up after `maxRetries` attempts.
   */
  keepRetrying?: boolean;
  /**
   * Source of randomness for the reconnection delays (default:
   * `Math.random`). Each delay is spread below its backoff ceiling so clients
   * that dropped together do not reconnect together. For tests: `() => 1`
   * (strictly, just under 1) makes delays the full ceiling.
   */
  random?: () => number;
  /**
   * How long (ms) an optimistic update may stand without the host confirming
   * it (default: 2000). The host only broadcasts when its state changes, so an
   * action it ignores — an illegal move, a rate-limited tap, one sent while
   * offline — produces no update, and without this the client would keep
   * showing a state the host never had. When the window passes with no update
   * the client falls back to the last state the host sent. Set to `0` to
   * disable. Has no effect without a `reducer`.
   */
  optimisticTimeoutMs?: number;
  /**
   * Keep the clock in sync with the host by exchanging PING/PONG (default:
   * `true`). Powers `getServerTime()` and `rtt`. A game that uses neither can
   * turn it off: on a relay transport every ping, and the host's answer, is a
   * billed message.
   */
  timeSync?: boolean;
  onConnect?: () => void;
  onDisconnect?: () => void;
  /**
   * Called when the host rejects something this client sent (`RATE_LIMITED`,
   * `NOT_JOINED`, `FORBIDDEN_ACTION`, `INVALID_SECRET`, …).
   */
  onError?: (error: HostError) => void;
  debug?: boolean;
  /**
   * Provide a custom transport factory (e.g. a cross-network relay). When
   * omitted, the client connects over the default LAN WebSocket derived from
   * `url`/`wsPort`. Called on every (re)connect, so it must return a fresh,
   * already-connecting transport each time.
   */
  createTransport?: CreateClientTransport | undefined;
  /**
   * Identifies what `createTransport` connects to. Changing it closes the
   * current connection and opens a fresh one, with the retry budget reset.
   *
   * `createTransport` itself is read on each connect but is usually a new
   * function every render, so it cannot signal a change. With a relay, pass
   * the room code: a phone that typed a wrong code (`ROOM_NOT_FOUND`, which is
   * final) then connects as soon as the player enters the right one. To retry
   * the *same* code, call `reconnect()`.
   */
  connectionKey?: string | number | null;
  /**
   * Reconnect at once when the page becomes visible again, is restored from
   * the back/forward cache, or the browser comes back online (default:
   * `true`). A phone that slept through the reconnect attempts would otherwise
   * stay disconnected until the page was reloaded. Final closes (a room that
   * does not exist, a rejected secret) and `disconnect()` are not undone.
   */
  reconnectOnResume?: boolean;
  /**
   * Scope for the session secret when the transport does not set its own (see
   * `ClientTransport.sessionScope`). Players keep one identity per scope.
   */
  sessionScope?: string;
  /**
   * How long (ms) `sendActionWithResult` waits for the host's answer before
   * settling with `NO_RESULT` (default: 5000). Hosts older than this version
   * never answer.
   */
  actionResultTimeoutMs?: number;
  /**
   * How long (ms) a connection may take to be welcomed by the host — from
   * starting to connect until `WELCOME`/`RECONNECTED` — before it is dropped
   * and retried with the usual backoff (default: 10000). Covers a socket stuck
   * connecting to an unreachable address, and a host that never answers the
   * JOIN. Set to `0` to disable.
   */
  handshakeTimeoutMs?: number;
  /**
   * When the page resumes (see `reconnectOnResume`) with a connection that
   * still looks open, the client pings the host and drops the connection if
   * nothing arrives within this many ms (default: 5000). Mobile browsers often
   * report a socket killed during sleep or a network change as open for
   * minutes. Set to `0` to disable.
   */
  livenessTimeoutMs?: number;
}

/** Default for {@link ClientConfig.actionResultTimeoutMs}. */
export const DEFAULT_ACTION_RESULT_TIMEOUT = 5000;

/** Default for {@link ClientConfig.handshakeTimeoutMs}. */
export const DEFAULT_HANDSHAKE_TIMEOUT = 10_000;

/** Default for {@link ClientConfig.livenessTimeoutMs}. */
export const DEFAULT_LIVENESS_TIMEOUT = 5_000;

/**
 * Close code reported when the client itself abandons a connection that has
 * gone quiet (handshake or liveness timeout, a transient `JOIN_FAILED`). In the
 * application range, and recoverable: the usual backoff retries it.
 */
export const CLIENT_DROP_CLOSE_CODE = 4000;

/**
 * Codes `sendActionWithResult` settles with when the host never got to
 * answer, alongside the host's own `ErrorCodes`.
 */
export const ClientActionErrorCodes = {
  /** There was no open connection; the action was not sent. */
  NOT_CONNECTED: "NOT_CONNECTED",
  /** The connection closed before the host answered. */
  DISCONNECTED: "DISCONNECTED",
  /** No answer within `actionResultTimeoutMs`. The action may have applied. */
  NO_RESULT: "NO_RESULT",
} as const;

interface PendingActionResult {
  settle: (result: ActionResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Framework-agnostic game controller client.
 *
 * Manages the full lifecycle without any UI framework dependency: connection,
 * JOIN handshake, session recovery, optimistic updates with rollback, server
 * clock synchronization, liveness checks, and automatic reconnection with
 * exponential backoff.
 *
 * Subscribe with {@link subscribe} and read a referentially-stable snapshot via
 * {@link getSnapshot} (e.g. from Svelte, Vue, Solid, vanilla JS, or React's
 * `useSyncExternalStore`).
 *
 * `S` may be any state or projected per-player view type — it does not need to
 * extend `IGameState`.
 */
export class GameClient<S = IGameState, A extends IAction = IAction> {
  private config: ClientConfig<S, A>;
  private status: ClientStatus = "disconnected";
  private state: S;
  private playerId: string | null = null;
  private disconnectReason: string | null = null;
  private rtt = 0;
  private snapshot: GameClientSnapshot<S>;

  private readonly listeners = new Set<() => void>();
  private socket: ClientTransport | null = null;
  private lastServerState: S | null = null;
  private rollbackTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private readonly pendingResults = new Map<string, PendingActionResult>();
  private nextActionId = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private dropCurrent: (() => void) | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private livenessTimer: ReturnType<typeof setTimeout> | null = null;
  private assetsLoaded = false;
  private joinedTransport: ClientTransport | null = null;
  private resumable = false;
  private started = false;
  private resumeAttached = false;
  private readonly timeSync: TimeSyncTracker;

  constructor(config: ClientConfig<S, A>) {
    this.config = config;
    this.state = config.initialState;
    this.snapshot = {
      status: this.status,
      state: this.state,
      playerId: this.playerId,
      disconnectReason: this.disconnectReason,
      rtt: this.rtt,
    };

    this.timeSync = new TimeSyncTracker(({ rtt }) => {
      if (this.rtt !== rtt) {
        this.rtt = rtt;
        this.emit();
      }
    });

    if (config.autoConnect !== false) {
      this.connect();
    }
  }

  /**
   * Returns a memoized snapshot of `{ status, state, playerId, disconnectReason, rtt }`.
   * Only creates a new object when at least one field actually changes.
   */
  getSnapshot = (): GameClientSnapshot<S> => this.snapshot;

  /** Subscribe to snapshot changes. Returns an unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Returns the current game state or projected view. */
  getState = (): S => this.state;

  /** Returns the estimated current server timestamp (ms). */
  getServerTime = (): number => this.timeSync.getServerTime();

  /**
   * Opens a connection to the host and attaches resume listeners (when enabled).
   * Safe to call when already connecting or connected (no-op).
   */
  connect = (): void => {
    if (this.started && this.socket !== null) return;
    this.started = true;
    this.syncResumeListeners();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.openConnection();
  };

  /**
   * Manually disconnect from the host.
   * Prevents automatic reconnection.
   */
  disconnect = (): void => {
    this.closeCurrent();
    this.status = "disconnected";
    this.emit();
  };

  /**
   * Manually reconnect to the host.
   * Resets the reconnection attempt counter.
   */
  reconnect = (): void => {
    this.closeCurrent();
    this.started = true;
    this.syncResumeListeners();
    this.reconnectAttempts = 0;
    this.openConnection();
  };

  /**
   * Sends an action to the host, applying it locally first when a `reducer`
   * is configured.
   *
   * @returns `true` if the action was sent, `false` if there is no open
   *   connection. Nothing is queued, and no optimistic update is applied, for
   *   an action that was not sent. Sent actions can still be rejected by the
   *   host; those arrive through `onError`.
   */
  sendAction = (action: A): boolean => this.sendActionMessage(action);

  /**
   * Like `sendAction`, but resolves with the host's verdict on this action:
   * `{ ok: true }` once applied, or `{ ok: false, code, message }` when the
   * host refused it (the game's `authorizeAction`, a reducer that threw, rate
   * limiting) or never got to answer (`NOT_CONNECTED`, `DISCONNECTED`,
   * `NO_RESULT`). Never rejects.
   *
   * Await it to keep a button disabled until the host has answered, so a
   * double tap sends one action, and to show a refusal where it happened.
   * Refusals also reach `onError`.
   */
  sendActionWithResult = (action: A): Promise<ActionResult> => {
    const id = `a${++this.nextActionId}`;
    return new Promise<ActionResult>((resolve) => {
      const timeout =
        this.config.actionResultTimeoutMs ?? DEFAULT_ACTION_RESULT_TIMEOUT;
      const timer = setTimeout(() => {
        this.settleResult(id, {
          ok: false,
          code: ClientActionErrorCodes.NO_RESULT,
          message: "The host did not answer in time",
        });
      }, timeout);
      this.pendingResults.set(id, { settle: resolve, timer });

      if (!this.sendActionMessage(action, id)) {
        this.settleResult(id, {
          ok: false,
          code: ClientActionErrorCodes.NOT_CONNECTED,
          message: "Not connected to the host",
        });
      }
    });
  };

  /**
   * Tells the host this controller has finished preloading its assets (the
   * host's `onPlayerAssetsLoaded`). Sticky: sent now if joined, and again after
   * every later join or reconnect, so call it once — e.g. pass it to
   * `usePreload` as `onLoaded`.
   */
  reportAssetsLoaded = (): void => {
    this.assetsLoaded = true;
    const transport = this.socket;
    if (
      !transport ||
      transport !== this.joinedTransport ||
      transport.readyState !== TransportReadyState.OPEN
    ) {
      return;
    }
    try {
      transport.send(
        JSON.stringify({ type: MessageTypes.ASSETS_LOADED, payload: true }),
      );
    } catch (e) {
      if (this.config.debug)
        console.error("[GameClient] Failed to send ASSETS_LOADED:", e);
    }
  };

  /**
   * Updates client configuration (callbacks, reducer, options).
   *
   * If the connection target (`url`, `wsPort`, or `connectionKey`) changed,
   * `playerId` is cleared and the client reconnects with a fresh retry budget.
   * If retry timing (`maxRetries`, `baseDelay`, `maxDelay`) changed while
   * active, the connection is replaced with the updated retry settings.
   */
  updateConfig = (nextConfig: ClientConfig<S, A>): void => {
    const prev = this.config;
    const targetChanged =
      (prev.url ?? null) !== (nextConfig.url ?? null) ||
      (prev.wsPort ?? null) !== (nextConfig.wsPort ?? null) ||
      (prev.connectionKey ?? null) !== (nextConfig.connectionKey ?? null);

    const retryChanged =
      (prev.maxRetries ?? DEFAULT_MAX_RETRIES) !==
        (nextConfig.maxRetries ?? DEFAULT_MAX_RETRIES) ||
      (prev.baseDelay ?? DEFAULT_BASE_DELAY) !==
        (nextConfig.baseDelay ?? DEFAULT_BASE_DELAY) ||
      (prev.maxDelay ?? DEFAULT_MAX_DELAY) !==
        (nextConfig.maxDelay ?? DEFAULT_MAX_DELAY);

    const timeSyncChanged =
      (prev.timeSync !== false) !== (nextConfig.timeSync !== false);

    this.config = nextConfig;

    if (targetChanged) {
      this.playerId = null;
    }

    if (this.started) {
      this.syncResumeListeners();
    }

    if (targetChanged || retryChanged) {
      if (this.started) {
        this.closeCurrent();
        this.reconnectAttempts = 0;
        this.openConnection();
      }
      this.emit();
      return;
    }

    if (timeSyncChanged && this.socket) {
      if (nextConfig.timeSync === false) {
        this.timeSync.detach();
      } else if (this.socket.readyState === TransportReadyState.OPEN) {
        this.timeSync.attach(this.socket);
      }
    }
  };

  /**
   * Cleans up all timers, window/document listeners, pending action results,
   * and subscribers, and closes any open transport.
   */
  destroy = (): void => {
    this.started = false;
    this.detachResumeListeners();
    this.closeCurrent();
    this.status = "disconnected";
    this.updateSnapshot();
    this.listeners.clear();
  };

  private updateSnapshot(): boolean {
    const prev = this.snapshot;
    if (
      prev.status === this.status &&
      Object.is(prev.state, this.state) &&
      prev.playerId === this.playerId &&
      prev.disconnectReason === this.disconnectReason &&
      prev.rtt === this.rtt
    ) {
      return false;
    }
    this.snapshot = {
      status: this.status,
      state: this.state,
      playerId: this.playerId,
      disconnectReason: this.disconnectReason,
      rtt: this.rtt,
    };
    return true;
  }

  private emit(): void {
    if (!this.updateSnapshot()) return;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  private clearConnectionTimers(): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.livenessTimer !== null) {
      clearTimeout(this.livenessTimer);
      this.livenessTimer = null;
    }
  }

  private cancelRollback(): void {
    if (this.rollbackTimer !== null) {
      clearTimeout(this.rollbackTimer);
      this.rollbackTimer = null;
    }
  }

  /** Replaces local state with the last state the host sent, if any. */
  private rollbackToServerState(): void {
    this.cancelRollback();
    const serverState = this.lastServerState;
    if (serverState === null) return;
    this.state = serverState;
    this.emit();
  }

  /** Settles one pending result, if it is still waiting. */
  private settleResult(id: string, result: ActionResult): void {
    const pending = this.pendingResults.get(id);
    if (!pending) return;
    this.pendingResults.delete(id);
    clearTimeout(pending.timer);
    pending.settle(result);
  }

  /** A connection ended: nothing still waiting will be answered on it. */
  private settleAllPending(): void {
    for (const id of [...this.pendingResults.keys()]) {
      this.settleResult(id, {
        ok: false,
        code: ClientActionErrorCodes.DISCONNECTED,
        message: "The connection closed before the host answered",
      });
    }
  }

  /**
   * Closes the current transport for good. It is detached *before* closing, so
   * its late `close`/`error` events are ignored and cannot trigger a reconnect
   * or clobber the status of whatever connection replaces it.
   */
  private closeCurrent(): void {
    this.intentionalClose = true;
    this.resumable = false;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cancelRollback();
    this.settleAllPending();
    this.clearConnectionTimers();
    this.timeSync.detach();
    this.joinedTransport = null;
    this.dropCurrent = null;
    const transport = this.socket;
    if (!transport) return;
    this.socket = null;
    transport.close();
    this.config.onDisconnect?.();
  }

  private openConnection(): void {
    const cfg = this.config;
    this.intentionalClose = false;

    // 1. Build the transport.
    // If a custom transport factory is provided (e.g. a cross-network relay),
    // use it. Otherwise fall back to the default LAN WebSocket:
    //   - If an explicit URL is provided, use it.
    //   - Otherwise derive the WebSocket URL from window.location, assuming we
    //     are served by the Host's static server.
    //   Convention: WS port = HTTP port + 2 (e.g., HTTP 8080 -> WS 8082).
    //   Port + 1 is skipped to avoid conflicts with Metro bundler (uses 8081).
    let transport: ClientTransport;
    if (cfg.createTransport) {
      if (cfg.debug)
        console.log("[GameClient] Connecting via custom transport");
      transport = cfg.createTransport();
    } else {
      const wsUrl = resolveWebSocketUrl(
        { url: cfg.url, wsPort: cfg.wsPort },
        typeof window !== "undefined" ? window.location : null,
      );

      if (!wsUrl) return;

      if (cfg.debug) console.log(`[GameClient] Connecting to ${wsUrl}`);
      transport = createWebSocketTransport(wsUrl);
    }

    this.socket = transport;
    this.joinedTransport = null;
    this.clearConnectionTimers();
    this.status = "connecting";
    this.disconnectReason = null;
    this.emit();

    // Every handler ignores a transport that is no longer the current one. A
    // socket closed by cleanup, `disconnect()` or a reconnect still fires its
    // events later; without this they would overwrite the new connection's
    // status and schedule a second, parallel reconnect.
    const isCurrent = () => this.socket === transport;

    const handleClose = (code: number, reason?: string) => {
      this.clearConnectionTimers();
      this.timeSync.detach();
      this.settleAllPending();
      this.socket = null;
      this.joinedTransport = null;
      this.dropCurrent = null;
      this.status = "disconnected";
      // Terminal room- or host-level failures carry a code (ROOM_NOT_FOUND,
      // ROOM_FULL, JOIN_REJECTED, KICKED, …). Surfacing it lets the UI explain
      // the failure rather than sit on "connecting" forever.
      this.disconnectReason = reason ? reason : null;
      this.resumable = !this.intentionalClose && isRecoverableClose(code);
      // A final close (wrong room, rejected secret) ends this identity too; a
      // transient drop keeps the id so the UI does not flicker while the same
      // player reconnects.
      if (!this.intentionalClose && !isRecoverableClose(code)) {
        this.playerId = null;
      }
      this.emit();
      this.config.onDisconnect?.();

      // Don't reconnect if destroyed, intentional, or the server sent a final
      // close code.
      if (!this.started || this.intentionalClose || !isRecoverableClose(code)) {
        return;
      }

      const maxRetries = this.config.maxRetries ?? DEFAULT_MAX_RETRIES;
      const baseDelay = this.config.baseDelay ?? DEFAULT_BASE_DELAY;
      const maxDelay = this.config.maxDelay ?? DEFAULT_MAX_DELAY;
      const random = this.config.random ?? Math.random;
      let delay: number;
      if (
        shouldReconnect({
          intentionalClose: false,
          closeCode: code,
          attempts: this.reconnectAttempts,
          maxRetries,
        })
      ) {
        // Exponential backoff, spread below its ceiling: every phone in the
        // room lost the host at the same instant, and must not return in one.
        delay = computeBackoffDelay(
          this.reconnectAttempts,
          baseDelay,
          maxDelay,
          random,
        );
        this.reconnectAttempts++;
      } else {
        // The fast attempts are used up. Keep trying, slowly, while someone
        // can see the page; a hidden page reconnects when it is shown again.
        if (this.config.keepRetrying === false) return;
        if (
          typeof document !== "undefined" &&
          document.visibilityState === "hidden"
        ) {
          return;
        }
        delay = computeSteadyRetryDelay(maxDelay, random);
      }

      if (this.config.debug)
        console.log(`[GameClient] Reconnecting in ${delay}ms...`);

      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.openConnection();
      }, delay);
    };

    // Gives up on this connection as if it had dropped: detached first, so its
    // own close event (which a dead socket may not deliver for minutes) is
    // ignored, then retried with the usual backoff.
    const drop = (why: string) => {
      if (!isCurrent()) return;
      if (this.config.debug)
        console.warn(`[GameClient] Dropping connection: ${why}`);
      handleClose(CLIENT_DROP_CLOSE_CODE);
      try {
        transport.close();
      } catch {
        // Already closing or closed.
      }
    };
    this.dropCurrent = () => drop("no response from the host");

    const handshakeMs = cfg.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT;
    if (handshakeMs > 0) {
      this.handshakeTimer = setTimeout(() => {
        this.handshakeTimer = null;
        drop("the host did not welcome this connection in time");
      }, handshakeMs);
    }

    const sendAssetsLoaded = () => {
      try {
        transport.send(
          JSON.stringify({ type: MessageTypes.ASSETS_LOADED, payload: true }),
        );
      } catch (e) {
        if (this.config.debug)
          console.error("[GameClient] Failed to send ASSETS_LOADED:", e);
      }
    };

    transport.onopen = () => {
      if (!isCurrent()) return;
      const currentCfg = this.config;
      this.status = "connected";
      this.disconnectReason = null;
      this.emit();
      currentCfg.onConnect?.();
      if (!isCurrent()) return;

      // Session Recovery Logic -- use cryptographically random secrets
      const secret = resolveSessionSecret(
        typeof localStorage !== "undefined" ? localStorage : null,
        undefined,
        transport.sessionScope ?? currentCfg.sessionScope,
      );

      // Join with secret
      try {
        transport.send(
          JSON.stringify({
            type: MessageTypes.JOIN,
            payload: {
              name: currentCfg.name || "Player",
              avatar: currentCfg.avatar || "\u{1F600}",
              secret,
            },
          }),
        );
      } catch (e) {
        if (currentCfg.debug)
          console.error("[GameClient] Failed to send JOIN:", e);
      }

      if (currentCfg.timeSync !== false && isCurrent()) {
        this.timeSync.attach(transport);
      }
    };

    transport.onmessage = (data) => {
      if (!isCurrent()) return;
      // Any traffic proves the connection is alive.
      if (this.livenessTimer !== null) {
        clearTimeout(this.livenessTimer);
        this.livenessTimer = null;
      }
      let msg: HostMessage;
      try {
        msg = JSON.parse(data) as HostMessage;
      } catch (e) {
        console.error("Failed to parse message", e);
        return;
      }

      for (const effect of interpretHostMessage<S>(msg)) {
        switch (effect.kind) {
          case "serverTime":
            this.timeSync.seedServerTime(effect.serverTime);
            break;
          case "setPlayerId":
            // Welcomed: the connection works end to end. The retry budget is
            // reset here rather than on open, so a host that keeps refusing
            // the JOIN cannot keep the client retrying forever.
            this.playerId = effect.playerId;
            this.joinedTransport = transport;
            this.reconnectAttempts = 0;
            if (this.handshakeTimer !== null) {
              clearTimeout(this.handshakeTimer);
              this.handshakeTimer = null;
            }
            if (this.assetsLoaded) sendAssetsLoaded();
            break;
          case "hydrate": {
            // Full state replacement from the host's authoritative state. It
            // supersedes any optimistic update, so no fallback is needed.
            //
            // The update is freshly parsed JSON: every object in it is new,
            // even the parts that did not change. Reuse the previous state's
            // subtrees where they are equal, so an update that repeats what
            // is already here causes no render, and memoized slices hold.
            const hydrated = shareStructure(this.lastServerState, effect.state);
            this.lastServerState = hydrated;
            this.cancelRollback();
            this.state = hydrated;
            break;
          }
          case "pong":
            this.timeSync.handlePong(effect.payload);
            break;
          case "error":
            if (this.config.debug)
              console.warn("[GameClient] Host error:", effect.error);
            // Whatever was rejected, the host's state did not change: drop
            // any optimistic update now instead of waiting out the timer.
            this.rollbackToServerState();
            this.config.onError?.(effect.error);
            // The host could not process the JOIN (a transient failure) and
            // keeps the socket open, unjoined: retry on a fresh connection.
            if (effect.error.code === ErrorCodes.JOIN_FAILED) {
              drop("the host could not process the join");
              return;
            }
            // Final host refusals: retrying would only knock on the same door
            // (or silently rejoin after being kicked), so close for good and
            // surface the code as `disconnectReason`.
            if (
              (effect.error.code === ErrorCodes.ROOM_FULL ||
                effect.error.code === ErrorCodes.JOIN_REJECTED ||
                effect.error.code === ErrorCodes.KICKED) &&
              isCurrent()
            ) {
              handleClose(1008, effect.error.code);
              try {
                transport.close();
              } catch {
                // Already closing or closed.
              }
              return;
            }
            break;
          case "actionResult":
            if (!effect.result.ok) {
              // A refusal is still an error for onError's purposes; only the
              // channel it arrived on differs.
              this.rollbackToServerState();
              this.config.onError?.({
                code: effect.result.code,
                message: effect.result.message,
              });
            }
            this.settleResult(effect.id, effect.result);
            break;
        }
      }

      this.emit();
    };

    transport.onclose = (code, reason) => {
      if (!isCurrent()) return;
      handleClose(code, reason);
    };

    transport.onerror = (e) => {
      if (!isCurrent()) return;
      if (this.config.debug) console.error("[GameClient] Error", e);
      this.status = "error";
      this.emit();
    };
  }

  private sendActionMessage(action: A, id?: string): boolean {
    const transport = this.socket;
    if (transport?.readyState !== TransportReadyState.OPEN) {
      if (this.config.debug)
        console.warn("[GameClient] Not connected, action dropped:", action);
      return false;
    }

    // 1. Optimistic Update
    const reducer = this.config.reducer;
    if (reducer) {
      const next = reducer(this.state, action);
      if (next === undefined) {
        throw new Error(
          `Reducer returned undefined for action "${action.type}". ` +
            "A reducer must return the state; add `default: return state` for actions it does not handle.",
        );
      }
      this.state = next;
      this.emit();
    }

    // The host stays silent when an action changes nothing, so an optimistic
    // update it ignored would otherwise stand forever. Arm a single fallback to
    // the last server state; the next STATE_UPDATE cancels it.
    const timeout =
      this.config.optimisticTimeoutMs ?? DEFAULT_OPTIMISTIC_TIMEOUT;
    if (reducer && timeout > 0 && this.rollbackTimer === null) {
      this.rollbackTimer = setTimeout(() => {
        this.rollbackTimer = null;
        this.rollbackToServerState();
      }, timeout);
    }

    // 2. Send to Host
    try {
      transport.send(
        JSON.stringify(
          id === undefined
            ? { type: MessageTypes.ACTION, payload: action }
            : { type: MessageTypes.ACTION, payload: action, id },
        ),
      );
    } catch (e) {
      if (this.config.debug)
        console.error("[GameClient] Failed to send action:", e);
      this.rollbackToServerState();
      return false;
    }
    return true;
  }

  private readonly handleResume = (): void => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    // A connection that looks open may have died while the phone slept:
    // ping it, and drop it if nothing comes back. A connecting one is
    // covered by the handshake timeout.
    const current = this.socket;
    if (current) {
      const livenessMs =
        this.config.livenessTimeoutMs ?? DEFAULT_LIVENESS_TIMEOUT;
      if (
        current.readyState !== TransportReadyState.OPEN ||
        livenessMs <= 0 ||
        this.livenessTimer !== null
      ) {
        return;
      }
      const dropProbed = this.dropCurrent;
      try {
        current.send(
          JSON.stringify({
            type: MessageTypes.PING,
            payload: { id: generateId(), timestamp: Date.now() },
          }),
        );
      } catch {
        dropProbed?.();
        return;
      }
      this.livenessTimer = setTimeout(() => {
        this.livenessTimer = null;
        dropProbed?.();
      }, livenessMs);
      return;
    }
    // A final close stays final.
    if (!this.resumable) return;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.config.debug)
      console.log("[GameClient] Page resumed, reconnecting");
    this.reconnectAttempts = 0;
    this.openConnection();
  };

  private syncResumeListeners(): void {
    const want =
      this.started &&
      this.config.reconnectOnResume !== false &&
      typeof window !== "undefined";
    if (want === this.resumeAttached) return;
    if (want) {
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", this.handleResume);
      }
      window.addEventListener("online", this.handleResume);
      window.addEventListener("pageshow", this.handleResume);
      this.resumeAttached = true;
    } else {
      this.detachResumeListeners();
    }
  }

  private detachResumeListeners(): void {
    if (!this.resumeAttached) return;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleResume);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleResume);
      window.removeEventListener("pageshow", this.handleResume);
    }
    this.resumeAttached = false;
  }
}
