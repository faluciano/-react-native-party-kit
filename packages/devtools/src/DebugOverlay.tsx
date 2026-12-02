import { useState, useCallback, type CSSProperties } from "react";
import type { DebugPanelData } from "@couch-kit/client";

export interface DebugOverlayProps {
  /** Debug panel data from useDebugPanel hook */
  data: DebugPanelData;
  /** Initial collapsed state */
  defaultCollapsed?: boolean;
  /** Position on screen */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Maximum height of the panel */
  maxHeight?: number;
}

const STATUS_COLORS: Record<string, string> = {
  connected: "#4ade80",
  connecting: "#facc15",
  reconnecting: "#facc15",
  disconnected: "#f87171",
  error: "#f87171",
};

const EMPTY_ANCESTORS: ReadonlySet<object> = new Set();
const DEFAULT_MAX_DEPTH = 12;

function formatTimestamp(ts: number): string {
  const date = new Date(ts);
  return (
    date.toLocaleTimeString("en-US", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }) +
    "." +
    String(date.getMilliseconds()).padStart(3, "0")
  );
}

interface JsonTreeProps {
  data: unknown;
  depth?: number;
  maxDepth?: number;
  ancestors?: ReadonlySet<object>;
}

function JsonTree({
  data,
  depth = 0,
  maxDepth = DEFAULT_MAX_DEPTH,
  ancestors = EMPTY_ANCESTORS,
}: JsonTreeProps) {
  if (data === null || data === undefined) {
    return <span style={{ color: "#9ca3af" }}>{String(data)}</span>;
  }

  if (typeof data === "boolean") {
    return <span style={{ color: "#c084fc" }}>{String(data)}</span>;
  }

  if (typeof data === "number") {
    return <span style={{ color: "#60a5fa" }}>{data}</span>;
  }

  if (typeof data === "string") {
    return <span style={{ color: "#4ade80" }}>&quot;{data}&quot;</span>;
  }

  if (typeof data === "object") {
    if (data instanceof Date) {
      const formatted = Number.isNaN(data.getTime())
        ? "Invalid Date"
        : data.toISOString();
      return <span style={{ color: "#fbbf24" }}>{formatted}</span>;
    }

    if (data instanceof RegExp) {
      return <span style={{ color: "#f472b6" }}>{data.toString()}</span>;
    }

    if (data instanceof Error) {
      const formatted = data.message
        ? `${data.name}: ${data.message}`
        : data.name;
      return <span style={{ color: "#f87171" }}>{formatted}</span>;
    }

    if (ancestors.has(data)) {
      return <span style={{ color: "#9ca3af" }}>{"[Circular]"}</span>;
    }

    if (depth >= maxDepth) {
      return <span style={{ color: "#9ca3af" }}>{"[Max depth]"}</span>;
    }

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(data);

    if (Array.isArray(data)) {
      if (data.length === 0) return <span>{"[]"}</span>;
      return (
        <span>
          {"[\n"}
          {data.map((item, i) => (
            <span key={i}>
              {"  ".repeat(depth + 1)}
              <JsonTree
                data={item}
                depth={depth + 1}
                maxDepth={maxDepth}
                ancestors={nextAncestors}
              />
              {i < data.length - 1 ? "," : ""}
              {"\n"}
            </span>
          ))}
          {"  ".repeat(depth)}
          {"]"}
        </span>
      );
    }

    if (data instanceof Map) {
      const entries = Array.from(data.entries());
      if (entries.length === 0) return <span>{"Map(0) {}"}</span>;
      return (
        <span>
          {`Map(${entries.length}) {\n`}
          {entries.map(([key, value], i) => (
            <span key={i}>
              {"  ".repeat(depth + 1)}
              <JsonTree
                data={key}
                depth={depth + 1}
                maxDepth={maxDepth}
                ancestors={nextAncestors}
              />
              {" => "}
              <JsonTree
                data={value}
                depth={depth + 1}
                maxDepth={maxDepth}
                ancestors={nextAncestors}
              />
              {i < entries.length - 1 ? "," : ""}
              {"\n"}
            </span>
          ))}
          {"  ".repeat(depth)}
          {"}"}
        </span>
      );
    }

    if (data instanceof Set) {
      const values = Array.from(data.values());
      if (values.length === 0) return <span>{"Set(0) {}"}</span>;
      return (
        <span>
          {`Set(${values.length}) {\n`}
          {values.map((value, i) => (
            <span key={i}>
              {"  ".repeat(depth + 1)}
              <JsonTree
                data={value}
                depth={depth + 1}
                maxDepth={maxDepth}
                ancestors={nextAncestors}
              />
              {i < values.length - 1 ? "," : ""}
              {"\n"}
            </span>
          ))}
          {"  ".repeat(depth)}
          {"}"}
        </span>
      );
    }

    const entries = Object.entries(data as Record<string, unknown>);
    if (entries.length === 0) return <span>{"{}"}</span>;
    return (
      <span>
        {"{\n"}
        {entries.map(([key, value], i) => (
          <span key={key}>
            {"  ".repeat(depth + 1)}
            <span style={{ color: "#93c5fd" }}>{key}</span>
            {": "}
            <JsonTree
              data={value}
              depth={depth + 1}
              maxDepth={maxDepth}
              ancestors={nextAncestors}
            />
            {i < entries.length - 1 ? "," : ""}
            {"\n"}
          </span>
        ))}
        {"  ".repeat(depth)}
        {"}"}
      </span>
    );
  }

  return <span>{String(data)}</span>;
}

export function DebugOverlay({
  data,
  defaultCollapsed = true,
  position = "bottom-right",
  maxHeight = 400,
}: DebugOverlayProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<"actions" | "state">("actions");
  const [selectedSnapshotIndex, setSelectedSnapshotIndex] = useState<
    number | null
  >(null);

  const handleToggle = useCallback(() => {
    setCollapsed((prev) => !prev);
  }, []);

  const handleClear = useCallback(() => {
    setSelectedSnapshotIndex(null);
    data.clearHistory();
  }, [data]);

  // Early exit: nothing to render when debug is disabled
  if (!data.enabled) return null;

  const positionStyles: CSSProperties = {
    position: "fixed",
    zIndex: 99999,
    ...(position.includes("top") ? { top: 8 } : { bottom: 8 }),
    ...(position.includes("left") ? { left: 8 } : { right: 8 }),
  };

  const statusColor = STATUS_COLORS[data.connectionStatus] ?? "#9ca3af";

  const panelStyle: CSSProperties = {
    ...positionStyles,
    fontFamily:
      "'SF Mono', Monaco, 'Cascadia Code', 'Roboto Mono', Consolas, monospace",
    fontSize: 11,
    lineHeight: 1.4,
    color: "#e5e7eb",
    backgroundColor: "rgba(17, 24, 39, 0.95)",
    border: "1px solid rgba(75, 85, 99, 0.6)",
    borderRadius: 8,
    overflow: "hidden",
    width: collapsed ? "auto" : 360,
    maxWidth: "calc(100vw - 16px)",
    boxSizing: "border-box",
    backdropFilter: "blur(8px)",
    boxShadow: "0 4px 24px rgba(0, 0, 0, 0.4)",
  };

  const buttonStyle: CSSProperties = {
    background: "none",
    border: "none",
    color: "#e5e7eb",
    cursor: "pointer",
    padding: "6px 10px",
    fontSize: 11,
    fontFamily: "inherit",
  };

  const tabStyle = (isActive: boolean): CSSProperties => ({
    ...buttonStyle,
    borderBottom: isActive ? "2px solid #60a5fa" : "2px solid transparent",
    color: isActive ? "#60a5fa" : "#9ca3af",
    paddingBottom: 4,
  });

  if (collapsed) {
    return (
      <div style={positionStyles}>
        <button
          type="button"
          onClick={handleToggle}
          aria-label="Expand debug panel"
          style={{
            ...buttonStyle,
            backgroundColor: "rgba(17, 24, 39, 0.95)",
            border: "1px solid rgba(75, 85, 99, 0.6)",
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 12px",
            backdropFilter: "blur(8px)",
            boxShadow: "0 2px 12px rgba(0, 0, 0, 0.3)",
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor: statusColor,
              display: "inline-block",
            }}
          />
          <span>Debug</span>
          {data.rtt !== null && (
            <span style={{ color: "#9ca3af" }}>{data.rtt}ms</span>
          )}
        </button>
      </div>
    );
  }

  const historyLength = data.stateHistory.length;
  const latestIndex = historyLength - 1;
  const activeSnapshotIndex =
    historyLength === 0
      ? -1
      : selectedSnapshotIndex === null
        ? latestIndex
        : Math.min(selectedSnapshotIndex, latestIndex);
  const selectedSnapshot =
    activeSnapshotIndex >= 0
      ? data.stateHistory[activeSnapshotIndex]
      : undefined;
  const displayedState = selectedSnapshot?.state;

  return (
    <div style={panelStyle}>
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "6px 10px",
          borderBottom: "1px solid rgba(75, 85, 99, 0.4)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor: statusColor,
              display: "inline-block",
            }}
          />
          <span style={{ fontWeight: 600 }}>Debug</span>
          <span style={{ color: "#9ca3af" }}>
            {data.connectionStatus}
            {data.rtt !== null ? ` · ${data.rtt}ms` : ""}
          </span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            type="button"
            onClick={handleClear}
            style={buttonStyle}
            title="Clear"
            aria-label="Clear history"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={handleToggle}
            style={buttonStyle}
            title="Collapse"
            aria-label="Collapse debug panel"
          >
            ▾
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div
        style={{
          display: "flex",
          gap: 0,
          borderBottom: "1px solid rgba(75, 85, 99, 0.4)",
          padding: "0 6px",
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab("actions")}
          style={tabStyle(activeTab === "actions")}
        >
          Actions ({data.actionLog.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("state")}
          style={tabStyle(activeTab === "state")}
        >
          State
        </button>
      </div>

      {/* Content */}
      <div
        style={{
          maxHeight: `min(${maxHeight}px, calc(100vh - 96px))`,
          overflowY: "auto",
          padding: 8,
        }}
      >
        {activeTab === "actions" && (
          <div>
            {data.actionLog.length === 0 ? (
              <div
                style={{
                  color: "#6b7280",
                  textAlign: "center",
                  padding: 16,
                }}
              >
                No actions recorded
              </div>
            ) : (
              data.actionLog
                .slice()
                .reverse()
                .map((entry) => (
                  <div
                    key={entry.id}
                    style={{
                      padding: "4px 6px",
                      borderBottom: "1px solid rgba(75, 85, 99, 0.2)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 2,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          color:
                            entry.source === "local" ? "#60a5fa" : "#4ade80",
                          fontSize: 10,
                          textTransform: "uppercase",
                        }}
                      >
                        {entry.source}
                      </span>
                      <span style={{ color: "#6b7280", fontSize: 10 }}>
                        {formatTimestamp(entry.timestamp)}
                      </span>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        fontSize: 10,
                        color: "#d1d5db",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-all",
                      }}
                    >
                      <JsonTree data={entry.action} />
                    </pre>
                  </div>
                ))
            )}
          </div>
        )}

        {activeTab === "state" && (
          <div>
            {historyLength > 1 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingBottom: 6,
                  marginBottom: 6,
                  borderBottom: "1px solid rgba(75, 85, 99, 0.2)",
                  fontSize: 10,
                  color: "#9ca3af",
                }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setSelectedSnapshotIndex(
                      Math.max(0, activeSnapshotIndex - 1),
                    )
                  }
                  disabled={activeSnapshotIndex <= 0}
                  aria-label="Previous state snapshot"
                  style={{
                    ...buttonStyle,
                    padding: "2px 6px",
                    opacity: activeSnapshotIndex <= 0 ? 0.4 : 1,
                    cursor:
                      activeSnapshotIndex <= 0 ? "not-allowed" : "pointer",
                  }}
                >
                  ◀ Prev
                </button>
                <span>
                  {activeSnapshotIndex + 1} / {historyLength}
                  {selectedSnapshot
                    ? ` · ${formatTimestamp(selectedSnapshot.timestamp)}`
                    : ""}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = activeSnapshotIndex + 1;
                    setSelectedSnapshotIndex(next >= latestIndex ? null : next);
                  }}
                  disabled={activeSnapshotIndex >= latestIndex}
                  aria-label="Next state snapshot"
                  style={{
                    ...buttonStyle,
                    padding: "2px 6px",
                    opacity: activeSnapshotIndex >= latestIndex ? 0.4 : 1,
                    cursor:
                      activeSnapshotIndex >= latestIndex
                        ? "not-allowed"
                        : "pointer",
                  }}
                >
                  Next ▶
                </button>
              </div>
            )}
            <pre
              style={{
                margin: 0,
                fontSize: 10,
                whiteSpace: "pre-wrap",
                wordBreak: "break-all",
              }}
            >
              {displayedState != null ? (
                <JsonTree data={displayedState} />
              ) : (
                <span style={{ color: "#6b7280" }}>No state captured</span>
              )}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
