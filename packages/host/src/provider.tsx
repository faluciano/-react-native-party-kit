import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  DEFAULT_HTTP_PORT,
  DEFAULT_WS_PORT_OFFSET,
  type IAction,
  type IGameState,
} from "@couch-kit/core";
import {
  GameHostRuntime,
  type CanJoin,
  type GameHostRuntimeConfig,
  type JoinContext,
  type RuntimeActionListener,
} from "@couch-kit/runtime";
import { useStaticServer } from "./server";
import { GameWebSocketServer } from "./websocket";

export type { CanJoin, JoinContext };

export interface GameHostConfig<
  S extends IGameState,
  A extends IAction,
  V = unknown,
> extends GameHostRuntimeConfig<S, A, V> {
  port?: number;
  wsPort?: number;
  devMode?: boolean;
  devServerUrl?: string;
  staticDir?: string;
  /**
   * Maximum size of an inbound client message before parsing.
   * Defaults to 256 KiB.
   */
  maxMessageBytes?: number;
  /** Most phone connections held at once. Defaults to 64. */
  maxConnections?: number;
  /**
   * Extra page origins allowed to open the game socket, besides pages served
   * from the local network (the TV's own controller, a dev server). A public
   * website is refused unless listed here.
   */
  allowedOrigins?: readonly string[];
}

interface GameHostContextValue<S extends IGameState, A extends IAction> {
  state: S;
  dispatch: (action: A) => void;
  /**
   * Removes a player from the game immediately, notifying their active
   * connection with `KICKED` and closing it. Returns `false` if the player is
   * not in `state.players`.
   */
  kickPlayer: (playerId: string, reason?: string) => boolean;
  serverUrl: string | null;
  /** Why the controller (static file) server failed to start, if it did. */
  serverError: Error | null;
  /**
   * Why the game's WebSocket server failed to start (its port is taken, say),
   * or `null` while it is starting or listening. With this set, phones can load
   * the controller but cannot connect, so show it rather than a join QR code.
   */
  wsError: Error | null;
  /** Reads canonical state now, without waiting for a re-render. */
  getState: () => S;
  /**
   * Subscribes to every action the host reduces — its own dispatches, every
   * player's actions, and player join/leave lifecycle actions. Pass the whole
   * context to `useActionRecorder({ source })` to record complete sessions.
   */
  subscribeActions: (listener: RuntimeActionListener<S, A>) => () => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const GameHostContext = createContext<GameHostContextValue<any, any> | null>(
  null,
);

/**
 * React Native adapter for the transport-neutral authoritative game runtime.
 *
 * The runtime owns canonical state and protocol behavior. This provider starts
 * the native static/WebSocket servers and exposes runtime state through React.
 */
export function GameHostProvider<
  S extends IGameState,
  A extends IAction,
  V = unknown,
>({
  children,
  config,
}: {
  children: React.ReactNode;
  config: GameHostConfig<S, A, V>;
}) {
  const runtimeRef = useRef<GameHostRuntime<S, A, V> | null>(null);
  if (!runtimeRef.current) {
    runtimeRef.current = new GameHostRuntime(config);
  }
  const runtime = runtimeRef.current;

  const configRef = useRef(config);
  useEffect(() => {
    configRef.current = config;
    runtime.updateConfig(config);
  }, [config, runtime]);

  const state = useSyncExternalStore(
    runtime.subscribe,
    runtime.getState,
    runtime.getState,
  );

  const httpPort = config.port || DEFAULT_HTTP_PORT;
  const { url: serverUrl, error: serverError } = useStaticServer({
    port: httpPort,
    devMode: config.devMode,
    devServerUrl: config.devServerUrl,
    staticDir: config.staticDir,
  });

  const shutdownRef = useRef<Promise<void>>(Promise.resolve());
  const [wsError, setWsError] = useState<Error | null>(null);
  // A stable key: an inline array would otherwise restart the server on
  // every render.
  const allowedOriginsKey = (config.allowedOrigins ?? []).join("\n");

  useEffect(() => {
    let active = true;
    setWsError(null);
    const port = config.wsPort || httpPort + DEFAULT_WS_PORT_OFFSET;
    const server = new GameWebSocketServer({
      port,
      debug: config.debug,
      maxMessageBytes: config.maxMessageBytes,
      maxConnections: config.maxConnections,
      allowedOrigins: allowedOriginsKey ? allowedOriginsKey.split("\n") : [],
    });

    server.on("listening", (listeningPort) => {
      if (!active) return;
      if (configRef.current.debug) {
        console.log(`[GameHost] WebSocket listening on port ${listeningPort}`);
      }
    });

    server.on("connection", (connectionId) => {
      if (!active) return;
      runtime.handleConnection(connectionId);
    });

    server.on("message", (connectionId, rawMessage) => {
      if (!active) return;
      void runtime
        .handleMessage(connectionId, rawMessage)
        .catch((error: unknown) => {
          runtime.handleError(
            error instanceof Error ? error : new Error(String(error)),
          );
        });
    });

    server.on("disconnect", (connectionId) => {
      if (!active) return;
      runtime.handleDisconnect(connectionId);
    });

    server.on("error", (error) => {
      if (!active) return;
      runtime.handleError(error);
    });

    const startPromise = shutdownRef.current
      .then(async () => {
        if (!active) return;

        runtime.setTransport({
          send: (connectionId, message) => {
            server.send(connectionId, message);
          },
          broadcast: (message, recipients) => {
            server.multicast(recipients, message);
          },
          disconnect: (connectionId, reason) => {
            server.disconnect(connectionId, reason);
          },
        });

        // A failed start was already reported through the `error` event.
        const failure = await server.start();
        if (active) setWsError(failure);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const failure =
          error instanceof Error ? error : new Error(String(error));
        setWsError(failure);
        runtime.handleError(failure);
      });

    return () => {
      active = false;
      runtime.setTransport(null);
      runtime.stop();
      shutdownRef.current = startPromise
        .then(() => server.stop())
        .catch((error: unknown) => {
          if (configRef.current.debug) {
            console.error("[GameHost] Failed to stop WebSocket server:", error);
          }
        });
    };
    // Restart when what the server listens with changes, or a new HTTP port
    // would break the WS = HTTP + 2 convention phones rely on. shutdownRef
    // makes each start wait for the previous server to stop.
  }, [
    httpPort,
    config.wsPort,
    config.maxMessageBytes,
    config.maxConnections,
    allowedOriginsKey,
  ]);

  const dispatch = useCallback(
    (action: A) => {
      runtime.dispatch(action);
    },
    [runtime],
  );

  const contextValue = useMemo(
    () => ({
      state,
      dispatch,
      kickPlayer: runtime.kickPlayer,
      serverUrl,
      serverError,
      wsError,
      getState: runtime.getState,
      subscribeActions: runtime.subscribeActions,
    }),
    [state, dispatch, serverUrl, serverError, wsError, runtime],
  );

  return (
    <GameHostContext.Provider value={contextValue}>
      {children}
    </GameHostContext.Provider>
  );
}

/**
 * Accesses canonical host state, trusted dispatch, and controller server URL.
 */
export function useGameHost<S extends IGameState, A extends IAction>() {
  const context = useContext(GameHostContext);
  if (!context) {
    throw new Error("useGameHost must be used within a GameHostProvider");
  }
  return context as GameHostContextValue<S, A>;
}
