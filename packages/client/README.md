# @couch-kit/client

The client-side React hooks for the web controller.

## Features

- **Default connection:** By default, connects to `ws(s)://{window.location.hostname}:{page port + 2}/ws`, which is `:8082` when the TV serves the page on its default port `8080`.
- **One build for LAN and relay:** `createAutoTransport()` picks the TV's LAN socket or the relay, so the same controller works bundled into the TV app and hosted on the web.
- **Time synchronization:** `useServerTime()` helps estimate server time using periodic ping/pong.
- **Asset preloading:** `usePreload()` is a small helper for preloading images and fetching other URLs.
- **Optimistic UI:** State updates apply locally immediately while being sent to the server.
- **Reconnection attempts:** Automatically retries the WebSocket connection when it drops.
- **Session Recovery:** Persists a secret in local storage to recover the same player session after a page refresh.

## Installation

```bash
bun add @couch-kit/client
```

## API

### `useGameClient(config)`

Connects the controller to the TV host WebSocket, applies state updates, and provides an action sender.

Config:

- `reducer?`: `(state, action) => state` (your shared reducer). Optional: it powers optimistic updates. Leave it out when the host sends each player their own view (the runtime's `project` option), because a reducer written for the whole state cannot run over a partial view; the controller then renders what the host sends.
- `initialState`: initial state used until the host hydrates
- `url?`: explicit WebSocket URL. If omitted, the hook uses `ws(s)://{window.location.hostname}:{page port + 2}/ws`.
- `wsPort?`: WebSocket port override (default: auto-detected from page URL using HTTP port + 2)
- `name?`: player display name (default: `"Player"`)
- `avatar?`: player avatar emoji (default: `"\u{1F600}"`)
- `maxRetries?`: how many reconnection attempts back off exponentially (default: `5`). After them the client keeps trying about once per `maxDelay` while the page is visible; see `keepRetrying`
- `keepRetrying?`: keep reconnecting after the `maxRetries` fast attempts, for as long as the page is visible (default: `true`). A hidden page stops and reconnects when shown again. Final closes (wrong room code, full game) are never retried. `false` gives up after `maxRetries`
- `random?`: source of randomness for the reconnection delays (default: `Math.random`). Every delay is spread below its backoff ceiling, so phones that dropped together do not all reconnect in the same instant
- `baseDelay?`: base delay in ms for exponential backoff reconnection (default: `1000`)
- `maxDelay?`: maximum delay in ms cap for reconnection backoff (default: `10000`)
- `optimisticTimeoutMs?`: how long an optimistic update may stand without the host confirming it (default: `2000`; `0` disables). See [Optimistic updates](#optimistic-updates).
- `timeSync?`: exchange PING/PONG with the host to power `getServerTime()` and `rtt` (default: `true`). Turn it off if you use neither — on a relay every ping is a billed message.
- `createTransport?`: custom transport factory. Use the one `createAutoTransport()` returns (below); `createRelayTransport({ url, roomId })` alone is for a controller that is only ever hosted on the web
- `connectionKey?`: identifies what `createTransport` connects to. Changing it opens a fresh connection with the retry budget reset. With a relay, pass the room code, so a phone that typed a wrong code connects as soon as the right one is entered. To retry the _same_ code, call `reconnect()`.
- `reconnectOnResume?`: reconnect at once when the page becomes visible again, is restored from the back/forward cache, or the browser comes back online (default: `true`). A phone that slept through its retries otherwise stays disconnected. Final closes and `disconnect()` are not undone. A connection that still _looks_ open on resume is pinged, and dropped and retried if nothing comes back within `livenessTimeoutMs` — mobile browsers often report a socket killed during sleep as open for minutes.
- `livenessTimeoutMs?`: how long the resume ping above may go unanswered (default: `5000`; `0` disables)
- `handshakeTimeoutMs?`: how long a connection may take to be welcomed by the host (`WELCOME`/`RECONNECTED`) before it is dropped and retried with the usual backoff (default: `10000`; `0` disables). Covers a socket stuck connecting and a host that never answers the JOIN. A transient `JOIN_FAILED` from the host is retried the same way.
- `sessionScope?`: keep a separate session secret (and so a separate player identity) per scope. The relay transport scopes the secret to its relay and room automatically, so a secret sent to one room never reaches another.
- `debug?`: enable console logs
- `onConnect?`, `onDisconnect?`: lifecycle callbacks
- `onError?`: called with `{ code, message }` when the host rejects something this client sent (`RATE_LIMITED`, `NOT_JOINED`, `FORBIDDEN_ACTION`, `INVALID_SECRET`, …)

Returns:

- `status`: `'connecting' | 'connected' | 'disconnected' | 'error'`
- `state`: current controller state (optimistic + hydrated)
- `playerId`: stable public identifier derived from the session secret. Persists across page refreshes and reconnections (the same player always gets the same `playerId`). Kept through a transient drop; reset to `null` by a final close or a new `connectionKey`/`url`, since it means nothing in another room.
- `sendAction(action)`: optimistic dispatch + send to host. Returns `true` if sent, `false` when there is no open connection (nothing is applied or queued then). The host can still reject a sent action; that arrives through `onError`.
- `sendActionWithResult(action)`: like `sendAction`, but returns a promise of the host's verdict on this action: `{ ok: true }`, or `{ ok: false, code, message }`. The code is either a refusal (`FORBIDDEN_ACTION` with the game's reason from `authorizeAction`, `ACTION_FAILED`, `RATE_LIMITED`) or `NOT_CONNECTED` / `DISCONNECTED` / `NO_RESULT` when the host never got to answer. It never rejects. Await it to keep a button disabled until the host answers, so a double tap sends one action. Waits at most `actionResultTimeoutMs` (default `5000`).
- `disconnectReason`: why the last connection ended, when the transport knows (for the relay, a code such as `ROOM_NOT_FOUND` or `HOST_LEFT`); `null` once connected again

Over the relay, only room-level errors end the session (`ROOM_NOT_FOUND`, `RATE_LIMITED`, or any error before the room is joined). An error about a single frame — one that was too large, say — drops that frame and leaves the phone connected; pass `onRelayError` to `createRelayTransport` to hear about it.

- `getServerTime()`: NTP-ish server time. Seeded from the host's `WELCOME` (so it is roughly right at once, even with `timeSync: false`), then taken from the fastest of the last 8 PING/PONG round trips
- `reportAssetsLoaded()`: tell the host this controller finished preloading (the host's `onPlayerAssetsLoaded` fires). Sticky: sent once joined, and again after every reconnect. See [Asset Preloading](#3-asset-preloading).
- `rtt`: round-trip time (ms) to the server, updated periodically via PING/PONG
- `disconnect()`: manually disconnect from the host (prevents automatic reconnection)
- `reconnect()`: manually reconnect to the host (resets the reconnection attempt counter)

### One controller for LAN and relay: `createAutoTransport`

```tsx
const { roomId, setRoomId } = useRelayRoom();
const transport = useMemo(
  () =>
    createAutoTransport({ relayUrl: import.meta.env.VITE_RELAY_URL, roomId }),
  [roomId],
);
if (transport.kind === "none") {
  // NEEDS_ROOM_CODE: ask for one. NO_RELAY_URL: the build has no relay
  // configured, so a join screen would loop forever; say so instead.
  return transport.reason === "NEEDS_ROOM_CODE" ? (
    <JoinScreen onJoin={setRoomId} />
  ) : (
    <p>This controller was built without a relay URL.</p>
  );
}

// In the controller component (prop type: ConnectableAutoTransport):
useGameClient({
  reducer,
  initialState,
  createTransport: transport.createTransport,
  connectionKey: transport.connectionKey,
});
// transport.kind is "lan" or "relay": show "Local" or `Room ${transport.roomId}`.
```

It picks the transport like this:

- A room code, given or from `?room=` in the page URL, always selects the relay. A hosted controller never tries a LAN socket.
- Otherwise, a page served over `http:` from a local-network address (the TV host's static server) selects the LAN socket at HTTP port + 2. An explicit `url` does the same.
- Otherwise it returns `kind: "none"`, with reason `NEEDS_ROOM_CODE` or `NO_RELAY_URL`.

**A controller that only knows the relay cannot join the TV that serves it, so a relay-only controller must never be the one bundled into the TV app.** That mistake shipped in three games: the phone scans the TV's QR code and lands on a screen asking for a room code the TV does not have. Bundle the auto-transport controller instead.

`import.meta.env` needs Vite's types: `couch-kit init` writes a `src/vite-env.d.ts` for it.

Take `relayUrl` from build config, not from the page URL. A relay named in a link is one anyone can name, and the phone would send its session to it.

### Relay helpers

- `useRelayRoom()`: `{ roomId, setRoomId, clearRoomId }`. The room code from `?room=` in the page URL; `setRoomId(code)` joins a typed code and writes it to the URL, `clearRoomId()` leaves the room (back to the join screen).
- `describeRelayError(disconnectReason)`: a sentence for the player when the relay or host ended the session for good (wrong or expired code, full room, join rejected, kicked, host left), or `null` for an ordinary drop that is being retried.
- `RelayErrorCodes`: the relay's codes, as `disconnectReason` reports them (`ROOM_NOT_FOUND`, `ROOM_FULL`, `HOST_LEFT`, `RATE_LIMITED`, …).
- `ErrorCodes`: re-exported from `@couch-kit/core` for checking host errors in `onError` and terminal host `disconnectReason` values (`ROOM_FULL`, `JOIN_REJECTED`, `KICKED`).
- `ClientActionErrorCodes`: the codes `sendActionWithResult` adds when the host never answered: `NOT_CONNECTED`, `DISCONNECTED`, `NO_RESULT`.
- `ConnectableAutoTransport`: the type of a `createAutoTransport()` result once `kind: "none"` is ruled out; use it for a prop that receives the transport.
- A missing relay `url` throws `relay url is required …` when the transport is created, rather than failing later on `undefined`.

### Optimistic updates

With a `reducer`, `sendAction` applies the action locally before the host
answers. The host is still the authority, and it only broadcasts when its state
actually changes — so an action it ignores (an illegal move, a rate-limited tap,
one sent while offline) produces no update at all. The client therefore treats
silence as a "no": if no state update arrives within `optimisticTimeoutMs`, it
falls back to the last state the host sent. A host `ERROR` does the same
immediately and is passed to `onError`.

The hook is safe under React `StrictMode` and across option changes: a
connection that has been replaced can no longer affect the current one.

## State Sync Contract

The host broadcasts full state snapshots. The client automatically applies them using a higher-order reducer wrapper.

**You do NOT need to handle `HYDRATE` manually in your reducer.** The library now handles this automatically by intercepting the hydration action before it reaches your reducer logic.

Just write your reducer as if it were local:

```ts
function reducer(state, action) {
  switch (action.type) {
    case "SCORE":
      return { ...state, score: state.score + 1 };
    default:
      return state;
  }
}
```

## Dev Mode (Controller Served From Laptop)

If your controller is served from your laptop (Vite), `window.location.hostname` is the laptop, so the “magic connection” will try to connect WS to the laptop.

In dev, pass the TV WebSocket URL explicitly:

```ts
useGameClient({
  reducer,
  initialState,
  url: "ws://TV_IP:8082/ws",
});
```

## Usage

### 1. The Main Hook

The `useGameClient` hook manages the WebSocket connection and synchronizes state with the TV.

```tsx
import { useGameClient } from "@couch-kit/client";
import { gameReducer, initialState } from "./shared/types";

export default function Controller() {
  const {
    status, // 'connecting' | 'connected' | 'disconnected' | 'error'
    state, // The current game state (synced with Host)
    playerId, // Stable identifier, persists across reconnections
    sendAction, // Function to send actions to Host
  } = useGameClient({
    reducer: gameReducer,
    initialState: initialState,
    onConnect: () => console.log("Joined the party!"),
    onDisconnect: () => console.log("Left the party!"),
  });

  if (status === "connecting") {
    return <div>Connecting to TV...</div>;
  }

  return (
    <div className="controller">
      <h1>Score: {state.score}</h1>
      <button onClick={() => sendAction({ type: "JUMP" })}>JUMP!</button>
    </div>
  );
}
```

### 2. Time Synchronization

For rhythm games or precise countdowns, use `getServerTime()` from the `useGameClient` return value instead of `Date.now()`. This accounts for network latency.

```tsx
import { useGameClient } from "@couch-kit/client";
import { gameReducer, initialState } from "./shared/types";

function Controller({ targetTimestamp }) {
  const { state, sendAction, getServerTime } = useGameClient({
    reducer: gameReducer,
    initialState,
  });

  // Calculate seconds remaining based on SERVER time
  const now = getServerTime();
  const remaining = Math.max(0, targetTimestamp - now);

  return <div>{Math.ceil(remaining / 1000)}s</div>;
}
```

### 3. Asset Preloading

Ensure heavy assets (images, sounds) are fully loaded before showing the game interface.

```tsx
import { usePreload } from "@couch-kit/client";

const ASSETS = ["/images/avatar_1.png", "/sounds/buzz.mp3"];

function App() {
  const client = useGameClient({ reducer, initialState });
  // reportAssetsLoaded tells the host once every asset has settled — even if
  // loading finished before the player joined.
  const { loaded, progress, failedAssets } = usePreload(
    ASSETS,
    client.reportAssetsLoaded,
  );

  if (!loaded) {
    return <div>Loading... {Math.round(progress)}%</div>;
  }

  return <GameController />;
}
```

### 4. Debug Panel

Captures connection status, state history, and action log for use with the `@couch-kit/devtools` overlay (or your own debug UI).

```tsx
import { useGameClient, useDebugPanel } from "@couch-kit/client";

const client = useGameClient({ reducer, initialState });
const debugData = useDebugPanel(client);
// Pass `debugData` to <DebugOverlay data={debugData} /> from @couch-kit/devtools
```

Returns a `DebugPanelData` object with connection status, state snapshots, and action entries. Capture is on by default; pass `{ ...client, enabled: import.meta.env.DEV }` to turn it off in production builds.

State changes are recorded automatically. Actions are not: call `debugData.logAction(action)` where your controller sends (or receives) one, and they show up in `actionLog`.

## Notes / Limitations

- `usePreload()` preloads images via `Image()` and uses `fetch()` for other URLs. Failed assets are available via `failedAssets`, and still count as settled for `onLoaded`.
