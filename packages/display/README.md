# @couch-kit/display

Browser **display host** for cross-network Couch Kit games. It owns the
authoritative `GameHostRuntime` — exactly like the React Native
`GameHostProvider` does on an Android TV — but bridges the runtime to a shared,
game-agnostic [relay server](https://github.com/faluciano/react-native-couch-kit/tree/main/services/relay)
instead of a local LAN WebSocket. That lets phones on **different networks** join
a game hosted in a browser tab.

```
 phone ─┐                       ┌─ RelayDisplayHost (owns the runtime)
 phone ─┼─ WebSocket ─▶ relay ◀─┘        browser display tab
 phone ─┘             (you deploy it)
```

- The display owns the game; the relay only routes opaque envelopes by room code,
  so **one relay deployment serves every game** you build.
- Framework-agnostic root entry (`@couch-kit/display`, zero React dependency):
  subscribe with `subscribe` / `getState` from any UI.
- Optional React 18+ bindings at `@couch-kit/display/react`
  (`useRelayDisplayHost`, `RelayDisplayProvider`, `useRelayDisplay`).

## Install

```bash
bun add @couch-kit/display @couch-kit/core @couch-kit/runtime @couch-kit/client
```

## Usage

```ts
import { RelayDisplayHost } from "@couch-kit/display";
import { gameReducer, initialState } from "./shared"; // shared with the controller

const display = new RelayDisplayHost({
  url: "wss://your-relay.example.com", // YOUR relay — see note below
  reducer: gameReducer,
  initialState,
  // The relay picks the room code; show it (or a join QR) once it arrives.
  onRoomCode: (code) => showJoinCode(code),
});

// Render whenever authoritative state changes.
display.subscribe(() => render(display.getState()));
```

Phones join that room by its code. Have the controller pick its transport with
`createAutoTransport`, which reads `?room=` from the join link:

```tsx
import { useMemo } from "react";
import {
  createAutoTransport,
  useGameClient,
  useRelayRoom,
} from "@couch-kit/client";

function Controller() {
  const { roomId } = useRelayRoom();
  const transport = useMemo(
    () =>
      createAutoTransport({ relayUrl: "wss://your-relay.example.com", roomId }),
    [roomId],
  );
  const client = useGameClient({
    reducer: gameReducer,
    initialState,
    createTransport: transport.createTransport,
    connectionKey: transport.connectionKey,
  });
  // ...
}
```

Handle `transport.kind === "none"` (no room code yet) before mounting the
client; see the `@couch-kit/client` README. If the same game also ships as an
Android TV app, this is the controller to bundle into it: a controller that only knows the relay cannot join the TV that serves it, so a relay-only controller must never be the one bundled into the TV app.

## API

`new RelayDisplayHost(options)` — `options` is the game's
`GameHostRuntimeConfig` (`reducer`, `initialState`, and the usual runtime knobs)
plus the relay coordinates:

| Option            | Description                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`             | WebSocket URL of **your** relay server                                                                                                                                                   |
| `reducer`         | The shared game reducer                                                                                                                                                                  |
| `initialState`    | The shared initial state                                                                                                                                                                 |
| `onRoomCode`      | Called once the room exists, with the code phones use to join                                                                                                                            |
| `roomId`          | Optional. Omit it (the normal case) and the relay mints a code; a code you supply may be refused as `ROOM_EXISTS`                                                                        |
| `onStatusChange`  | Called when the relay connection changes: `connecting` → `open`, then `reconnecting` ↔ `open` across drops, and `closed` at the end                                                      |
| `resume`          | Take the room back after a dropped connection (default `true`). `false` ends the room on any drop                                                                                        |
| `reconnect`       | Timing of the reconnect attempts after a drop: `{ baseDelayMs?, maxDelayMs?, random? }` (defaults 250 ms doubling to 4 s, each wait spread between half and all of it). Mostly for tests |
| `onError`         | Receives runtime and relay errors; relay errors are `RelayError` with a `code`                                                                                                           |
| `stateThrottleMs` | Minimum interval between state broadcasts. Defaults to 50ms here (not the LAN default of 33ms) so a continuously updating game stays inside the relay's per-connection rate limit        |

Instance members:

- `getState()` — current authoritative state.
- `subscribe(listener)` — subscribe to state changes; returns an unsubscribe fn.
- `dispatch(action)` — dispatch a trusted host-side action.
- `kickPlayer(playerId, reason?)` — remove a player immediately, notify their active connection with `KICKED`, and dispatch `__PLAYER_REMOVED__`; returns `true` if removed.
- `roomCode` — the room's code, or `null` until the relay confirms the room.
- `status` — `connecting` until the relay confirms the room, then `open`;
  `reconnecting` while taking the room back after a drop; `closed` once the
  room is gone.
- `subscribeActions(listener)` — every action the runtime reduces, from any
  source; pass the host to `useActionRecorder({ source })` to record sessions.
- `updateConfig(options)` — update callbacks, `reducer`, `project`,
  `authorizeAction`, and runtime timing/limit options in place without
  reconnecting or resetting state.
- `stop()` — tear down the runtime and close the relay socket.

## React (`@couch-kit/display/react`)

For React 18+ browser displays, import the hook or provider from the optional
`@couch-kit/display/react` subpath. The root `@couch-kit/display` entry remains
framework-agnostic with no React import.

### Hook: `useRelayDisplayHost`

```tsx
import { useRelayDisplayHost } from "@couch-kit/display/react";
import { gameReducer, initialState } from "./shared";

function DisplayApp() {
  const { state, dispatch, roomCode, status, error } = useRelayDisplayHost({
    url: "wss://your-relay.example.com",
    reducer: gameReducer,
    initialState,
  });

  if (status === "closed") {
    return <p>Room ended: {error?.message}</p>;
  }

  return (
    <main>
      <p>Room code: {roomCode ?? "Connecting..."}</p>
      <button onClick={() => dispatch({ type: "START" })}>Start</button>
      <pre>{JSON.stringify(state.players, null, 2)}</pre>
    </main>
  );
}
```

`useRelayDisplayHost(options)` accepts the same `RelayDisplayHostOptions` as
`new RelayDisplayHost(options)` and returns:

| Field              | Description                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `state`            | Current authoritative game state (subscribed via `useSyncExternalStore`)                                |
| `dispatch`         | Stable host-side dispatch function                                                                      |
| `kickPlayer`       | Stable function to remove a player immediately (`(playerId, reason?) => boolean`)                       |
| `roomCode`         | Room code phones join with, or `null` until the relay assigns one                                       |
| `status`           | Current `RelayDisplayStatus` (`connecting` \| `open` \| `reconnecting` \| `closed`)                     |
| `error`            | Latest error reported through `onError`, cleared when the connection opens or begins reconnecting       |
| `getState`         | Stable reader for canonical state without waiting for a re-render                                       |
| `subscribeActions` | Stable action-log subscriber; pass the hook result straight to `useActionRecorder({ source })`          |
| `host`             | Underlying `RelayDisplayHost` instance once mounted, or `null` before mount                             |

### Provider: `RelayDisplayProvider` & `useRelayDisplay`

Matches the ergonomics of `GameHostProvider` / `useGameHost` in
`@couch-kit/host`:

```tsx
import {
  RelayDisplayProvider,
  useRelayDisplay,
} from "@couch-kit/display/react";
import { gameReducer, initialState, type GameAction, type GameState } from "./shared";

function Scoreboard() {
  const { state, dispatch, roomCode, status } = useRelayDisplay<
    GameState,
    GameAction
  >();
  // ...
}

export function App() {
  return (
    <RelayDisplayProvider
      config={{
        url: "wss://your-relay.example.com",
        reducer: gameReducer,
        initialState,
      }}
    >
      <Scoreboard />
    </RelayDisplayProvider>
  );
}
```

### Lifecycle & live config updates

- **React `StrictMode` safe**: the WebSocket is opened inside an effect and
  closed with code `1000` on teardown, so StrictMode's double-mount leaves no
  leaked socket or room.
- **No reconnect on re-render**: inline callbacks (`onRoomCode`,
  `onStatusChange`, `onError`, `onPlayerJoined`, `onPlayerLeft`,
  `onPlayerAssetsLoaded`), `reducer`, `project`, `authorizeAction`, `canJoin`,
  `stateThrottleMs`, `disconnectTimeout`, `maxPlayers`, and `debug` update in
  place via `updateConfig`. Only changing `url`, `roomId`, or `resume` tears
  down and recreates the room.

### When the relay connection drops

When the room is created the relay hands the display a resume token. If the
display's socket then dies without closing — the tab's network blinks — the
relay keeps the room for 30 seconds, phones stay connected, and what they send
is held for the display. Meanwhile the display host:

- moves to `status: "reconnecting"`, keeping every player as they were,
- reconnects with backoff and claims the room with its token,
- on success, disconnects phones that left while it was away, connects phones
  that arrived (their held JOINs follow), re-sends the current state to
  everyone, and returns to `open`. The room code does not change.

The room ends instead — the display marks every player `connected: false`,
moves to `status: "closed"`, and reports the loss through `onError` — when:

- the 30 seconds run out, or the relay no longer has the room (it restarted);
- the relay closed the display on purpose (a rate-limit breach);
- `resume: false` is set, or the relay predates resumption and issued no token.

The game state stays readable after `closed`, so the display can show what
happened rather than a board that silently stopped updating. Phones see
`disconnectReason: "HOST_LEFT"`, which `describeRelayError` turns into a
message for the join screen.

A page reload is not a drop: the browser closes the socket on purpose and the
game state is gone with the page, so the relay ends the room at once. So does
`stop()`.

The host maps relay `PEER_JOINED` / `DATA` / `PEER_LEFT` to the runtime's
`handleConnection` / `handleMessage` / `handleDisconnect`, and implements the
runtime's transport by wrapping outbound messages in relay `DATA` envelopes
(unicast when addressed, room broadcast otherwise). Inbound phone messages are
size-bounded (`DEFAULT_MAX_MESSAGE_BYTES`) before parsing.

## Deploy your own relay — the SDK never points at anyone else's

The relay `url` is **required config with no default**. Couch Kit ships the relay
as _source you deploy yourself_
([`services/relay`](https://github.com/faluciano/react-native-couch-kit/tree/main/services/relay)),
not a hosted service. Every game you build points at the relay **you** deploy;
nobody consuming this SDK is routed through another developer's infrastructure.
One relay deployment can serve all of your games — it is game-agnostic and keyed
only by room code.
