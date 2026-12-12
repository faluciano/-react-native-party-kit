import {
  MessageTypes,
  generateId,
  DEFAULT_SYNC_INTERVAL,
  MAX_SYNC_INTERVAL,
  SYNC_BACKOFF_FACTOR,
  MAX_PENDING_PINGS,
} from "@couch-kit/core";
import { TransportReadyState, type ClientTransport } from "./transport";

/** Estimated clock offset and round-trip time between client and host. */
export interface TimeSyncState {
  /** Difference between server time and local time (ms). */
  offset: number;
  /** Latest measured Round Trip Time (ms). */
  rtt: number;
}

/** How many recent PING/PONG samples the clock offset is chosen from. */
export const TIME_SYNC_SAMPLE_WINDOW = 8;

/**
 * Picks the clock offset to use from recent samples: the one with the lowest
 * round trip. A round trip is rarely symmetric, and the error in an offset
 * estimate is bounded by half its RTT, so the fastest sample is the most
 * accurate — a single slow PONG (common over the relay) no longer drags
 * `getServerTime()` off by tens of milliseconds.
 *
 * @param samples - Recent samples, any order. Must not be empty.
 */
export function bestTimeSyncSample(
  samples: readonly TimeSyncState[],
): TimeSyncState {
  let best = samples[0];
  for (const sample of samples) {
    if (sample.rtt < best.rtt) best = sample;
  }
  return best;
}

/**
 * Computes the clock offset and round-trip time between client and server.
 *
 * Uses a simplified NTP-style calculation:
 * - RTT = clientReceiveTime - clientSendTime
 * - Offset = (serverTime + RTT/2) - clientReceiveTime
 *
 * @param clientSendTime - Timestamp (ms) when the PING was sent.
 * @param clientReceiveTime - Timestamp (ms) when the PONG was received.
 * @param serverTime - Server timestamp (ms) included in the PONG payload.
 * @returns An object with `offset` (ms to add to `Date.now()` for server time) and `rtt` (round-trip time in ms).
 */
export function calculateTimeSync(
  clientSendTime: number,
  clientReceiveTime: number,
  serverTime: number,
): TimeSyncState {
  const rtt = clientReceiveTime - clientSendTime;
  const latency = rtt / 2;
  const expectedServerTime = serverTime + latency;
  const offset = expectedServerTime - clientReceiveTime;

  return { offset, rtt };
}

/**
 * The interval to wait before the next PING, given the one just used.
 *
 * Grows geometrically to {@link MAX_SYNC_INTERVAL}: the first pings after
 * connecting are what converge the offset, and re-measuring it every few
 * seconds forever buys nothing — the clock difference does not move, while on a
 * relay transport each ping is a billed message in both directions and the only
 * traffic an idle table generates at all.
 *
 * @param current - Interval (ms) used for the ping just sent.
 * @returns The next interval, capped at {@link MAX_SYNC_INTERVAL}.
 */
export function nextSyncInterval(current: number): number {
  return Math.min(current * SYNC_BACKOFF_FACTOR, MAX_SYNC_INTERVAL);
}

/**
 * Framework-agnostic clock synchronizer between client and host.
 *
 * Periodically sends PING messages over an open {@link ClientTransport} (with
 * geometric backoff from {@link DEFAULT_SYNC_INTERVAL} to
 * {@link MAX_SYNC_INTERVAL}) and processes PONG responses to estimate clock
 * offset and round-trip time.
 */
export class TimeSyncTracker {
  private offset = 0;
  private currentRtt = 0;
  private readonly pings = new Map<string, number>();
  private readonly samples: TimeSyncState[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private transport: ClientTransport | null = null;
  private readonly onChange?: (state: TimeSyncState) => void;

  constructor(onChange?: (state: TimeSyncState) => void) {
    this.onChange = onChange;
  }

  /** Latest measured round-trip time (ms), or `0` before the first PONG. */
  get rtt(): number {
    return this.currentRtt;
  }

  /** Current estimated clock offset (`serverTime - localTime`, ms). */
  get clockOffset(): number {
    return this.offset;
  }

  /** Returns the estimated current server timestamp (ms). */
  getServerTime = (): number => {
    return Date.now() + this.offset;
  };

  /**
   * Starts periodic PING/PONG synchronization on an open transport.
   *
   * Backoff state resets per attachment, so a new socket — including a
   * reconnect — starts fast again. Passing `null` or a non-open transport
   * detaches any current transport without starting a new loop.
   */
  attach(transport: ClientTransport | null): void {
    if (this.transport === transport) return;
    this.detach();
    if (!transport || transport.readyState !== TransportReadyState.OPEN) return;

    this.transport = transport;
    let delay = DEFAULT_SYNC_INTERVAL;

    const sync = () => {
      if (
        this.transport !== transport ||
        transport.readyState !== TransportReadyState.OPEN
      ) {
        return;
      }

      // Prevent unbounded growth if PONGs are lost
      if (this.pings.size >= MAX_PENDING_PINGS) {
        const oldest = this.pings.keys().next().value;
        if (oldest !== undefined) this.pings.delete(oldest);
      }

      const id = generateId();
      const timestamp = Date.now();
      this.pings.set(id, timestamp);

      try {
        transport.send(
          JSON.stringify({
            type: MessageTypes.PING,
            payload: { id, timestamp },
          }),
        );
      } catch {
        this.pings.delete(id);
        return;
      }

      delay = nextSyncInterval(delay);
      this.timer = setTimeout(sync, delay);
    };

    // Initial sync
    sync();
  }

  /** Stops periodic PINGs and discards pending pings for the detached socket. */
  detach(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pings.clear();
    this.transport = null;
  }

  /** Processes an inbound PONG payload from the host. */
  handlePong = (payload: {
    id: string;
    origTimestamp: number;
    serverTime: number;
  }): void => {
    const now = Date.now();
    const sentTime = this.pings.get(payload.id);

    if (sentTime !== undefined) {
      const sample = calculateTimeSync(sentTime, now, payload.serverTime);
      this.pings.delete(payload.id);
      this.samples.push(sample);
      if (this.samples.length > TIME_SYNC_SAMPLE_WINDOW) this.samples.shift();
      // `rtt` reports the latest measurement (current latency); the offset
      // comes from the most accurate recent sample.
      this.offset = bestTimeSyncSample(this.samples).offset;
      this.currentRtt = sample.rtt;
      this.onChange?.({ offset: this.offset, rtt: this.currentRtt });
    }
  };

  /**
   * A rough offset from a server timestamp that arrived without a matching
   * PING (the `serverTime` in WELCOME). Used only until the first PONG, so
   * `getServerTime()` is close from the start — and stays close when PING/PONG
   * sync is turned off. Ignores the one-way latency.
   */
  seedServerTime = (serverTime: number): void => {
    if (this.samples.length > 0) return;
    this.offset = serverTime - Date.now();
    this.onChange?.({ offset: this.offset, rtt: this.currentRtt });
  };
}
