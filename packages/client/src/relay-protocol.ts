/**
 * Wire protocol for the cross-network **relay** transport.
 *
 * The relay is a small, game-agnostic WebSocket server that routes the existing
 * Couch Kit JSON protocol between a browser **display host** (which owns the
 * authoritative `GameHostRuntime`) and one or more **phones**, in a star
 * topology keyed by a room id. The relay never inspects game payloads — it only
 * tracks room membership and routes envelopes.
 *
 * These types are shared by the relay client transport (this package), the
 * reference display host, and the relay server so all three agree on the wire
 * format.
 */

/** Envelope/control message discriminators exchanged with the relay server. */
export const RelayMessageTypes = {
  /** Display → relay: create and host a room under `roomId`. */
  CREATE_ROOM: "CREATE_ROOM",
  /** Relay → display: room created; includes the display's own `peerId`. */
  ROOM_CREATED: "ROOM_CREATED",
  /** Relay → display: a dropped display took its room back; lists the phones still in it. */
  ROOM_RESUMED: "ROOM_RESUMED",
  /** Phone → relay: join an existing room. */
  JOIN_ROOM: "JOIN_ROOM",
  /** Relay → phone: joined; includes the phone's assigned `peerId`. */
  ROOM_JOINED: "ROOM_JOINED",
  /** Relay → display: a phone joined the room. */
  PEER_JOINED: "PEER_JOINED",
  /** Relay → display: a phone left the room. */
  PEER_LEFT: "PEER_LEFT",
  /** Bidirectional: carries an opaque Couch Kit JSON message as `data`. */
  DATA: "DATA",
  /** Display → relay: one frame carrying a different payload per phone. */
  DATA_MULTI: "DATA_MULTI",
  /** Relay → client: a protocol/room error. */
  ERROR: "ERROR",
} as const;

/** Error codes the relay may report in an {@link RelayErrorMessage}. */
export const RelayErrorCodes = {
  ROOM_NOT_FOUND: "ROOM_NOT_FOUND",
  ROOM_EXISTS: "ROOM_EXISTS",
  ROOM_FULL: "ROOM_FULL",
  NOT_IN_ROOM: "NOT_IN_ROOM",
  MESSAGE_TOO_LARGE: "MESSAGE_TOO_LARGE",
  MALFORMED: "MALFORMED",
  /** Connection exceeded the relay's per-connection message rate limit. */
  RATE_LIMITED: "RATE_LIMITED",
  /** Relay is at its room capacity. */
  SERVER_BUSY: "SERVER_BUSY",
  /**
   * The display hosting the room disconnected, so the room is gone. Never sent
   * as an `ERROR` frame: the relay closes each phone's socket with
   * {@link RELAY_CLOSE_HOST_LEFT} and the client transport reports this code as
   * the close reason.
   */
  HOST_LEFT: "HOST_LEFT",
} as const;

/**
 * WebSocket close code the relay uses when a room's host disconnects and its
 * phones are dropped with it.
 */
export const RELAY_CLOSE_HOST_LEFT = 4001;

/**
 * WebSocket close code the relay sends a host connection that another
 * connection has resumed the room from — typically the display's own previous
 * socket, which the relay had not yet noticed was dead.
 */
export const RELAY_CLOSE_HOST_REPLACED = 4002;

/**
 * How long the relay keeps a room whose display dropped without closing its
 * socket, waiting for it to resume. Phones stay connected meanwhile, and what
 * they send is held for the display (up to a bound).
 */
export const RELAY_HOST_RESUME_GRACE_MS = 30_000;

export type RelayErrorCode =
  (typeof RelayErrorCodes)[keyof typeof RelayErrorCodes];

/**
 * Display → relay: create and host a room — or, with `resumeToken`, take back
 * a room this display was hosting before its connection dropped.
 */
export interface CreateRoomMessage {
  type: typeof RelayMessageTypes.CREATE_ROOM;
  /**
   * Code to create. Omit it to have the relay pick one, which is what
   * displays do; required when resuming.
   */
  roomId?: string;
  /**
   * The token from this room's {@link RoomCreatedMessage}. Present only when
   * resuming; the relay then answers {@link RoomResumedMessage}, or
   * `ROOM_NOT_FOUND` if the room has already gone.
   */
  resumeToken?: string;
}

/** Relay → display: room created; `peerId` is the display's own id. */
export interface RoomCreatedMessage {
  type: typeof RelayMessageTypes.ROOM_CREATED;
  roomId: string;
  peerId: string;
  /**
   * The credential for resuming this room after a dropped connection. Sent
   * only to the host; anyone holding it can take the room over. Absent from
   * relays that predate resumption.
   */
  resumeToken?: string;
}

/**
 * Relay → display: the room is this connection's again. `peers` are the phones
 * in the room now — phones that left while the display was away are not in
 * it, and phones that arrived are. Anything phones sent meanwhile follows as
 * ordinary `DATA` frames.
 */
export interface RoomResumedMessage {
  type: typeof RelayMessageTypes.ROOM_RESUMED;
  roomId: string;
  peerId: string;
  peers: string[];
}

/** Phone → relay: join an existing room. */
export interface JoinRoomMessage {
  type: typeof RelayMessageTypes.JOIN_ROOM;
  roomId: string;
}

/** Relay → phone: joined; `peerId` is the phone's relay-assigned id. */
export interface RoomJoinedMessage {
  type: typeof RelayMessageTypes.ROOM_JOINED;
  roomId: string;
  peerId: string;
}

/** Relay → display: a phone joined; `peerId` becomes its connection id. */
export interface PeerJoinedMessage {
  type: typeof RelayMessageTypes.PEER_JOINED;
  roomId: string;
  peerId: string;
}

/** Relay → display: a phone left. */
export interface PeerLeftMessage {
  type: typeof RelayMessageTypes.PEER_LEFT;
  roomId: string;
  peerId: string;
}

/**
 * Bidirectional data envelope carrying an opaque Couch Kit JSON message.
 *
 * - Phone → relay: `data` only; the relay injects `from` and routes to the host.
 * - Relay → display: `from` = sending phone's `peerId`.
 * - Display → relay: `to` present = unicast to that phone; `to` absent =
 *   broadcast to every phone in the room.
 * - Relay → phone: `data` only.
 *
 * `data` is the already-serialized Couch Kit message string, so the relay
 * treats it as opaque.
 */
export interface DataMessage {
  type: typeof RelayMessageTypes.DATA;
  roomId: string;
  from?: string;
  to?: string;
  data: string;
}

/**
 * Display → relay: one envelope carrying a different payload per phone.
 *
 * `payloads` maps a phone's `peerId` to the already-serialized Couch Kit
 * message for that phone. The relay unpacks it into ordinary
 * {@link DataMessage} frames, so phones never see this type — it exists purely
 * so a projected game costs one inbound relay message per state change instead
 * of one per player. Peer ids the room does not know are skipped.
 *
 * Host-only: the relay rejects it from a phone.
 */
export interface DataMultiMessage {
  type: typeof RelayMessageTypes.DATA_MULTI;
  roomId: string;
  payloads: Record<string, string>;
}

/** Relay → client: a protocol/room error. */
export interface RelayErrorMessage {
  type: typeof RelayMessageTypes.ERROR;
  code: RelayErrorCode;
  message: string;
}

/** Any message a client may send to the relay. */
export type RelayClientMessage =
  CreateRoomMessage | JoinRoomMessage | DataMessage | DataMultiMessage;

/** Any message the relay may send to a client. */
export type RelayServerMessage =
  | RoomCreatedMessage
  | RoomResumedMessage
  | RoomJoinedMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | DataMessage
  | RelayErrorMessage;

/** Every relay wire message. */
export type RelayMessage = RelayClientMessage | RelayServerMessage;

/**
 * Builds the socket URL for a room: the configured relay URL with `/r/<roomId>`
 * appended.
 *
 * The room has to be in the URL, not just in the `CREATE_ROOM` / `JOIN_ROOM`
 * message, so that a relay can route the connection before reading any frames —
 * which is exactly what a per-room Cloudflare Durable Object must do. Relays
 * that keep every room in one process (the Bun reference server) ignore the
 * path, so this is safe to send to either.
 *
 * Passing no room code addresses {@link RELAY_MINT_PATH} instead, asking the
 * relay to allocate one; the code comes back in `ROOM_CREATED`.
 *
 * @param url - Base relay URL, e.g. `wss://relay.example.com`.
 * @param roomId - Room code to address, or omitted to have one minted.
 */
export function relayRoomUrl(url: string, roomId?: string): string {
  if (typeof url !== "string" || url.trim() === "") {
    // The usual cause is a build-time variable that was never set, which
    // would otherwise surface as "undefined is not an object".
    throw new Error(
      "relay url is required (is VITE_RELAY_URL, or your build's equivalent, set at build time?)",
    );
  }
  const trimmed = url.replace(/\/+$/, "");
  const [base, query] = trimmed.split("?", 2);
  const path =
    roomId === undefined
      ? `${base}${RELAY_MINT_PATH}`
      : `${base}/r/${encodeURIComponent(roomId)}`;
  return query ? `${path}?${query}` : path;
}

/**
 * Path that asks the relay to allocate a room code.
 *
 * Reserved, so it can never be mistaken for a room code. Single-process relays
 * ignore the path and mint from the `CREATE_ROOM` message alone; sharded relays
 * need it, because they must choose the shard before any frame arrives.
 */
export const RELAY_MINT_PATH = "/new";
