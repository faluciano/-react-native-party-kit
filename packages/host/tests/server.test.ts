import {
  FakeStaticServer,
  Paths,
  nativeModuleState,
  network,
  networkInterfaces,
  resetNativeFakes,
} from "./helpers/native-fakes";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { DEFAULT_HTTP_PORT } from "@couch-kit/core";

// Loaded after the native mocks are registered.
const { useStaticServer } = await import("../src/server");
type CouchKitHostConfig = import("../src/server").CouchKitHostConfig;

const originalWarn = console.warn;

beforeEach(() => {
  resetNativeFakes();
  // getBestIpAddress warns on lookup failures; keep the output quiet.
  console.warn = () => {};
});

afterEach(() => {
  cleanup();
  console.warn = originalWarn;
});

/** Resolves pending promise chains inside the hook. */
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe("useStaticServer in dev mode", () => {
  const devConfig: CouchKitHostConfig = {
    devMode: true,
    devServerUrl: "http://192.168.1.5:5173",
  };

  test("returns the dev server URL without starting a static server", async () => {
    const { result } = renderHook(() => useStaticServer(devConfig));
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBe("http://192.168.1.5:5173");
    expect(result.current.error).toBeNull();
    expect(FakeStaticServer.instances).toHaveLength(0);
  });

  test("errors when the TV's own address cannot be found", async () => {
    network.ip = null;
    const { result } = renderHook(() => useStaticServer(devConfig));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBeNull();
    expect(result.current.error?.message).toBe(
      "Could not detect TV IP address",
    );
  });

  test("devMode without a devServerUrl serves the bundle as usual", async () => {
    const { result } = renderHook(() => useStaticServer({ devMode: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(FakeStaticServer.instances).toHaveLength(1);
    expect(result.current.url).toBe(
      `http://192.168.1.20:${DEFAULT_HTTP_PORT}/index.html`,
    );
  });
});

describe("useStaticServer in production", () => {
  test("serves staticDir on all interfaces and returns the LAN URL", async () => {
    const { result } = renderHook(() =>
      useStaticServer({ port: 9000, staticDir: "/data/www" }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    const [server] = FakeStaticServer.instances;
    expect(server?.startArgs).toEqual({
      port: 9000,
      rootDir: "/data/www",
      host: "0.0.0.0",
    });
    expect(result.current.url).toBe("http://192.168.1.20:9000/index.html");
    expect(result.current.error).toBeNull();
  });

  test("advertises the LAN address when a VPN is listed first", async () => {
    // A Google TV running the Tailscale app: expo-network reports the tunnel.
    network.ip = "100.114.210.75";
    networkInterfaces.entries = [
      { name: "tun1", address: "100.114.210.75", pointToPoint: true },
      { name: "eth0", address: "192.168.4.40", pointToPoint: false },
    ];
    const { result } = renderHook(() =>
      useStaticServer({ port: 9000, staticDir: "/data/www" }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBe("http://192.168.4.40:9000/index.html");
  });

  test("falls back to the iOS bundle's www directory", async () => {
    Paths.bundle = { uri: "file:///var/Bundle/Game.app/" };
    const { result } = renderHook(() => useStaticServer({}));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(FakeStaticServer.instances[0]?.startArgs?.rootDir).toBe(
      "/var/Bundle/Game.app/www",
    );
    expect(FakeStaticServer.instances[0]?.startArgs?.port).toBe(
      DEFAULT_HTTP_PORT,
    );
  });

  test("errors when there is neither a staticDir nor a bundle", async () => {
    Paths.bundle = undefined;
    const { result } = renderHook(() => useStaticServer({}));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error?.message).toContain("No staticDir provided");
    expect(result.current.url).toBeNull();
    expect(FakeStaticServer.instances).toHaveLength(0);
  });

  test("falls back to localhost when the LAN address is unknown", async () => {
    network.ip = "127.0.0.1";
    const { result } = renderHook(() =>
      useStaticServer({ port: 9000, staticDir: "/data/www" }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBe("http://localhost:9000/index.html");
  });

  test("a failed start sets error and clears loading", async () => {
    FakeStaticServer.nextStartError = new Error("EADDRINUSE");
    const { result } = renderHook(() =>
      useStaticServer({ staticDir: "/data/www" }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error?.message).toBe("EADDRINUSE");
    expect(result.current.url).toBeNull();
  });

  test("unmount stops a running server", async () => {
    const { result, unmount } = renderHook(() =>
      useStaticServer({ staticDir: "/data/www" }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    unmount();

    await waitFor(() =>
      expect(FakeStaticServer.instances[0]?.stopCalls).toBe(1),
    );
    expect(FakeStaticServer.native).toBeNull();
  });

  test("a port that is in use is an error, not a dead URL", async () => {
    FakeStaticServer.nextStartError = new Error(
      "Could not listen on port 8080: Address already in use",
    );
    const { result } = renderHook(() =>
      useStaticServer({ staticDir: "/data/www", port: 8080 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBeNull();
    expect(result.current.error?.message).toContain("port 8080");
  });

  test("a build without the native module is an error that says what to do", async () => {
    nativeModuleState.available = false;
    const { result } = renderHook(() =>
      useStaticServer({ staticDir: "/data/www" }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.url).toBeNull();
    expect(result.current.error?.message).toContain("Android");
    expect(FakeStaticServer.instances).toHaveLength(0);
  });

  test("a server that finishes starting after unmount is stopped", async () => {
    FakeStaticServer.holdStart = true;
    const { result, unmount } = renderHook(() =>
      useStaticServer({ staticDir: "/data/www" }),
    );
    await settle();
    const [server] = FakeStaticServer.instances;
    expect(server).toBeDefined();

    unmount();

    await act(async () => {
      server!.finishStart();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();

    // Stopped once actually up, so nothing holds the port, and its result is
    // never published.
    expect(server!.stopCalls).toBe(1);
    expect(FakeStaticServer.native).toBeNull();
    expect(result.current.url).toBeNull();
    expect(result.current.loading).toBe(true);
  });

  test("a config change replaces the server and drops the stale result", async () => {
    FakeStaticServer.holdStart = true;
    const { result, rerender } = renderHook(
      (config: CouchKitHostConfig) => useStaticServer(config),
      { initialProps: { port: 9000, staticDir: "/data/www" } },
    );
    await settle();
    const [first] = FakeStaticServer.instances;

    // The replacement waits for the first server to start and stop: the
    // native module runs one static server at a time, so starting the second
    // while the first is up would be refused.
    rerender({ port: 9100, staticDir: "/data/www" });
    await settle();
    expect(FakeStaticServer.instances).toHaveLength(1);

    await act(async () => {
      first!.finishStart();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    const second = FakeStaticServer.instances[1];
    expect(second?.startArgs?.port).toBe(9100);

    await act(async () => {
      second!.finishStart();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();

    expect(result.current.url).toBe("http://192.168.1.20:9100/index.html");
    expect(first!.stopCalls).toBe(1);
    expect(second!.stopCalls).toBe(0);
    expect(FakeStaticServer.native).toBe(second!);
  });
});
