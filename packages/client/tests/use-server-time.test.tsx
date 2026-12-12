import { registerDom, unregisterDom } from "./helpers/dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { HostMessage } from "@couch-kit/core";
import { useGameClient } from "../src/client";
import { useServerTime } from "../src/time-sync";
import { TransportReadyState, type ClientTransport } from "../src/transport";

class SimpleTransport implements ClientTransport {
  readyState: number = TransportReadyState.CONNECTING;
  readonly sent: { type: string; payload: unknown }[] = [];
  onopen?: () => void;
  onmessage?: (data: string) => void;
  onclose?: (code: number, reason?: string) => void;
  onerror?: (error?: unknown) => void;

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.readyState = TransportReadyState.CLOSED;
  }

  open(): void {
    this.readyState = TransportReadyState.OPEN;
    this.onopen?.();
  }

  receive(message: HostMessage): void {
    this.onmessage?.(JSON.stringify(message));
  }
}

beforeAll(registerDom);
afterEach(cleanup);
afterAll(unregisterDom);

describe("useServerTime", () => {
  test("syncs clock with open transport and detaches on unmount", async () => {
    const transport = new SimpleTransport();
    transport.readyState = TransportReadyState.OPEN;

    const { result, unmount } = renderHook(() => useServerTime(transport));
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].type).toBe("PING");

    const { id, timestamp } = transport.sent[0].payload as {
      id: string;
      timestamp: number;
    };
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
      result.current.handlePong({
        id,
        origTimestamp: timestamp,
        serverTime: Date.now() + 3_000,
      });
    });

    expect(result.current.rtt).toBeGreaterThan(0);
    expect(result.current.getServerTime() - Date.now()).toBeGreaterThan(2_900);
    unmount();
  });
});

describe("useGameClient with projected non-IGameState view", () => {
  interface ProjectedHand {
    readonly cards: readonly string[];
    readonly turn: boolean;
  }
  type PlayAction = { type: "PLAY"; card: string };

  test("works without IGameState constraint or reducer", async () => {
    const transports: SimpleTransport[] = [];
    const { result } = renderHook(() =>
      useGameClient<ProjectedHand, PlayAction>({
        initialState: { cards: [], turn: false },
        timeSync: false,
        createTransport: () => {
          const t = new SimpleTransport();
          transports.push(t);
          return t;
        },
      }),
    );

    await act(async () => {
      transports[0].open();
      transports[0].receive({
        type: "WELCOME",
        payload: {
          playerId: "p1",
          state: { cards: ["QH", "JD"], turn: true },
          serverTime: Date.now(),
        },
      });
    });

    expect(result.current.state).toEqual({ cards: ["QH", "JD"], turn: true });
    expect(result.current.playerId).toBe("p1");
    expect(result.current.sendAction({ type: "PLAY", card: "QH" })).toBe(true);
    expect(transports[0].sent.at(-1)).toEqual({
      type: "ACTION",
      payload: { type: "PLAY", card: "QH" },
    });
  });
});
