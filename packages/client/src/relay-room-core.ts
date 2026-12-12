import { ErrorCodes } from "@couch-kit/core";
import { RelayErrorCodes } from "./relay-protocol";

/**
 * Canonical room code: upper-cased and stripped of spacing or punctuation that
 * people add when copying a code off a TV ("ab 12" and "AB-12" are `AB12`).
 */
export function normalizeRoomCode(input: string): string {
  return input.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

/**
 * Human-readable explanation for a terminal relay or host failure, or `null` if
 * the reason is unknown (an ordinary network drop, say, which the client will
 * retry).
 *
 * Pass `disconnectReason` from `useGameClient` or `GameClient.getSnapshot()`.
 */
export function describeRelayError(reason: string | null): string | null {
  switch (reason) {
    case RelayErrorCodes.ROOM_NOT_FOUND:
      return "That room isn't open. Check the code on the screen.";
    case RelayErrorCodes.ROOM_FULL:
      return "That room is full.";
    case ErrorCodes.JOIN_REJECTED:
      return "Unable to join this game.";
    case ErrorCodes.KICKED:
      return "You were removed from the game.";
    case RelayErrorCodes.HOST_LEFT:
      return "The host screen closed, so this game has ended.";
    case RelayErrorCodes.RATE_LIMITED:
      return "Too many messages, so the relay disconnected. Rejoin to keep playing.";
    case RelayErrorCodes.ROOM_EXISTS:
      return "That room is already hosted by another screen.";
    case RelayErrorCodes.SERVER_BUSY:
      return "The relay is busy. Try again in a moment.";
    case RelayErrorCodes.MESSAGE_TOO_LARGE:
    case RelayErrorCodes.MALFORMED:
    case RelayErrorCodes.NOT_IN_ROOM:
      return "The connection was rejected. Try rejoining.";
    default:
      return null;
  }
}
