/**
 * Slows down room-code guessing: an address whose joins keep failing with
 * `ROOM_NOT_FOUND` is refused new connections for a while.
 *
 * Room codes are 6 characters from a 32-letter alphabet, so a code is only as
 * hard to guess as the relay makes each guess slow. A person mistypes a code a
 * few times; a script tries thousands. The clock is injected for tests.
 */
export class FailedJoinGuard {
  private readonly failures = new Map<string, number[]>();
  private readonly blockedUntil = new Map<string, number>();

  constructor(
    /** Failed joins allowed per {@link windowMs} before the address is blocked. */
    private readonly maxFailures = 10,
    private readonly windowMs = 60_000,
    /** How long a blocked address is refused. */
    private readonly blockMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records a join against a room that does not exist. */
  fail(ip: string): void {
    const t = this.now();
    const hits = (this.failures.get(ip) ?? []).filter(
      (at) => at > t - this.windowMs,
    );
    hits.push(t);
    if (hits.length > this.maxFailures) {
      this.failures.delete(ip);
      this.blockedUntil.set(ip, t + this.blockMs);
      return;
    }
    this.failures.set(ip, hits);
  }

  /** Whether new connections from this address are refused right now. */
  blocked(ip: string): boolean {
    const until = this.blockedUntil.get(ip);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.blockedUntil.delete(ip);
    return false;
  }

  /** Forgets addresses with nothing recent, so the maps do not grow forever. */
  sweep(): void {
    const t = this.now();
    for (const [ip, until] of this.blockedUntil) {
      if (until <= t) this.blockedUntil.delete(ip);
    }
    for (const [ip, hits] of this.failures) {
      if (hits.every((at) => at <= t - this.windowMs)) this.failures.delete(ip);
    }
  }
}
