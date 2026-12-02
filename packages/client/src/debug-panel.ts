import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A recorded debug action entry.
 */
export interface DebugActionEntry {
  id: number;
  action: unknown;
  timestamp: number;
  source: "local" | "remote";
}

/**
 * A state history entry for debugging.
 */
export interface DebugStateEntry<S = unknown> {
  id: number;
  state: S;
  timestamp: number;
}

/**
 * Debug panel data returned by useDebugPanel.
 */
export interface DebugPanelData<S = unknown> {
  /** Whether debug mode is active */
  enabled: boolean;
  /**
   * Log of actions recorded with {@link DebugPanelData.logAction}. Nothing is
   * captured automatically: call `logAction` where your controller sends (or
   * receives) actions.
   */
  actionLog: DebugActionEntry[];
  /** History of state changes */
  stateHistory: DebugStateEntry<S>[];
  /** Current connection status */
  connectionStatus: string;
  /** Current round-trip time in ms */
  rtt: number | null;
  /** Clear all debug history */
  clearHistory: () => void;
  /** Manually log an action (e.g., from sendAction wrapper) */
  logAction: (action: unknown, source?: "local" | "remote") => void;
}

export interface UseDebugPanelOptions<S = unknown> {
  /** Whether debug capture is active. Defaults to `true`. */
  enabled?: boolean;
  /** Current game state from useGameClient */
  state: S | null;
  /** Connection status from useGameClient */
  status: string;
  /** RTT from useGameClient */
  rtt: number;
  /** Maximum number of entries to keep in logs */
  maxEntries?: number;
}

/**
 * Hook that provides debug panel data for development.
 * Tracks state changes and connection status automatically; actions are
 * recorded only through `logAction`.
 * Designed to be consumed by DebugOverlay or custom debug UI.
 *
 * @example
 * ```tsx
 * const client = useGameClient({ reducer, initialState });
 * const debug = useDebugPanel({ ...client, enabled: import.meta.env.DEV });
 * ```
 */
export function useDebugPanel<S = unknown>(
  options: UseDebugPanelOptions<S>,
): DebugPanelData<S> {
  const { enabled = true, state, status, rtt, maxEntries = 50 } = options;
  const nextIdRef = useRef(0);
  const prevStateRef = useRef<S | null>(null);

  const [actionLog, setActionLog] = useState<DebugActionEntry[]>([]);
  // The history is derived from the `state` prop, so it is kept in a ref and
  // appended to while rendering: recording a new state costs no render of its
  // own. Storing it with setState made every state update render twice.
  const stateHistoryRef = useRef<DebugStateEntry<S>[]>([]);
  const [, setCleared] = useState(0);

  if (enabled && state !== null && state !== prevStateRef.current) {
    prevStateRef.current = state;
    const next = [
      ...stateHistoryRef.current,
      { id: nextIdRef.current++, state, timestamp: Date.now() },
    ];
    stateHistoryRef.current =
      next.length > maxEntries ? next.slice(-maxEntries) : next;
  } else if (!enabled && stateHistoryRef.current.length > 0) {
    stateHistoryRef.current = [];
    prevStateRef.current = null;
  }

  const clearHistory = useCallback(() => {
    setActionLog([]);
    stateHistoryRef.current = [];
    nextIdRef.current = 0;
    // The history lives in a ref: ask for the render that shows it empty.
    setCleared((n) => n + 1);
  }, []);

  const logAction = useCallback(
    (action: unknown, source: "local" | "remote" = "local") => {
      if (!enabled) return;

      setActionLog((prev) => {
        const entry: DebugActionEntry = {
          id: nextIdRef.current++,
          action,
          timestamp: Date.now(),
          source,
        };
        const next = [...prev, entry];
        return next.length > maxEntries ? next.slice(-maxEntries) : next;
      });
    },
    [enabled, maxEntries],
  );

  // Reset when disabled
  useEffect(() => {
    if (!enabled) {
      setActionLog((log) => (log.length > 0 ? [] : log));
      nextIdRef.current = 0;
      prevStateRef.current = null;
    }
  }, [enabled]);

  return {
    enabled,
    actionLog,
    stateHistory: stateHistoryRef.current,
    connectionStatus: status,
    rtt: rtt > 0 ? rtt : null,
    clearHistory,
    logAction,
  };
}
