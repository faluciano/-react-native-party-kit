import {
  network,
  nativeModuleState,
  networkInterfaces,
  resetNativeFakes,
} from "./helpers/native-fakes";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

// Loaded after the native mocks are registered.
const { getBestIpAddress, pickLanAddress } = await import("../src/network");

const originalWarn = console.warn;

beforeEach(resetNativeFakes);
afterEach(() => {
  console.warn = originalWarn;
});

const eth = { name: "eth0", address: "192.168.4.40", pointToPoint: false };
const wlan = { name: "wlan0", address: "10.0.0.7", pointToPoint: false };
// What the Tailscale app adds on a Google TV.
const tailscale = {
  name: "tun1",
  address: "100.114.210.75",
  pointToPoint: true,
};

describe("pickLanAddress", () => {
  test("prefers the LAN over a VPN listed first", () => {
    expect(pickLanAddress([tailscale, eth])).toBe("192.168.4.40");
  });

  test("ranks a tunnel last by name or address, not only by the point-to-point flag", () => {
    expect(pickLanAddress([{ ...tailscale, pointToPoint: false }, wlan])).toBe(
      "10.0.0.7",
    );
    expect(
      pickLanAddress([
        { name: "wg0", address: "10.8.0.2", pointToPoint: false },
        wlan,
      ]),
    ).toBe("10.0.0.7");
  });

  test("keeps the system's order between equally good interfaces", () => {
    expect(pickLanAddress([eth, wlan])).toBe("192.168.4.40");
    expect(pickLanAddress([wlan, eth])).toBe("10.0.0.7");
  });

  test("prefers a private address over a public one", () => {
    const publicEth = {
      name: "eth1",
      address: "203.0.113.9",
      pointToPoint: false,
    };
    expect(pickLanAddress([publicEth, wlan])).toBe("10.0.0.7");
  });

  test("prefers Ethernet or Wi-Fi over another interface with a private address", () => {
    const docker = {
      name: "docker0",
      address: "172.17.0.1",
      pointToPoint: false,
    };
    expect(pickLanAddress([docker, eth])).toBe("192.168.4.40");
  });

  test("falls back to the tunnel when nothing else is up", () => {
    expect(pickLanAddress([tailscale])).toBe("100.114.210.75");
  });

  test.each([
    "0.0.0.0",
    "127.0.0.1",
    "169.254.10.2",
    "",
    "not-an-ip",
    "300.1.1.1",
  ])("skips the unusable address %p", (address) => {
    expect(
      pickLanAddress([{ name: "eth0", address, pointToPoint: false }]),
    ).toBeNull();
  });

  test("returns null for no interfaces", () => {
    expect(pickLanAddress([])).toBeNull();
  });
});

describe("getBestIpAddress", () => {
  test("uses the native interface list over expo-network", async () => {
    // expo-network reports the first interface Android lists: the VPN.
    network.ip = tailscale.address;
    networkInterfaces.entries = [tailscale, eth];
    expect(await getBestIpAddress()).toBe("192.168.4.40");
  });

  test("falls back to expo-network when the native list has nothing usable", async () => {
    network.ip = "10.0.0.7";
    expect(await getBestIpAddress()).toBe("10.0.0.7");
  });

  test("falls back to expo-network when the native module is missing", async () => {
    nativeModuleState.available = false;
    network.ip = "10.0.0.7";
    expect(await getBestIpAddress()).toBe("10.0.0.7");
  });

  test("falls back to expo-network and warns when listing interfaces throws", async () => {
    const warn = mock(() => {});
    console.warn = warn;
    networkInterfaces.error = new Error("SocketException");
    network.ip = "10.0.0.7";

    expect(await getBestIpAddress()).toBe("10.0.0.7");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test.each(["0.0.0.0", "127.0.0.1", ""])(
    "treats %p from expo-network as no usable address",
    async (ip) => {
      network.ip = ip;
      expect(await getBestIpAddress()).toBeNull();
    },
  );

  test("returns null when no address is reported", async () => {
    network.ip = null;
    expect(await getBestIpAddress()).toBeNull();
  });

  test("returns null and warns when the expo-network lookup throws", async () => {
    const warn = mock(() => {});
    console.warn = warn;
    network.error = new Error("no network permission");

    expect(await getBestIpAddress()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
