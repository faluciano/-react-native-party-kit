import { afterEach, describe, expect, mock, test } from "bun:test";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { DebugPanelData } from "@couch-kit/client";
import { DebugOverlay, type DebugOverlayProps } from "../src/DebugOverlay";

afterEach(cleanup);

function makeData(overrides: Partial<DebugPanelData> = {}): DebugPanelData {
  return {
    enabled: true,
    actionLog: [],
    stateHistory: [],
    connectionStatus: "connected",
    rtt: null,
    clearHistory: () => {},
    logAction: () => {},
    ...overrides,
  };
}

function renderOverlay(props: DebugOverlayProps) {
  return render(createElement(DebugOverlay, props));
}

describe("DebugOverlay", () => {
  test("is exported as a function", () => {
    expect(typeof DebugOverlay).toBe("function");
  });

  test("renders nothing when disabled", () => {
    const { container } = renderOverlay({ data: makeData({ enabled: false }) });
    expect(container.firstChild).toBeNull();
  });

  test("renders collapsed badge by default", () => {
    renderOverlay({ data: makeData() });
    expect(screen.getByText("Debug")).toBeDefined();
    expect(screen.queryByText("State")).toBeNull();
  });

  test("shows rtt in collapsed badge when available", () => {
    renderOverlay({ data: makeData({ rtt: 42 }) });
    expect(screen.getByText("42ms")).toBeDefined();
  });

  test("omits rtt in collapsed badge when null", () => {
    renderOverlay({ data: makeData({ rtt: null }) });
    expect(screen.queryByText(/ms$/)).toBeNull();
  });

  test("expands when the badge is clicked", () => {
    renderOverlay({ data: makeData() });
    fireEvent.click(screen.getByText("Debug"));
    expect(screen.getByText("State")).toBeDefined();
    expect(screen.getByText(/Actions \(/)).toBeDefined();
  });

  test("renders expanded with defaultCollapsed=false", () => {
    renderOverlay({ data: makeData(), defaultCollapsed: false });
    expect(screen.getByText("State")).toBeDefined();
    expect(screen.getByText("connected")).toBeDefined();
  });

  test("shows connection status and rtt in expanded header", () => {
    renderOverlay({
      data: makeData({ connectionStatus: "reconnecting", rtt: 17 }),
      defaultCollapsed: false,
    });
    expect(screen.getByText(/reconnecting/)).toBeDefined();
    expect(screen.getByText(/17ms/)).toBeDefined();
  });

  test("falls back to default color for unknown connection status", () => {
    renderOverlay({
      data: makeData({ connectionStatus: "mystery" }),
      defaultCollapsed: false,
    });
    expect(screen.getByText("mystery")).toBeDefined();
  });

  test("collapses again via the collapse button", () => {
    renderOverlay({ data: makeData(), defaultCollapsed: false });
    fireEvent.click(screen.getByTitle("Collapse"));
    expect(screen.queryByText("State")).toBeNull();
  });

  test("invokes clearHistory when clear button is clicked", () => {
    const clearHistory = mock(() => {});
    renderOverlay({
      data: makeData({ clearHistory }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByTitle("Clear"));
    expect(clearHistory).toHaveBeenCalledTimes(1);
  });

  test("shows empty message when there are no actions", () => {
    renderOverlay({ data: makeData(), defaultCollapsed: false });
    expect(screen.getByText("No actions recorded")).toBeDefined();
  });

  test("renders action log entries with source and json", () => {
    renderOverlay({
      data: makeData({
        actionLog: [
          {
            id: 1,
            action: { type: "PING", value: 1 },
            timestamp: Date.UTC(2024, 0, 1, 12, 30, 45, 123),
            source: "local",
          },
          {
            id: 2,
            action: { type: "PONG" },
            timestamp: Date.UTC(2024, 0, 1, 12, 30, 46, 5),
            source: "remote",
          },
        ],
      }),
      defaultCollapsed: false,
    });
    expect(screen.getByText("local")).toBeDefined();
    expect(screen.getByText("remote")).toBeDefined();
    expect(screen.getAllByText("type").length).toBeGreaterThan(0);
  });

  test("switches to the state tab and renders latest state", () => {
    renderOverlay({
      data: makeData({
        stateHistory: [
          { id: 1, state: { round: 1 }, timestamp: 0 },
          { id: 2, state: { round: 2, players: ["a"] }, timestamp: 1 },
        ],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));
    expect(screen.getByText("round")).toBeDefined();
    expect(screen.getByText("players")).toBeDefined();
  });

  test("shows placeholder when state tab has no captured state", () => {
    renderOverlay({ data: makeData(), defaultCollapsed: false });
    fireEvent.click(screen.getByText("State"));
    expect(screen.getByText("No state captured")).toBeDefined();
  });

  test("renders every JsonTree value type", () => {
    renderOverlay({
      data: makeData({
        stateHistory: [
          {
            id: 1,
            state: {
              nil: null,
              flag: true,
              count: 7,
              label: "hi",
              emptyArr: [],
              emptyObj: {},
              nested: [1, { deep: "x" }],
            },
            timestamp: 0,
          },
        ],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));
    expect(screen.getByText("null")).toBeDefined();
    expect(screen.getByText("true")).toBeDefined();
    expect(screen.getByText("7")).toBeDefined();
    expect(screen.getByText("deep")).toBeDefined();
  });

  test.each([
    ["top-left"],
    ["top-right"],
    ["bottom-left"],
    ["bottom-right"],
  ] as const)("renders with position %s", (position) => {
    const { container } = renderOverlay({
      data: makeData(),
      defaultCollapsed: false,
      position,
    });
    expect(container.firstChild).not.toBeNull();
  });

  test("handles circular references without crashing and allows shared references", () => {
    const shared = { tag: "shared-value" };
    const cyclic: Record<string, unknown> = {
      name: "root",
      first: shared,
      second: shared,
    };
    cyclic.self = cyclic;

    const cyclicArr: unknown[] = ["elem"];
    cyclicArr.push(cyclicArr);
    cyclic.arr = cyclicArr;

    renderOverlay({
      data: makeData({
        stateHistory: [{ id: 1, state: cyclic, timestamp: 0 }],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    expect(screen.getAllByText("[Circular]").length).toBe(2);
    expect(screen.getAllByText('"shared-value"').length).toBe(2);
  });

  test("caps deeply nested objects at maxDepth", () => {
    let deep: Record<string, unknown> = { leaf: "bottom" };
    for (let i = 0; i < 15; i++) {
      deep = { child: deep };
    }

    renderOverlay({
      data: makeData({
        stateHistory: [{ id: 1, state: deep, timestamp: 0 }],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    expect(screen.getByText("[Max depth]")).toBeDefined();
    expect(screen.queryByText('"bottom"')).toBeNull();
  });

  test("formats Date, Error, RegExp, Map, and Set cleanly", () => {
    const iso = "2025-05-01T12:34:56.789Z";
    const map = new Map<string, number>([
      ["a", 1],
      ["b", 2],
    ]);
    const set = new Set<string>(["x", "y"]);
    const emptyErr = new TypeError();

    renderOverlay({
      data: makeData({
        stateHistory: [
          {
            id: 1,
            state: {
              createdAt: new Date(iso),
              badDate: new Date("invalid"),
              err: new Error("boom"),
              emptyErr,
              pattern: /abc+/gi,
              map,
              emptyMap: new Map(),
              set,
              emptySet: new Set(),
            },
            timestamp: 0,
          },
        ],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    expect(screen.getByText(iso)).toBeDefined();
    expect(screen.getByText("Invalid Date")).toBeDefined();
    expect(screen.getByText("Error: boom")).toBeDefined();
    expect(screen.getByText("TypeError")).toBeDefined();
    expect(screen.getByText("/abc+/gi")).toBeDefined();
    expect(screen.getByText("Map(0) {}")).toBeDefined();
    expect(screen.getByText("Set(0) {}")).toBeDefined();
    expect(screen.getByText('"x"')).toBeDefined();
    expect(screen.getByText('"y"')).toBeDefined();
  });

  test("shows placeholder when state entry is undefined", () => {
    renderOverlay({
      data: makeData({
        stateHistory: [{ id: 1, state: undefined, timestamp: 0 }],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    expect(screen.getByText("No state captured")).toBeDefined();
    expect(screen.queryByText("undefined")).toBeNull();
  });

  test("navigates state history snapshots with prev/next controls", () => {
    const clearHistory = mock(() => {});
    renderOverlay({
      data: makeData({
        clearHistory,
        stateHistory: [
          { id: 1, state: { phase: "first" }, timestamp: 1000 },
          { id: 2, state: { phase: "second" }, timestamp: 2000 },
          { id: 3, state: { phase: "third" }, timestamp: 3000 },
        ],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    // Starts on latest snapshot (3 / 3)
    expect(screen.getByText('"third"')).toBeDefined();
    expect(screen.getByText(/3 \/ 3/)).toBeDefined();

    const prevBtn = screen.getByLabelText(
      "Previous state snapshot",
    ) as HTMLButtonElement;
    const nextBtn = screen.getByLabelText(
      "Next state snapshot",
    ) as HTMLButtonElement;
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(true);

    // Step backwards through history
    fireEvent.click(prevBtn);
    expect(screen.getByText('"second"')).toBeDefined();
    expect(screen.getByText(/2 \/ 3/)).toBeDefined();
    expect(nextBtn.disabled).toBe(false);

    fireEvent.click(prevBtn);
    expect(screen.getByText('"first"')).toBeDefined();
    expect(screen.getByText(/1 \/ 3/)).toBeDefined();
    expect(prevBtn.disabled).toBe(true);

    // Step forward back to latest
    fireEvent.click(nextBtn);
    expect(screen.getByText('"second"')).toBeDefined();
    fireEvent.click(nextBtn);
    expect(screen.getByText('"third"')).toBeDefined();
    expect(nextBtn.disabled).toBe(true);

    // Clear resets history via callback
    fireEvent.click(screen.getByLabelText("Clear history"));
    expect(clearHistory).toHaveBeenCalledTimes(1);
  });

  test("omits snapshot selector when there is only one state snapshot", () => {
    renderOverlay({
      data: makeData({
        stateHistory: [{ id: 1, state: { round: 1 }, timestamp: 0 }],
      }),
      defaultCollapsed: false,
    });
    fireEvent.click(screen.getByText("State"));

    expect(screen.queryByLabelText("Previous state snapshot")).toBeNull();
    expect(screen.queryByLabelText("Next state snapshot")).toBeNull();
  });

  test("sets type='button', aria-labels, and viewport-clamped mobile styles", () => {
    const { container, rerender } = renderOverlay({ data: makeData() });
    const collapsedButtons = container.querySelectorAll("button");
    expect(collapsedButtons.length).toBeGreaterThan(0);
    for (const btn of collapsedButtons) {
      expect(btn.getAttribute("type")).toBe("button");
    }
    expect(screen.getByLabelText("Expand debug panel")).toBeDefined();

    rerender(
      createElement(DebugOverlay, {
        data: makeData({
          stateHistory: [
            { id: 1, state: { step: 1 }, timestamp: 0 },
            { id: 2, state: { step: 2 }, timestamp: 1 },
          ],
        }),
        defaultCollapsed: false,
        maxHeight: 320,
      }),
    );

    // Expand via click if collapsed state persisted across rerender
    if (screen.queryByLabelText("Expand debug panel")) {
      fireEvent.click(screen.getByLabelText("Expand debug panel"));
    }
    fireEvent.click(screen.getByText("State"));

    const expandedButtons = container.querySelectorAll("button");
    expect(expandedButtons.length).toBeGreaterThanOrEqual(6);
    for (const btn of expandedButtons) {
      expect(btn.getAttribute("type")).toBe("button");
    }
    expect(screen.getByLabelText("Clear history")).toBeDefined();
    expect(screen.getByLabelText("Collapse debug panel")).toBeDefined();

    const panel = container.firstChild as HTMLElement;
    expect(panel.style.maxWidth).toBe("calc(100vw - 16px)");
    expect(panel.style.boxSizing).toBe("border-box");

    const content = panel.lastElementChild as HTMLElement;
    expect(content.style.maxHeight).toBe("min(320px, calc(100vh - 96px))");
  });
});
