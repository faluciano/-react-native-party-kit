import { describe, expect, test } from "bun:test";
import { rateLimitKey } from "../src/rate-key";

describe("rateLimitKey", () => {
  test("an IPv4 address is its own key", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
  });

  test("IPv6 addresses in one /64 share a key", () => {
    const a = rateLimitKey("2001:db8:12:34:aaaa:bbbb:cccc:dddd");
    const b = rateLimitKey("2001:0db8:0012:0034::1");
    expect(a).toBe("2001:db8:12:34::/64");
    expect(b).toBe(a);
  });

  test("a different /64 is a different key", () => {
    expect(rateLimitKey("2001:db8:12:35::1")).not.toBe(
      rateLimitKey("2001:db8:12:34::1"),
    );
  });

  test("expands a leading or trailing ::", () => {
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKey("2001:db8::")).toBe("2001:db8:0:0::/64");
  });

  test("an IPv4-mapped address is keyed as IPv4", () => {
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
});
