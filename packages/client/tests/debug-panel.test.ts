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
import { useDebugPanel } from "../src/debug-panel";
import type {
  DebugActionEntry,
  DebugStateEntry,
  UseDebugPanelOptions,
} from "../src/debug-panel";

beforeAll(() => registerDom());
afterEach(() => cleanup());
afterAll(() => unregisterDom());

describe("useDebugPanel", () => {
  test("types are properly exported", () => {
    // Type-level checks — verify the types compile correctly
    const _options: UseDebugPanelOptions = {
      state: null,
      status: "connected",
      rtt: 42,
    };

    const _entry: DebugActionEntry = {
      id: 0,
      action: { type: "TEST" },
      timestamp: Date.now(),
      source: "local",
    };

    const _stateEntry: DebugStateEntry = {
      id: 0,
      state: {},
      timestamp: Date.now(),
    };

    expect(_options.enabled).toBeUndefined();
    expect(_entry.source).toBe("local");
    expect(typeof _stateEntry.timestamp).toBe("number");
  });

  test("recording a state change costs no render of its own", () => {
    let renders = 0;
    const { result, rerender } = renderHook(
      ({ state }: { state: { n: number } }) => {
        renders++;
        return useDebugPanel({ state, status: "connected", rtt: null });
      },
      { initialProps: { state: { n: 0 } } },
    );
    const before = renders;
    for (let n = 1; n <= 10; n++) rerender({ state: { n } });

    // One render per state the parent passed in; the history rides along.
    expect(renders - before).toBe(10);
    expect(result.current.stateHistory).toHaveLength(11);
  });

  test("clearHistory empties the state history and shows it", () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: { n: number } }) =>
        useDebugPanel({ state, status: "connected", rtt: null }),
      { initialProps: { state: { n: 0 } } },
    );
    rerender({ state: { n: 1 } });
    expect(result.current.stateHistory).toHaveLength(2);

    act(() => result.current.clearHistory());
    expect(result.current.stateHistory).toHaveLength(0);

    rerender({ state: { n: 2 } });
    expect(result.current.stateHistory.map((e) => e.state)).toEqual([{ n: 2 }]);
  });

  test("captures by default when given a client's fields without `enabled`", () => {
    const { result, rerender } = renderHook(
      ({ state }: { state: { n: number } | null }) =>
        useDebugPanel({ state, status: "connected", rtt: 12 }),
      { initialProps: { state: { n: 1 } as { n: number } | null } },
    );
    rerender({ state: { n: 2 } });

    expect(result.current.enabled).toBe(true);
    expect(result.current.stateHistory.map((e) => e.state)).toEqual([
      { n: 1 },
      { n: 2 },
    ]);
    expect(result.current.rtt).toBe(12);

    act(() => result.current.logAction({ type: "PING" }));
    expect(result.current.actionLog.map((e) => e.action)).toEqual([
      { type: "PING" },
    ]);
  });

  test("captures nothing when disabled", () => {
    const { result } = renderHook(() =>
      useDebugPanel({
        enabled: false,
        state: { n: 1 },
        status: "connected",
        rtt: 0,
      }),
    );
    act(() => result.current.logAction({ type: "PING" }));
    expect(result.current.stateHistory).toEqual([]);
    expect(result.current.actionLog).toEqual([]);
    expect(result.current.rtt).toBeNull();
  });
});
