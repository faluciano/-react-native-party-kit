import { requireOptionalNativeModule } from "expo";
import * as Network from "expo-network";

/** One IPv4 address of one of the TV's network interfaces that is up. */
export interface NetworkInterfaceAddress {
  /** Interface name, e.g. `eth0`, `wlan0`, `tun0`. */
  name: string;
  /** Dotted IPv4 address. */
  address: string;
  /** A point-to-point link: a VPN tunnel, not the LAN. */
  pointToPoint: boolean;
}

/** The `CouchKitNetwork` Expo module (`android/`). Android only. */
interface CouchKitNetworkModule {
  /** The IPv4 addresses of the interfaces that are up, loopback excluded. */
  getNetworkInterfaces(): Promise<NetworkInterfaceAddress[]>;
}

/** Interface names a VPN or other tunnel uses: never the LAN phones are on. */
const TUNNEL_NAME = /^(tun|tap|wg|ppp|ipsec|utun|tailscale|zt)/i;

/** Interface names of the TV's own LAN link (Ethernet or Wi-Fi). */
const LAN_NAME = /^(eth|wlan|en|wl)/i;

function octets(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) =>
    /^\d{1,3}$/.test(part) ? Number(part) : NaN,
  );
  return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

/** An address a phone could be told to open: not unspecified, loopback or link-local. */
function isUsable(address: string): boolean {
  const o = octets(address);
  if (!o) return false;
  if (o[0] === 0 || o[0] === 127) return false;
  return !(o[0] === 169 && o[1] === 254);
}

/** RFC 1918: the ranges home routers hand out. */
function isPrivate(address: string): boolean {
  const [a, b] = octets(address) ?? [];
  return (
    a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168)
  );
}

/** 100.64.0.0/10, carrier-grade NAT: where Tailscale puts its addresses. */
function isSharedAddressSpace(address: string): boolean {
  const [a, b] = octets(address) ?? [];
  return a === 100 && b! >= 64 && b! <= 127;
}

function isTunnel(entry: NetworkInterfaceAddress): boolean {
  return (
    entry.pointToPoint ||
    TUNNEL_NAME.test(entry.name) ||
    isSharedAddressSpace(entry.address)
  );
}

/** Lower is better. */
function rank(entry: NetworkInterfaceAddress): number {
  if (isTunnel(entry)) return 4;
  const lanName = LAN_NAME.test(entry.name) ? 0 : 1;
  return (isPrivate(entry.address) ? 0 : 2) + lanName;
}

/**
 * The address phones on the LAN should be given, out of the TV's interfaces.
 *
 * A private address on Ethernet or Wi-Fi wins; a VPN tunnel (Tailscale, a
 * WireGuard app) comes last, so a TV running one still advertises its LAN
 * address. A tunnel is returned only when nothing else is up. Ties keep the
 * order the system listed them in.
 */
export function pickLanAddress(
  entries: readonly NetworkInterfaceAddress[],
): string | null {
  const usable = entries.filter((entry) => isUsable(entry.address));
  let best: NetworkInterfaceAddress | null = null;
  for (const entry of usable) {
    if (best === null || rank(entry) < rank(best)) best = entry;
  }
  return best?.address ?? null;
}

async function fromNativeInterfaces(): Promise<string | null> {
  const native =
    requireOptionalNativeModule<CouchKitNetworkModule>("CouchKitNetwork");
  if (typeof native?.getNetworkInterfaces !== "function") return null;
  try {
    return pickLanAddress(await native.getNetworkInterfaces());
  } catch (error) {
    console.warn("[CouchKit] Failed to list network interfaces:", error);
    return null;
  }
}

async function fromExpoNetwork(): Promise<string | null> {
  try {
    const ip = await Network.getIpAddressAsync();
    return ip && isUsable(ip) ? ip : null;
  } catch (error) {
    console.warn("[CouchKit] Failed to get IP address:", error);
    return null;
  }
}

/**
 * The TV's address on the LAN, for the controller URL and QR code.
 *
 * Asks the native module for every interface and picks with
 * {@link pickLanAddress}. `expo-network` alone reports whichever interface
 * Android lists first, which is the VPN's when one is connected. Falls back to
 * `expo-network` when the module is missing or reports nothing usable.
 */
export async function getBestIpAddress(): Promise<string | null> {
  return (await fromNativeInterfaces()) ?? (await fromExpoNetwork());
}
