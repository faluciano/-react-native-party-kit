import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { IAction, IGameState } from "@couch-kit/core";
import type { RuntimeActionListener } from "@couch-kit/runtime";
import {
  RelayDisplayHost,
  type RelayDisplayHostOptions,
  type RelayDisplayStatus,
} from "./relay-display-host.js";

export type { RelayDisplayHostOptions, RelayDisplayStatus };

/** Value returned by {@link useRelayDisplayHost} and {@link useRelayDisplay}. */
export interface RelayDisplayHostResult<
  S extends IGameState,
  A extends IAction,
> {
  /** Authoritative game state, subscribed via `useSyncExternalStore`. */
  state: S;
  /** Dispatches a trusted action originating from the host display. */
  dispatch: (action: A) => void;
  /**
   * Room code phones join with, or `null` until the relay confirms the room.
   */
  roomCode: string | null;
  /** Where the display's relay connection stands. */
  status: RelayDisplayStatus;
  /**
   * Latest error reported via `onError`, cleared when the connection opens or
   * begins reconnecting.
   */
  error: Error | null;
  /** Reads canonical state synchronously without waiting for a re-render. */
  getState: () => S;
  /**
   * Subscribes to every action the runtime reduces — host dispatches, player
   * actions, and join/leave lifecycle actions. Pass the hook result (or
   * context) straight to `useActionRecorder({ source })`.
   */
  subscribeActions: (listener: RuntimeActionListener<S, A>) => () => void;
  /**
   * Underlying {@link RelayDisplayHost} instance once mounted, or `null`
   * before mount.
   */
  host: RelayDisplayHost<S, A> | null;
}

/** Props for {@link RelayDisplayProvider}. */
export interface RelayDisplayProviderProps<
  S extends IGameState,
  A extends IAction,
> {
  children: ReactNode;
  config: RelayDisplayHostOptions<S, A>;
}

interface ActionSubscription<S extends IGameState, A extends IAction> {
  listener: RuntimeActionListener<S, A>;
  unsub: (() => void) | null;
}

interface HostCallbacks {
  onRoomCode: (code: string) => void;
  onStatusChange: (status: RelayDisplayStatus) => void;
  onError: (error: Error) => void;
}

function noop(): void {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const RelayDisplayContext = createContext<RelayDisplayHostResult<
  any,
  any
> | null>(null);

/**
 * React hook that owns a {@link RelayDisplayHost} for the lifetime of a
 * component.
 *
 * - Safe under React 18/19 `StrictMode`: the WebSocket is created in an effect
 *   and cleanly stopped on teardown so no socket or room leaks.
 * - Live config updates (`reducer`, `project`, `authorizeAction`, callbacks,
 *   timing and player limits) apply in place without recreating the room.
 * - Only changes to `url`, `roomId`, or `resume` tear down and recreate the
 *   underlying {@link RelayDisplayHost}.
 */
export function useRelayDisplayHost<S extends IGameState, A extends IAction>(
  options: RelayDisplayHostOptions<S, A>,
): RelayDisplayHostResult<S, A> {
  const optionsRef = useRef(options);
  const hostRef = useRef<RelayDisplayHost<S, A> | null>(null);
  const callbacksRef = useRef<HostCallbacks | null>(null);
  const initialStateRef = useRef(options.initialState);
  const actionSubscriptionsRef = useRef(new Set<ActionSubscription<S, A>>());
  const pendingActionsRef = useRef<A[]>([]);

  const [host, setHost] = useState<RelayDisplayHost<S, A> | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(
    options.roomId ?? null,
  );
  const [status, setStatus] = useState<RelayDisplayStatus>("connecting");
  const [error, setError] = useState<Error | null>(null);

  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noop),
    [host],
  );

  const getSnapshot = useCallback(
    () => (host ? host.getState() : initialStateRef.current),
    [host],
  );

  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    let active = true;
    const currentOptions = optionsRef.current;
    initialStateRef.current = currentOptions.initialState;
    setRoomCode(options.roomId ?? null);
    setStatus("connecting");
    setError(null);

    const handleRoomCode = (code: string) => {
      if (!active) return;
      setRoomCode(code);
      optionsRef.current.onRoomCode?.(code);
    };

    const handleStatusChange = (nextStatus: RelayDisplayStatus) => {
      if (!active) return;
      setStatus(nextStatus);
      if (nextStatus === "open" || nextStatus === "reconnecting") {
        setError(null);
      }
      optionsRef.current.onStatusChange?.(nextStatus);
    };

    const handleError = (err: Error) => {
      if (!active) return;
      setError(err);
      optionsRef.current.onError?.(err);
    };

    const callbacks: HostCallbacks = {
      onRoomCode: handleRoomCode,
      onStatusChange: handleStatusChange,
      onError: handleError,
    };

    const nextHost = new RelayDisplayHost<S, A>({
      ...currentOptions,
      ...callbacks,
    });

    hostRef.current = nextHost;
    callbacksRef.current = callbacks;

    for (const entry of actionSubscriptionsRef.current) {
      entry.unsub = nextHost.subscribeActions(entry.listener);
    }

    if (pendingActionsRef.current.length > 0) {
      const queued = pendingActionsRef.current.splice(0);
      for (const action of queued) {
        nextHost.dispatch(action);
      }
    }

    setHost(nextHost);

    return () => {
      active = false;
      for (const entry of actionSubscriptionsRef.current) {
        entry.unsub?.();
        entry.unsub = null;
      }
      pendingActionsRef.current.length = 0;
      if (hostRef.current === nextHost) {
        hostRef.current = null;
        callbacksRef.current = null;
      }
      nextHost.stop();
    };
  }, [options.url, options.roomId, options.resume]);

  useEffect(() => {
    const currentHost = hostRef.current;
    const callbacks = callbacksRef.current;
    if (!currentHost || !callbacks) return;
    currentHost.updateConfig({
      ...options,
      ...callbacks,
    });
  }, [options]);

  const dispatch = useCallback((action: A) => {
    if (hostRef.current) {
      hostRef.current.dispatch(action);
    } else {
      pendingActionsRef.current.push(action);
    }
  }, []);

  const getState = useCallback(
    (): S =>
      hostRef.current ? hostRef.current.getState() : initialStateRef.current,
    [],
  );

  const subscribeActions = useCallback(
    (listener: RuntimeActionListener<S, A>): (() => void) => {
      const entry: ActionSubscription<S, A> = {
        listener,
        unsub: hostRef.current
          ? hostRef.current.subscribeActions(listener)
          : null,
      };
      actionSubscriptionsRef.current.add(entry);
      return () => {
        actionSubscriptionsRef.current.delete(entry);
        entry.unsub?.();
        entry.unsub = null;
      };
    },
    [],
  );

  return useMemo(
    () => ({
      state,
      dispatch,
      roomCode,
      status,
      error,
      getState,
      subscribeActions,
      host,
    }),
    [
      state,
      dispatch,
      roomCode,
      status,
      error,
      getState,
      subscribeActions,
      host,
    ],
  );
}

/**
 * Context provider for a browser relay display host. Mirrors the ergonomics of
 * `GameHostProvider` in `@couch-kit/host`.
 */
export function RelayDisplayProvider<S extends IGameState, A extends IAction>({
  children,
  config,
}: RelayDisplayProviderProps<S, A>) {
  const value = useRelayDisplayHost(config);

  return (
    <RelayDisplayContext.Provider value={value}>
      {children}
    </RelayDisplayContext.Provider>
  );
}

/**
 * Accesses authoritative display state, trusted dispatch, room code, and
 * connection status from the nearest {@link RelayDisplayProvider}.
 */
export function useRelayDisplay<
  S extends IGameState,
  A extends IAction,
>(): RelayDisplayHostResult<S, A> {
  const context = useContext(RelayDisplayContext);
  if (!context) {
    throw new Error(
      "useRelayDisplay must be used within a RelayDisplayProvider",
    );
  }
  return context as RelayDisplayHostResult<S, A>;
}
