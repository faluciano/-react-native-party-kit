import {
  TransportReadyState,
  type ClientTransport,
  type CreateClientTransport,
} from "./transport";
import {
  RELAY_CLOSE_HOST_LEFT,
  RelayErrorCodes,
  RelayMessageTypes,
  relayRoomUrl,
  type RelayServerMessage,
} from "./relay-protocol";

/** Options for {@link createRelayTransport} / {@link RelayClientTransport}. */
export interface RelayTransportOptions {
  /** WebSocket URL of the relay server (e.g. `wss://relay.example.com`). */
  url: string;
  /** Room code identifying the display host to connect to. */
  roomId: string;
  /**
   * Called for a relay error that does not end the session — the relay
   * dropped one frame (`MESSAGE_TOO_LARGE`, `MALFORMED`, ...) and kept the
   * socket open. Errors that do end it arrive as a terminal close instead,
   * with the relay's code as the reason.
   */
  onRelayError?: (code: string, message: string) => void;
}

/**
 * Relay errors that end the session after the room was joined. Before
 * `ROOM_JOINED` every error is terminal: the join itself was refused.
 * `RATE_LIMITED` is listed because the relay closes the socket right after it.
 */
const TERMINAL_AFTER_JOIN: ReadonlySet<string> = new Set([
  RelayErrorCodes.ROOM_NOT_FOUND,
  RelayErrorCodes.RATE_LIMITED,
]);

/**
 * Terminal close code (WebSocket policy violation). `close()` can't be called
 * with reserved codes like 1008, so the transport reports this to the client
 * directly via `onclose` while closing the socket with a permitted code.
 */
const POLICY_CLOSE_CODE = 1008;

/**
 * A {@link ClientTransport} that reaches the display host through the
 * cross-network relay instead of a direct LAN WebSocket.
 *
 * It opens a WebSocket to the relay, joins `roomId`, and then presents the same
 * open/message/close surface as the default transport — wrapping each outbound
 * game message in a relay `DATA` envelope and unwrapping inbound ones. Room-level
 * failures (unknown/full room) are surfaced as a terminal close so the client's
 * reconnect logic does not hammer a room that will never accept it; errors about
 * a single frame once joined leave the session open (see `onRelayError`).
 */
export class RelayClientTransport implements ClientTransport {
  private readonly ws: WebSocket;
  private readonly roomId: string;
  private readonly onRelayError?: (code: string, message: string) => void;
  /**
   * One session secret per relay and room. Anyone can open a relay room and
   * share its link; a secret shared across rooms would let that room's display
   * collect it and rejoin the player's real room as them.
   */
  readonly sessionScope: string;
  private state: number = TransportReadyState.CONNECTING;
  /** When set, the code reported to `onclose` instead of the raw socket code. */
  private pendingCloseCode: number | null = null;
  /**
   * Relay error code (e.g. `ROOM_NOT_FOUND`) behind a terminal close, reported
   * as the close `reason` so the UI can say what actually went wrong instead of
   * showing an indefinite "connecting".
   */
  private pendingCloseReason: string | null = null;

  onopen?: () => void;
  onmessage?: (data: string) => void;
  onclose?: (code: number, reason?: string) => void;
  onerror?: (error?: unknown) => void;

  constructor(options: RelayTransportOptions) {
    // Before anything else, so a missing url reads as that.
    const socketUrl = relayRoomUrl(options.url, options.roomId);
    this.roomId = options.roomId;
    this.onRelayError = options.onRelayError;
    this.sessionScope = `relay:${options.url}#${options.roomId.toUpperCase()}`;
    this.ws = new WebSocket(socketUrl);

    this.ws.onopen = () => {
      // The relay socket is up; ask to join the room. The transport is not yet
      // "open" to the client until the relay confirms with ROOM_JOINED.
      this.ws.send(
        JSON.stringify({
          type: RelayMessageTypes.JOIN_ROOM,
          roomId: this.roomId,
        }),
      );
    };

    this.ws.onmessage = (event: MessageEvent) => {
      let msg: RelayServerMessage;
      try {
        msg = JSON.parse(event.data as string) as RelayServerMessage;
      } catch {
        return;
      }
      this.handleRelayMessage(msg);
    };

    this.ws.onclose = (event: CloseEvent) => {
      this.state = TransportReadyState.CLOSED;
      // The host leaving ends the room: retrying the same code can only come
      // back ROOM_NOT_FOUND, so report it as terminal with a reason the UI can
      // explain.
      if (
        this.pendingCloseCode === null &&
        event.code === RELAY_CLOSE_HOST_LEFT
      ) {
        this.pendingCloseCode = POLICY_CLOSE_CODE;
        this.pendingCloseReason = RelayErrorCodes.HOST_LEFT;
      }
      const code = this.pendingCloseCode ?? event.code;
      this.onclose?.(code, this.pendingCloseReason ?? event.reason);
    };

    this.ws.onerror = (event) => this.onerror?.(event);
  }

  get readyState(): number {
    return this.state;
  }

  send(data: string): void {
    if (this.state !== TransportReadyState.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: RelayMessageTypes.DATA,
        roomId: this.roomId,
        data,
      }),
    );
  }

  close(code?: number, reason?: string): void {
    this.state = TransportReadyState.CLOSING;
    // WebSocket.close only permits 1000 or 3000-4999; pass through only those.
    if (
      code !== undefined &&
      (code === 1000 || (code >= 3000 && code <= 4999))
    ) {
      this.ws.close(code, reason);
    } else {
      this.ws.close();
    }
  }

  private handleRelayMessage(msg: RelayServerMessage): void {
    switch (msg.type) {
      case RelayMessageTypes.ROOM_JOINED:
        this.state = TransportReadyState.OPEN;
        this.onopen?.();
        break;
      case RelayMessageTypes.DATA:
        this.onmessage?.(msg.data);
        break;
      case RelayMessageTypes.ERROR:
        // Once joined, most relay errors are about one frame (too large,
        // malformed) and the relay keeps the socket open: ending the session
        // over them would strand the player, since a 1008 is never retried.
        // `onerror` is not used for these — to the client it means the
        // connection failed.
        if (
          this.state === TransportReadyState.OPEN &&
          !TERMINAL_AFTER_JOIN.has(msg.code)
        ) {
          this.onRelayError?.(msg.code, msg.message);
          break;
        }
        // Room-level failures are terminal: report a policy close so the client
        // does not attempt to reconnect, then close the underlying socket. The
        // relay's code travels along as the reason — "ROOM_NOT_FOUND" is
        // actionable ("check the code"), a silent hang is not.
        this.pendingCloseCode = POLICY_CLOSE_CODE;
        this.pendingCloseReason = msg.code;
        this.ws.close();
        break;
      // PEER_JOINED / PEER_LEFT / ROOM_CREATED are host-facing; ignored here.
    }
  }
}

/**
 * Build a {@link CreateClientTransport} factory for `useGameClient` that
 * connects through the relay.
 *
 * @example
 * ```tsx
 * useGameClient({
 *   reducer,
 *   initialState,
 *   createTransport: createRelayTransport({ url: RELAY_URL, roomId }),
 * });
 * ```
 */
export function createRelayTransport(
  options: RelayTransportOptions,
): CreateClientTransport {
  return () => new RelayClientTransport(options);
}
