import { useEffect, useRef, useSyncExternalStore } from "react";
import type { IGameState, IAction } from "@couch-kit/core";
import { GameClient, type ClientConfig } from "./game-client";

export * from "./game-client";

/**
 * React hook that connects the web controller to the TV host via WebSocket.
 *
 * Manages the full lifecycle: connection, JOIN handshake, session recovery,
 * optimistic state updates, server time synchronization, and automatic
 * reconnection with exponential backoff.
 *
 * Thin React wrapper around {@link GameClient}.
 *
 * @param config - Client configuration including reducer, initial state, and connection options.
 * @returns An object with `status`, `state`, `playerId`, `disconnectReason`, `sendAction`, `sendActionWithResult`, `getServerTime`, `rtt`, `disconnect`, `reconnect`, and `reportAssetsLoaded`.
 *
 * @example
 * ```tsx
 * const { state, sendAction } = useGameClient({
 *   reducer: gameReducer,
 *   initialState,
 * });
 * ```
 */
export function useGameClient<S = IGameState, A extends IAction = IAction>(
  config: ClientConfig<S, A>,
) {
  const clientRef = useRef<GameClient<S, A> | null>(null);
  if (clientRef.current === null) {
    clientRef.current = new GameClient<S, A>({
      ...config,
      autoConnect: false,
    });
  }
  const client = clientRef.current;

  const snapshot = useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    client.getSnapshot,
  );

  // Sync latest config (callbacks, reducer, target/retry changes) after commit
  // without triggering store updates during render.
  useEffect(() => {
    client.updateConfig({ ...config, autoConnect: false });
  });

  // Tie connection lifecycle to mount/unmount (StrictMode-safe).
  useEffect(() => {
    client.connect();
    return () => {
      client.destroy();
    };
  }, [client]);

  return {
    status: snapshot.status,
    state: snapshot.state,
    playerId: snapshot.playerId,
    /**
     * Why the last connection ended, if the host or transport reported a cause —
     * a `RelayErrorCodes` value like `ROOM_NOT_FOUND` or `ROOM_FULL`, or a
     * terminal host `ErrorCodes` value like `JOIN_REJECTED` or `KICKED`.
     * `null` when connected or when the cause is unknown.
     */
    disconnectReason: snapshot.disconnectReason,
    sendAction: client.sendAction,
    sendActionWithResult: client.sendActionWithResult,
    getServerTime: client.getServerTime,
    /** Round-trip time (ms) to the server. Updated periodically via PING/PONG. */
    rtt: snapshot.rtt,
    /** Manually disconnect from the host. Prevents automatic reconnection. */
    disconnect: client.disconnect,
    /** Manually reconnect to the host. Resets the reconnection attempt counter. */
    reconnect: client.reconnect,
    reportAssetsLoaded: client.reportAssetsLoaded,
  };
}

/** What {@link useGameClient} returns. */
export type UseGameClientResult<
  S = IGameState,
  A extends IAction = IAction,
> = ReturnType<typeof useGameClient<S, A>>;
