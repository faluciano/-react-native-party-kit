/**
 * One room = one Durable Object.
 *
 * The routing logic is the same {@link RelayRooms} core the Bun relay uses, so
 * the wire protocol is identical; this class only supplies the transport and
 * the hibernation lifecycle.
 *
 * Hibernation is what makes this nearly free: an idle room (a lobby waiting for
 * players, a table between turns) is evicted from memory while its WebSockets
 * stay open, and evicted objects are not billed for duration. That works here
 * because the relay holds no game state — the browser display owns the game.
 * Who is in the room is recoverable from the sockets themselves on wake. The
 * one thing that is not is the room's resume state (its token, and whether its
 * display is away), so that alone is persisted, in synchronous KV storage.
 */

import {
  DEFAULT_LIMITS,
  MAX_MESSAGE_BYTES,
  RELAY_CLOSE_POLICY,
  RelayErrorCodes,
  RelayMessageTypes,
  RelayRooms,
  normalizeRoomId,
  type RelayConnection,
  type RoomResumeState,
} from "../../relay/src/rooms";

/** KV key holding this room's {@link RoomResumeState}. */
const RESUME_STATE_KEY = "resume";

/**
 * Header carrying a candidate room code from the router to the object that
 * would own it. Declared here, with the object that answers it, because the
 * router already imports this module.
 */
export const ASSIGNED_CODE_HEADER = "X-Assigned-Room";

/**
 * Header carrying the code a socket was routed by — `/r/CODE`, or the code
 * claimed for it on `/new`. Set by the router only (it drops any copy a client
 * sends), so the object knows which room it is, and can refuse a CREATE_ROOM or
 * JOIN_ROOM that names another one.
 */
export const ROUTED_CODE_HEADER = "X-Routed-Room";

/**
 * Sockets one room accepts beyond a full house (16 players and a display).
 * Room for phones whose dead sockets have not been noticed yet, and for a
 * display resuming while its old socket lingers — but bounded, so one address
 * cannot park thousands of idle sockets in a live room's single thread.
 */
const SOCKET_SLACK = 16;
const DEFAULT_MAX_SOCKETS = DEFAULT_LIMITS.maxPlayersPerRoom + 1 + SOCKET_SLACK;

/**
 * How long a room with stored resume state but no reason to wake may sit
 * before an alarm checks on it. A restart (a deploy, a runtime move) drops a
 * connected display's socket without any close event, so nothing would ever
 * start its grace period: the stored state, and the code, would stay taken
 * forever. The backstop wakes the object, whose restore notices the display is
 * gone and starts the grace period; a room still in use just re-arms it.
 */
const DEFAULT_BACKSTOP_MS = 12 * 60 * 60 * 1000;

/**
 * Optional overrides, for tests: wrangler.jsonc sets neither, so production
 * runs on the defaults above.
 */
interface RoomEnv {
  MAX_SOCKETS_PER_ROOM?: string;
  RESUME_BACKSTOP_MS?: string;
  UNJOINED_TIMEOUT_MS?: string;
}

/**
 * How long a socket may stay connected without creating or joining the room.
 * A real client does one or the other at once. Idle sockets would otherwise
 * fill the room's capacity and lock out phones, and the display trying to
 * resume. Enforced when the next socket arrives (see {@link RelayRoom.fetch}):
 * a hibernating object cannot keep a timer per socket.
 */
const DEFAULT_UNJOINED_TIMEOUT_MS = 10_000;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Per-socket state that must outlive hibernation. */
interface Attachment {
  peerId: string;
  roomId?: string;
  role?: "host" | "player";
  /**
   * Code the router claimed for this socket, before the core has seen a
   * `CREATE_ROOM`. Kept on the socket rather than in storage so an object that
   * hibernates and wakes still knows what it was called, with no writes and
   * nothing to clean up.
   */
  assignedCode?: string;
  /** See {@link ROUTED_CODE_HEADER}. */
  routedCode?: string;
  /** When the socket was accepted (ms). Absent on sockets from before this existed. */
  acceptedAt?: number;
}

export class RelayRoom implements DurableObject {
  private core: RelayRooms | null = null;
  /** The code this object answers to, once anything has told us. */
  private roomId: string | null = null;
  /** Last resume state written, serialized, to skip redundant writes. */
  private persisted: string | null | undefined;
  /** When the expiry alarm is set for, to skip redundant sets. */
  private alarmAt: number | null | undefined;
  /** Whether {@link RelayRoom.alarmAt} is the backstop, not a grace expiry. */
  private alarmIsBackstop = false;
  private readonly maxSockets: number;
  private readonly backstopMs: number;
  private readonly unjoinedTimeoutMs: number;
  /**
   * Pending while a display is away. A scheduled callback cannot survive
   * hibernation, so its mere existence keeps this object in memory — which is
   * the point: the phone messages held for the display live in memory only.
   * It also ends the room on time; the alarm is the backstop for an eviction.
   */
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    env: RoomEnv,
  ) {
    this.maxSockets = positiveInt(
      env.MAX_SOCKETS_PER_ROOM,
      DEFAULT_MAX_SOCKETS,
    );
    this.backstopMs = positiveInt(env.RESUME_BACKSTOP_MS, DEFAULT_BACKSTOP_MS);
    this.unjoinedTimeoutMs = positiveInt(
      env.UNJOINED_TIMEOUT_MS,
      DEFAULT_UNJOINED_TIMEOUT_MS,
    );
  }

  /**
   * Closes sockets that connected and then never created or joined the room.
   * Run as each new socket arrives, so the ones that would be turned away at
   * capacity (a phone, or the display resuming) find the room they are owed.
   */
  private sweepUnjoined(): void {
    const cutoff = Date.now() - this.unjoinedTimeoutMs;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attachment(ws);
      if (!att || att.roomId || att.acceptedAt === undefined) continue;
      if (att.acceptedAt > cutoff) continue;
      try {
        ws.close(RELAY_CLOSE_POLICY, "Did not join a room");
      } catch {
        // Already closed from the other side.
      }
    }
  }

  /**
   * Routing table for this room, rebuilt from the live sockets on first use
   * after a wake. `maxRooms: 1` because a Durable Object *is* one room.
   */
  private rooms(): RelayRooms {
    if (this.core) return this.core;

    // The core's default minting scans a table of every room, which a single
    // room cannot do. The router claimed a code for the socket that asked to
    // mint, so hand back that socket's claim — and only that socket's: a phone
    // that joined by code carries no claim and gets nothing to open.
    const core = new RelayRooms({ maxRooms: 1 }, Date.now, (conn) =>
      this.claimedCode(conn.id),
    );
    const entries: {
      conn: RelayConnection;
      roomId: string;
      role: "host" | "player";
    }[] = [];

    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attachment(ws);
      if (att?.roomId && att.role) {
        entries.push({
          conn: this.connection(ws, att.peerId),
          roomId: att.roomId,
          role: att.role,
        });
        this.roomId = att.roomId;
      }
    }
    const saved = this.savedResumeState();
    if (saved) this.roomId = saved.roomId;
    if (entries.length > 0 || saved)
      core.restore(entries, saved ? [saved] : []);
    this.persisted = saved ? JSON.stringify(saved) : null;

    this.core = core;
    return core;
  }

  private savedResumeState(): RoomResumeState | undefined {
    return this.ctx.storage.kv.get<RoomResumeState>(RESUME_STATE_KEY);
  }

  /**
   * Brings storage in line with the core after anything that may have changed
   * the room: persists its resume state (or wipes storage once the room is over),
   * and points the alarm at the moment a display that dropped runs out of time
   * to come back. An alarm, unlike a timer, fires even if this object
   * hibernates in the meantime. While resume state is stored and no display is
   * away, the alarm is the far-off backstop instead (see
   * {@link DEFAULT_BACKSTOP_MS}).
   */
  private async sync(): Promise<void> {
    const core = this.rooms();
    const state =
      this.roomId === null ? undefined : core.resumeStateOf(this.roomId);
    const serialized = state ? JSON.stringify(state) : null;
    if (serialized !== this.persisted) {
      // Recorded before the await below, so an overlapping sync() does not
      // repeat the write.
      this.persisted = serialized;
      if (state) this.ctx.storage.kv.put(RESUME_STATE_KEY, state);
      // Deleting the key alone would leave this object's (empty) database
      // behind forever, one per room code ever used. deleteAll is what hands
      // the storage back, so an ended room costs nothing.
      else await this.ctx.storage.deleteAll();
    }

    const expiry = core.nextExpiryAt();
    let target: number | null;
    if (expiry !== null) target = expiry;
    else if (serialized === null) target = null;
    // An armed backstop is left alone, so activity does not cost a storage
    // write per message.
    else if (this.alarmIsBackstop && typeof this.alarmAt === "number")
      target = this.alarmAt;
    else target = Date.now() + this.backstopMs;
    this.alarmIsBackstop = expiry === null && target !== null;

    if (target !== this.alarmAt) {
      if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
      this.alarmAt = target;
      if (target === null) {
        await this.ctx.storage.deleteAlarm();
      } else {
        await this.ctx.storage.setAlarm(target);
        // Only a grace expiry gets a timer: it keeps this object in memory,
        // which the backstop must not do to an idle room.
        if (expiry !== null) {
          this.expiryTimer = setTimeout(
            () => {
              this.expiryTimer = null;
              void this.alarm();
            },
            Math.max(0, expiry - Date.now()),
          );
        }
      }
    }
  }

  async alarm(): Promise<void> {
    // Runs from the timer or the alarm, whichever fires first; the second is
    // a harmless no-op, or gets rescheduled by sync() if the room is still
    // waiting.
    this.alarmAt = undefined;
    this.alarmIsBackstop = false;
    this.rooms().expireAbandonedRooms();
    await this.sync();
  }

  /** The code the router claimed for one socket, read back off its attachment. */
  private claimedCode(peerId: string): string | null {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.attachment(ws);
      if (att?.peerId === peerId) return att.assignedCode ?? null;
    }
    return null;
  }

  /**
   * Whether this object already represents a live room.
   *
   * Hibernated sockets are still returned here, so a room that is merely idle
   * — a lobby waiting for players — correctly counts as occupied. When the last
   * socket goes, the object empties and its code becomes available again, which
   * is what keeps the keyspace from filling up with nothing.
   */
  private occupied(): boolean {
    // A room whose display dropped may have no sockets at all — a lobby with no
    // phones yet — and is still taken until the display gives up on it.
    return (
      this.ctx.getWebSockets().length > 0 ||
      this.savedResumeState() !== undefined
    );
  }

  private attachment(ws: WebSocket): Attachment | null {
    try {
      return (ws.deserializeAttachment() as Attachment | null) ?? null;
    } catch {
      return null;
    }
  }

  private connection(ws: WebSocket, id: string): RelayConnection {
    return {
      id,
      send: (data: string) => {
        try {
          ws.send(data);
        } catch {
          // Socket died between routing and send; the close handler cleans up.
        }
      },
      close: (code: number, reason: string) => {
        try {
          ws.close(code, reason);
        } catch {
          // Already closed from the other side.
        }
      },
    };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    // A claim for a code this object cannot give out. Refusing here — before
    // any socket is accepted — is the whole collision check: this object runs
    // single-threaded, so no concurrent claim can slip between the test and
    // the accept below.
    const assignedCode = request.headers.get(ASSIGNED_CODE_HEADER);
    if (assignedCode !== null && this.occupied()) {
      return new Response("Room code taken", { status: 409 });
    }

    // Sockets are accepted before they say anything, so without a cap one
    // address could keep opening them into a live room (each one costs this
    // single-threaded object a NOT_IN_ROOM reply per message it sends).
    // Sockets that never joined are cleared out first, so idle ones cannot
    // hold the room's capacity against a phone or a resuming display. A
    // socket being closed may still be listed, so count the live ones.
    this.sweepUnjoined();
    const open = this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN).length;
    if (open >= this.maxSockets) {
      return new Response("Room is at capacity", { status: 503 });
    }
    const routedCode = request.headers.get(ROUTED_CODE_HEADER);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // acceptWebSocket (not server.accept) is what opts this object into
    // hibernation: the runtime keeps the socket while evicting us.
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      peerId: crypto.randomUUID(),
      acceptedAt: Date.now(),
      ...(assignedCode !== null ? { assignedCode } : {}),
      ...(routedCode !== null ? { routedCode } : {}),
    } satisfies Attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const att = this.attachment(ws);
    if (!att) return;

    const raw =
      typeof message === "string" ? message : new TextDecoder().decode(message);

    // Before a socket is in a room, it may only name the room it was routed
    // to. Otherwise `/r/AAA` with CREATE_ROOM {roomId: "ZZZ"} would open a room
    // inside AAA's object that no phone could ever reach.
    if (!att.roomId && this.namesAnotherRoom(ws, att, raw)) return;

    const core = this.rooms();
    const close = core.handleMessage(this.connection(ws, att.peerId), raw);

    // The role is only known once CREATE_ROOM / JOIN_ROOM has been handled.
    // Persist it so a wake can rebuild the routing table.
    const mem = core.membershipOf(att.peerId);
    if (mem) this.roomId = mem.roomId;
    if (mem && (att.roomId !== mem.roomId || att.role !== mem.role)) {
      ws.serializeAttachment({
        ...att,
        roomId: mem.roomId,
        role: mem.role,
      } satisfies Attachment);
    }

    // Abusive load and dead-end joins are both shed by closing the socket. This
    // matters more here than on the Bun relay: a join against a code no display
    // ever created still routes to a Durable Object, and leaving that socket
    // open would keep the object alive for a room that does not exist.
    if (close) ws.close(close.code, close.reason);
    await this.sync();
  }

  /**
   * Refuses (and closes) a CREATE_ROOM or JOIN_ROOM naming a code other than
   * the one this socket was routed by. Terminal, like a wrong code: no later
   * message on this socket can fix it, and closing it is what keeps the check
   * from being a way around the core's rate limit.
   */
  private namesAnotherRoom(
    ws: WebSocket,
    att: Attachment,
    raw: string,
  ): boolean {
    if (!att.routedCode || raw.length > MAX_MESSAGE_BYTES) return false;
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return false;
    }
    if (typeof msg !== "object" || msg === null) return false;
    const { type, roomId } = msg as { type?: unknown; roomId?: unknown };
    if (
      (type !== RelayMessageTypes.CREATE_ROOM &&
        type !== RelayMessageTypes.JOIN_ROOM) ||
      typeof roomId !== "string" ||
      roomId === "" ||
      normalizeRoomId(roomId) === att.routedCode
    ) {
      return false;
    }

    const conn = this.connection(ws, att.peerId);
    // A join gets the same answer as any unknown code, so it reveals nothing.
    const [code, message] =
      type === RelayMessageTypes.JOIN_ROOM
        ? [RelayErrorCodes.ROOM_NOT_FOUND, "Room not found"]
        : [RelayErrorCodes.MALFORMED, "Room code does not match the address"];
    conn.send(JSON.stringify({ type: RelayMessageTypes.ERROR, code, message }));
    conn.close?.(RELAY_CLOSE_POLICY, message);
    return true;
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
  ): Promise<void> {
    // 1006: the socket died without a close frame — a dropped network, not a
    // display deciding to leave — so its room waits for it to resume.
    this.drop(ws, code === 1006);

    // Complete the closing handshake. When a client calls close(), the
    // hibernation API hands us the frame and expects *us* to close our side; if
    // we don't, the client sits in CLOSING until its own timeout and never gets
    // an onclose. That is what made a wrong room code look like an endless
    // "connecting" instead of a prompt, explainable failure.
    //
    // 1005 (no status) and 1006 (abnormal) are not sendable on the wire.
    try {
      const sendable = code >= 1000 && code !== 1005 && code !== 1006;
      if (sendable) ws.close(code, reason);
      else ws.close();
    } catch {
      // Already closed from the other side; nothing to complete.
    }
    await this.sync();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.drop(ws, true);
    await this.sync();
  }

  private drop(ws: WebSocket, abnormal: boolean): void {
    const att = this.attachment(ws);
    if (!att) return;
    this.rooms().handleClose(this.connection(ws, att.peerId), { abnormal });
  }
}
