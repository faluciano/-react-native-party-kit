import {
  MAX_ACTION_ID_LENGTH,
  MessageTypes,
  type ClientMessage,
} from "@couch-kit/core";

/**
 * Default maximum size (in bytes) of an inbound client message. Frames larger
 * than this are discarded before `JSON.parse`, bounding the memory a single
 * malicious LAN client can force the runtime to allocate. Generous enough for
 * data-URI avatars in JOIN payloads while blocking multi-megabyte abuse.
 */
export const DEFAULT_MAX_MESSAGE_BYTES = 256 * 1024;

/**
 * Compute the UTF-8 byte length of a raw WebSocket frame payload.
 *
 * For binary frames the `ArrayBuffer.byteLength` is exact. For text frames the
 * UTF-8 size is counted directly from the JS string without allocating an
 * encoder buffer, so an oversized frame can be rejected cheaply.
 */
export function frameByteLength(data: string | ArrayBuffer): number {
  if (typeof data !== "string") return data.byteLength;

  let bytes = 0;
  for (let i = 0; i < data.length; i++) {
    const code = data.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate: a full pair encodes to 4 UTF-8 bytes.
      bytes += 4;
      i++; // Skip the paired low surrogate.
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Longest player display name the runtime stores; longer names are truncated. */
export const MAX_PLAYER_NAME_LENGTH = 64;

/**
 * Largest avatar the runtime stores, in UTF-8 bytes. The avatar is part of
 * game state, so it is re-sent to every player on every state update. It is
 * meant for an emoji, an icon name or a short URL: a few large avatars would
 * otherwise push every broadcast past a relay's frame limit and freeze the
 * game for everyone.
 */
export const MAX_PLAYER_AVATAR_BYTES = 256;

/** @deprecated The limit is in bytes: use {@link MAX_PLAYER_AVATAR_BYTES}. */
export const MAX_PLAYER_AVATAR_LENGTH = MAX_PLAYER_AVATAR_BYTES;

/** Longest `id` a PING may carry; the id is echoed back in the PONG. */
export const MAX_PING_ID_LENGTH = 64;

/**
 * C0 and C1 control characters. They have no place in a name or an avatar,
 * and each one costs several bytes once JSON-escaped.
 */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/** Display name used when a JOIN supplies a blank one. */
export const DEFAULT_PLAYER_NAME = "Player";

/** Truncates to `max` code points without splitting a surrogate pair. */
function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  // Slice generously first so a huge string is not spread into an array.
  return Array.from(value.slice(0, max * 2))
    .slice(0, max)
    .join("");
}

/**
 * Normalizes the player-supplied name from a JOIN: trimmed, capped at
 * {@link MAX_PLAYER_NAME_LENGTH}, and never blank.
 */
export function sanitizePlayerName(name: string): string {
  // Bounded before the regex runs, so a huge name costs a slice, not a scan.
  const cleaned = name
    .slice(0, MAX_PLAYER_NAME_LENGTH * 8)
    .replace(CONTROL_CHARACTERS, "");
  const trimmed = truncate(cleaned.trim(), MAX_PLAYER_NAME_LENGTH).trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_PLAYER_NAME;
}

/**
 * Normalizes the player-supplied avatar from a JOIN. Control characters are
 * removed; anything that is not then a non-empty string of at most
 * {@link MAX_PLAYER_AVATAR_BYTES} UTF-8 bytes is dropped.
 */
export function sanitizePlayerAvatar(avatar: unknown): string | undefined {
  if (typeof avatar !== "string") return undefined;
  // A string longer than the byte limit cannot fit, whatever it contains.
  if (avatar.length === 0 || avatar.length > MAX_PLAYER_AVATAR_BYTES * 4) {
    return undefined;
  }
  const cleaned = avatar.replace(CONTROL_CHARACTERS, "");
  if (cleaned.length === 0) return undefined;
  if (frameByteLength(cleaned) > MAX_PLAYER_AVATAR_BYTES) return undefined;
  return cleaned;
}

type ClientMessageOf<TType extends ClientMessage["type"]> = Extract<
  ClientMessage,
  { type: TType }
>;

export type ValidatedClientMessage =
  | {
      type: typeof MessageTypes.JOIN;
      payload: {
        name: string;
        secret?: unknown;
        avatar?: unknown;
        [key: string]: unknown;
      };
    }
  | ClientMessageOf<"ACTION">
  | ClientMessageOf<"PING">
  | ClientMessageOf<"ASSETS_LOADED">;

/**
 * Validates that an incoming message has the expected shape.
 * Returns true if the message has a processable client-message shape.
 */
export function isValidClientMessage(
  msg: unknown,
): msg is ValidatedClientMessage {
  if (typeof msg !== "object" || msg === null) return false;
  const m = msg as Record<string, unknown>;
  if (typeof m.type !== "string") return false;

  switch (m.type) {
    case MessageTypes.JOIN: {
      if (typeof m.payload !== "object" || m.payload === null) return false;
      const { name, avatar } = m.payload as Record<string, unknown>;
      return (
        typeof name === "string" &&
        (avatar === undefined || avatar === null || typeof avatar === "string")
      );
    }
    case MessageTypes.ACTION:
      return (
        typeof m.payload === "object" &&
        m.payload !== null &&
        typeof (m.payload as Record<string, unknown>).type === "string" &&
        (m.id === undefined ||
          (typeof m.id === "string" &&
            m.id.length > 0 &&
            m.id.length <= MAX_ACTION_ID_LENGTH))
      );
    case MessageTypes.PING:
      return (
        typeof m.payload === "object" &&
        m.payload !== null &&
        typeof (m.payload as Record<string, unknown>).id === "string" &&
        ((m.payload as Record<string, unknown>).id as string).length <=
          MAX_PING_ID_LENGTH &&
        typeof (m.payload as Record<string, unknown>).timestamp === "number"
      );
    case MessageTypes.ASSETS_LOADED:
      return m.payload === true;
    default:
      return false;
  }
}
