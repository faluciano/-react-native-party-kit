import { describe, expect, test } from "bun:test";
import { FailedJoinGuard } from "../src/join-guard";
import {
  DEFAULT_LIMITS,
  RELAY_CLOSE_POLICY,
  RelayErrorCodes,
  RelayMessageTypes,
  RelayRooms,
  type RelayConnection,
} from "../src/rooms";

function conn(id: string): RelayConnection & { sent: any[] } {
  const sent: any[] = [];
  return {
    id,
    sent,
    send(data: string) {
      sent.push(JSON.parse(data));
    },
  };
}

const data = (payload: string, to?: string) =>
  JSON.stringify({
    type: RelayMessageTypes.DATA,
    roomId: "R",
    to,
    data: payload,
  });
const join = JSON.stringify({ type: "JOIN_ROOM", roomId: "R" });

/** A relay with one room, on a clock the test moves. */
function room() {
  const clock = { now: 1_000 };
  const rooms = new RelayRooms({}, () => clock.now);
  const host = conn("host");
  rooms.handleMessage(
    host,
    JSON.stringify({ type: "CREATE_ROOM", roomId: "R" }),
  );
  host.sent.length = 0;
  return { rooms, host, clock };
}

describe("a host talking to an empty room", () => {
  test("is not relayed, tolerated briefly, then closed", () => {
    const { rooms, host } = room();
    for (let i = 0; i < DEFAULT_LIMITS.hostIdleMessagesPerWindow; i++) {
      expect(rooms.handleMessage(host, data("x"))).toBeNull();
    }
    expect(host.sent).toEqual([]);

    const close = rooms.handleMessage(host, data("x"));
    expect(close).toEqual({ code: RELAY_CLOSE_POLICY, reason: "Rate limited" });
    expect(host.sent.at(-1).code).toBe(RelayErrorCodes.RATE_LIMITED);
  });

  test("covers DATA_MULTI as well", () => {
    const { rooms, host } = room();
    const multi = JSON.stringify({
      type: RelayMessageTypes.DATA_MULTI,
      payloads: { nobody: "x" },
    });
    let close = null;
    for (let i = 0; i <= DEFAULT_LIMITS.hostIdleMessagesPerWindow; i++) {
      close = rooms.handleMessage(host, multi);
    }
    expect(close).not.toBeNull();
  });

  test("the budget is per window, and does not apply once a player is in", () => {
    const { rooms, host, clock } = room();
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < DEFAULT_LIMITS.hostIdleMessagesPerWindow; i++) {
        expect(rooms.handleMessage(host, data("x"))).toBeNull();
      }
      clock.now += DEFAULT_LIMITS.rateWindowMs + 1;
    }

    const phone = conn("p1");
    rooms.handleMessage(phone, join);
    for (let i = 0; i < 200; i++) {
      expect(rooms.handleMessage(host, data(`m${i}`))).toBeNull();
    }
    expect(phone.sent.filter((m) => m.type === "DATA")).toHaveLength(200);
  });
});

describe("the room's aggregate player budget", () => {
  test("forwards at most the budget per window, however many connections send", () => {
    const { rooms, host, clock } = room();
    const budget = DEFAULT_LIMITS.roomPlayerMessagesPerWindow;
    // More than the budget, spread over fresh connections so that no single
    // one comes near its own limit.
    const perPeer = 60;
    const peers = Math.ceil(budget / perPeer) + 5;
    for (let p = 0; p < peers; p++) {
      const phone = conn(`p${p}`);
      // Joins are rate-limited separately; spread them out.
      clock.now += 300;
      rooms.handleMessage(phone, join);
      // All the messages land inside one window.
      const at = clock.now;
      clock.now = 500_000;
      for (let i = 0; i < perPeer; i++)
        rooms.handleMessage(phone, data("ping"));
      clock.now = at;
      rooms.handleClose(phone);
    }
    const forwarded = host.sent.filter((m) => m.type === "DATA").length;
    expect(forwarded).toBe(budget);
    // Below the host's own budget, with room left for its broadcasts.
    expect(budget).toBeLessThan(DEFAULT_LIMITS.hostMessagesPerWindow);
  });

  test("recovers as soon as the window moves on, and closes nobody", () => {
    const { rooms, host, clock } = room();
    const phones = Array.from({ length: 16 }, (_, i) => conn(`p${i}`));
    for (const phone of phones) rooms.handleMessage(phone, join);

    // 16 players at 70 a second is over the room budget (1120 > 1000).
    for (const phone of phones) {
      for (let i = 0; i < 70; i++) {
        expect(rooms.handleMessage(phone, data("x"))).toBeNull();
      }
    }
    const first = host.sent.filter((m) => m.type === "DATA").length;
    expect(first).toBe(DEFAULT_LIMITS.roomPlayerMessagesPerWindow);

    clock.now += DEFAULT_LIMITS.rateWindowMs + 1;
    rooms.handleMessage(phones[0], data("after"));
    expect(host.sent.at(-1)).toMatchObject({ type: "DATA", data: "after" });
  });

  test("a full room at the runtime's own limit fits inside it", () => {
    expect(DEFAULT_LIMITS.maxPlayersPerRoom * 60).toBeLessThanOrEqual(
      DEFAULT_LIMITS.roomPlayerMessagesPerWindow,
    );
  });
});

describe("joins per room", () => {
  test("a burst beyond the limit is refused and that socket closed", () => {
    const { rooms, clock } = room();
    const limit = DEFAULT_LIMITS.joinsPerRoomWindow;
    for (let i = 0; i < limit; i++) {
      const phone = conn(`p${i}`);
      expect(rooms.handleMessage(phone, join)).toBeNull();
      rooms.handleClose(phone);
    }
    const refused = conn("late");
    expect(rooms.handleMessage(refused, join)).toEqual({
      code: RELAY_CLOSE_POLICY,
      reason: "Rate limited",
    });
    expect(refused.sent.at(-1).code).toBe(RelayErrorCodes.RATE_LIMITED);

    // The window slides: a phone that waits gets in.
    clock.now += DEFAULT_LIMITS.joinWindowMs + 1;
    const patient = conn("patient");
    expect(rooms.handleMessage(patient, join)).toBeNull();
    expect(patient.sent.at(-1).type).toBe(RelayMessageTypes.ROOM_JOINED);
  });

  test("a full room joining twice over is well inside the limit", () => {
    expect(DEFAULT_LIMITS.joinsPerRoomWindow).toBeGreaterThanOrEqual(
      DEFAULT_LIMITS.maxPlayersPerRoom * 2,
    );
  });
});

describe("FailedJoinGuard", () => {
  test("blocks an address after too many failed joins, for a while", () => {
    let now = 0;
    const guard = new FailedJoinGuard(3, 60_000, 60_000, () => now);
    for (let i = 0; i < 3; i++) guard.fail("1.2.3.4");
    expect(guard.blocked("1.2.3.4")).toBe(false);

    guard.fail("1.2.3.4");
    expect(guard.blocked("1.2.3.4")).toBe(true);
    expect(guard.blocked("5.6.7.8")).toBe(false);

    now += 60_001;
    expect(guard.blocked("1.2.3.4")).toBe(false);
  });

  test("forgets old failures, so a few typos a minute never add up", () => {
    let now = 0;
    const guard = new FailedJoinGuard(3, 60_000, 60_000, () => now);
    for (let i = 0; i < 20; i++) {
      guard.fail("1.2.3.4");
      now += 30_000;
    }
    expect(guard.blocked("1.2.3.4")).toBe(false);
  });

  test("sweep drops addresses with nothing recent", () => {
    let now = 0;
    const guard = new FailedJoinGuard(1, 1_000, 1_000, () => now);
    guard.fail("a");
    guard.fail("a");
    guard.fail("b");
    now += 5_000;
    guard.sweep();
    expect(guard.blocked("a")).toBe(false);
    // After a sweep, "b" starts from nothing: one failure does not block.
    guard.fail("b");
    expect(guard.blocked("b")).toBe(false);
  });
});
