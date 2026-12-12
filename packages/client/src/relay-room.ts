/**
 * Room-code entry for relay clients.
 *
 * A hosted controller has no LAN host to fall back to: opened without a room
 * code it can only sit there failing. These helpers give it the missing state —
 * "which room am I trying to join, and why did the last attempt fail" — so the
 * app can ask for a code instead of hanging.
 */

import { useCallback, useState } from "react";
import { normalizeRoomCode } from "./relay-room-core";

export { normalizeRoomCode, describeRelayError } from "./relay-room-core";

/** Query parameter carrying the room code, as produced by display QR codes. */
const ROOM_PARAM = "room";

export interface UseRelayRoomResult {
  /** Room the client should join, or `null` when none has been chosen yet. */
  readonly roomId: string | null;
  /** Choose a room. Canonicalised, and reflected in the URL so reloads keep it. */
  readonly setRoomId: (code: string) => void;
  /** Forget the current room and return to the entry screen. */
  readonly clearRoomId: () => void;
}

function roomFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = new URLSearchParams(window.location.search).get(ROOM_PARAM);
    if (!raw) return null;
    const code = normalizeRoomCode(raw);
    return code.length > 0 ? code : null;
  } catch {
    return null;
  }
}

/**
 * Tracks which room this client is joining, seeded from `?room=CODE`.
 *
 * Scanning a QR fills it in; typing a code sets it and updates the URL, so a
 * reload — or a shared link — lands in the same room.
 */
export function useRelayRoom(): UseRelayRoomResult {
  const [roomId, setRoom] = useState<string | null>(() => roomFromLocation());

  const syncUrl = useCallback((code: string | null): void => {
    if (typeof window === "undefined") return;
    try {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set(ROOM_PARAM, code);
      else url.searchParams.delete(ROOM_PARAM);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // A URL we cannot rewrite is not worth failing the join over.
    }
  }, []);

  const setRoomId = useCallback(
    (code: string): void => {
      const normalized = normalizeRoomCode(code);
      if (normalized.length === 0) return;
      setRoom(normalized);
      syncUrl(normalized);
    },
    [syncUrl],
  );

  const clearRoomId = useCallback((): void => {
    setRoom(null);
    syncUrl(null);
  }, [syncUrl]);

  return { roomId, setRoomId, clearRoomId };
}
