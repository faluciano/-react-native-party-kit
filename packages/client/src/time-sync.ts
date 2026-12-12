import { useState, useEffect, useRef } from "react";
import type { ClientTransport } from "./transport";
import { TimeSyncTracker, type TimeSyncState } from "./time-sync-core";

export {
  TIME_SYNC_SAMPLE_WINDOW,
  bestTimeSyncSample,
  calculateTimeSync,
  nextSyncInterval,
  TimeSyncTracker,
  type TimeSyncState,
} from "./time-sync-core";

/**
 * React hook that synchronizes the client clock with the host server.
 *
 * Periodically sends PING messages over the WebSocket and processes PONG
 * responses to estimate the clock offset and round-trip time.
 *
 * This hook is used internally by `useGameClient` and does not need to be
 * called directly. Access `getServerTime()` and `rtt` from the
 * `useGameClient` return value instead.
 *
 * @param socket - The **open** client transport, or `null` while there is none.
 *   Syncing starts when this becomes an open transport, so pass a value that
 *   changes identity on open (state, not a ref read during render).
 * @returns An object with `getServerTime` (returns estimated server time), `rtt`,
 *   `handlePong` (callback for PONG messages) and `seedServerTime` (a rough
 *   offset from an unsolicited server timestamp, used until the first PONG).
 */
export function useServerTime(socket: ClientTransport | null) {
  const [timeSync, setTimeSync] = useState<TimeSyncState>({
    offset: 0,
    rtt: 0,
  });

  const trackerRef = useRef<TimeSyncTracker | null>(null);
  if (trackerRef.current === null) {
    trackerRef.current = new TimeSyncTracker((next) => setTimeSync(next));
  }
  const tracker = trackerRef.current;

  useEffect(() => {
    tracker.attach(socket);
    return () => {
      tracker.detach();
    };
  }, [tracker, socket]);

  return {
    getServerTime: tracker.getServerTime,
    rtt: timeSync.rtt,
    handlePong: tracker.handlePong,
    seedServerTime: tracker.seedServerTime,
  };
}
