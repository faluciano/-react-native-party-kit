import { describe, expect, test } from "bun:test";
import { DEFAULT_SYNC_INTERVAL, MAX_SYNC_INTERVAL } from "@couch-kit/core";
import {
  TIME_SYNC_SAMPLE_WINDOW,
  TimeSyncTracker,
  bestTimeSyncSample,
  calculateTimeSync,
  nextSyncInterval,
  type TimeSyncState,
} from "../src/time-sync";
import { TransportReadyState, type ClientTransport } from "../src/transport";

describe("Time Synchronization", () => {
  test("calculateTimeSync should determine correct offset", () => {
    // Scenario:
    // Client sends ping at T=1000
    // Server receives (instantly for math simplicity) at T=2000 (so server is +1000 ahead)
    // Server processes instantly
    // Client receives pong at T=1020 (RTT = 20ms)

    const clientSend = 1000;
    const clientReceive = 1020;
    const serverTimeReported = 2010; // Server time when it processed it (approx middle)

    // Expected:
    // RTT = 20
    // Latency = 10
    // Expected Server Time (at client receive) = 2010 + 10 = 2020
    // Actual Client Time (at client receive) = 1020
    // Offset = 2020 - 1020 = 1000

    const { offset, rtt } = calculateTimeSync(
      clientSend,
      clientReceive,
      serverTimeReported,
    );

    expect(rtt).toBe(20);
    expect(offset).toBe(1000);
  });

  test("should handle negative offsets (client ahead of server)", () => {
    const clientSend = 2000;
    const clientReceive = 2020;
    const serverTimeReported = 1010; // Server is ~1000ms behind

    const { offset, rtt } = calculateTimeSync(
      clientSend,
      clientReceive,
      serverTimeReported,
    );

    expect(rtt).toBe(20);
    // Expected Server Time = 1010 + 10 = 1020
    // Client Time = 2020
    // Offset = 1020 - 2020 = -1000
    expect(offset).toBe(-1000);
  });
});

describe("sync interval backoff", () => {
  test("grows from the default and settles at the ceiling", () => {
    const schedule: number[] = [];
    let interval = DEFAULT_SYNC_INTERVAL;
    for (let i = 0; i < 5; i++) {
      schedule.push(interval);
      interval = nextSyncInterval(interval);
    }

    expect(schedule).toEqual([5_000, 10_000, 20_000, 30_000, 30_000]);
  });

  test("never exceeds the ceiling", () => {
    expect(nextSyncInterval(MAX_SYNC_INTERVAL)).toBe(MAX_SYNC_INTERVAL);
  });

  test("a settled table pings far less than the old fixed interval", () => {
    // The saving is the whole point: pings are the only traffic an idle table
    // generates, and each one costs a billed relay message in each direction.
    let elapsed = 0;
    let interval = DEFAULT_SYNC_INTERVAL;
    let pings = 1; // the immediate sync on connect
    while (elapsed + interval <= 3_600_000) {
      elapsed += interval;
      pings++;
      interval = nextSyncInterval(interval);
    }

    const fixed = 3_600_000 / DEFAULT_SYNC_INTERVAL;
    expect(pings).toBeLessThan(fixed / 5);
  });
});

describe("bestTimeSyncSample", () => {
  test("picks the offset measured with the lowest round trip", () => {
    expect(
      bestTimeSyncSample([
        { offset: 120, rtt: 80 },
        { offset: 100, rtt: 6 },
        { offset: 140, rtt: 200 },
      ]),
    ).toEqual({ offset: 100, rtt: 6 });
  });
});

describe("TimeSyncTracker", () => {
  function makeTransport(readyState: number = TransportReadyState.OPEN) {
    const sent: {
      type: string;
      payload: { id: string; timestamp: number };
    }[] = [];
    const transport: ClientTransport & { throwOnSend?: boolean } = {
      readyState,
      send(data: string) {
        if (transport.throwOnSend) throw new Error("closed");
        sent.push(JSON.parse(data));
      },
      close() {},
    };
    return { transport, sent };
  }

  test("sends initial PING on attach, updates offset/rtt on PONG, and ignores unknown ids", () => {
    const changes: TimeSyncState[] = [];
    const tracker = new TimeSyncTracker((s) => changes.push(s));
    const { transport, sent } = makeTransport();

    tracker.attach(transport);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe("PING");

    // Re-attaching the same transport is a no-op.
    tracker.attach(transport);
    expect(sent).toHaveLength(1);

    // Unknown PONG id is ignored.
    tracker.handlePong({
      id: "unknown",
      origTimestamp: 0,
      serverTime: Date.now(),
    });
    expect(changes).toHaveLength(0);

    // Matching PONG updates offset and rtt.
    const { id, timestamp } = sent[0].payload;
    tracker.handlePong({
      id,
      origTimestamp: timestamp,
      serverTime: Date.now() + 2_000,
    });
    expect(changes).toHaveLength(1);
    expect(tracker.clockOffset).toBeGreaterThan(1_900);
    expect(tracker.getServerTime() - Date.now()).toBeGreaterThan(1_900);

    // seedServerTime does not override once a real PONG sample exists.
    tracker.seedServerTime(Date.now() - 50_000);
    expect(tracker.clockOffset).toBeGreaterThan(1_900);

    tracker.detach();
  });

  test("seedServerTime works before any PONG and detach discards pending pings", () => {
    const tracker = new TimeSyncTracker();
    tracker.seedServerTime(Date.now() + 10_000);
    expect(tracker.clockOffset).toBeGreaterThan(9_900);

    // Non-open transport is not attached.
    const closed = makeTransport(TransportReadyState.CONNECTING);
    tracker.attach(closed.transport);
    expect(closed.sent).toHaveLength(0);

    // Detach clears pending pings so late PONGs are ignored.
    const open = makeTransport(TransportReadyState.OPEN);
    tracker.attach(open.transport);
    const ping = open.sent[0].payload;
    tracker.detach();
    tracker.handlePong({
      id: ping.id,
      origTimestamp: ping.timestamp,
      serverTime: Date.now() - 10_000,
    });
    expect(tracker.clockOffset).toBeGreaterThan(9_900);
    expect(TIME_SYNC_SAMPLE_WINDOW).toBe(8);
  });

  test("handles transport.send throwing without crashing", () => {
    const tracker = new TimeSyncTracker();
    const { transport } = makeTransport(TransportReadyState.OPEN);
    transport.throwOnSend = true;
    expect(() => tracker.attach(transport)).not.toThrow();
    tracker.detach();
  });
});
