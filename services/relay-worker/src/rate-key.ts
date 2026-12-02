/**
 * The key an address is rate-limited under.
 *
 * An IPv4 address is its own key. An IPv6 address is keyed by its /64 prefix:
 * a single home or phone connection is handed a whole /64 (or more), so
 * keying by the full address would give anyone on IPv6 an unlimited supply of
 * fresh keys.
 */
export function rateLimitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  // An IPv4-mapped address (::ffff:203.0.113.7) is that IPv4 address.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1];

  const [head, tail] = ip.toLowerCase().split("::") as [string, string?];
  const headGroups = head === "" ? [] : head.split(":");
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups =
    tail === undefined
      ? headGroups
      : [
          ...headGroups,
          ...Array<string>(
            Math.max(0, 8 - headGroups.length - tailGroups.length),
          ).fill("0"),
          ...tailGroups,
        ];
  const prefix = groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
  return `${prefix}::/64`;
}
