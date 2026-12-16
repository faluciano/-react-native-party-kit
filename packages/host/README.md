# @couch-kit/host

The server-side library for React Native TV applications. This package turns your TV app into a local game server.

> **Looking for a working example?** Check out the [Buzz](https://github.com/faluciano/buzz-tv-party-game) starter project for a complete host setup including asset extraction, QR code display, and player tracking.

## Features

- **Dual-Port Architecture:**
  - **Port 8080:** Static File Server (serves the web controller).
  - **Port 8082:** WebSocket Game Server (handles real-time logic).
- **Session Recovery:** Tracks user secrets to support reconnection (handling page refreshes).
- **Smart Network Discovery:** Uses the device IPv4 address for LAN URLs.
- **Game Loop:** Manages the canonical `IGameState` using a reducer.
- **Dev Mode:** Supports hot-reloading the web controller during development.
- **Debug Mode:** Optional logging for troubleshooting connection issues.

## Installation

```bash
bun add @couch-kit/host
```

Then install the required peer dependencies:

```bash
npx expo install expo-file-system expo-network
bun add react-native-nitro-modules@~0.35.0
```

> **Note:** Keep `react-native-nitro-modules` on 0.35.x. The native HTTP server is generated against it, and Nitro minor versions change the generated C++ ABI.
>
> This library requires Expo modules (`expo-file-system`, `expo-network`) and `react-native-nitro-modules` as peer dependencies. These must be installed in your consumer app. React Native's autolinking will handle native setup automatically.

## Compatibility

| Dependency                   | Minimum Version |
| ---------------------------- | --------------- |
| `react`                      | `>= 18.2.0`     |
| `react-native`               | `>= 0.72.0`     |
| `react-native-nitro-modules` | `~0.35.0`       |
| `expo`                       | `>= 51.0.0`     |
| `expo-file-system`           | `>= 19.0.0`     |
| `expo-network`               | `>= 7.0.0`      |

> **New Architecture:** This package supports React Native's New Architecture (Fabric/TurboModules) via React Native 0.83+.

## API

### `<GameHostProvider config={...}>`

Config:

- `initialState`: initial host state
- `reducer`: `(state, action) => state` (shared reducer)
- `port?`: HTTP static server port (default `8080`)
- `wsPort?`: WebSocket game server port (default: HTTP `port` + 2, i.e. `8082`)
- `staticDir?`: absolute path to the directory of static files to serve. **Required on Android** — APK assets live inside a zip archive and cannot be served directly, so use this to point to a writable filesystem path where you've extracted the `www/` assets at runtime. On iOS, defaults to the bundle directory + `/www`.
- `devMode?`: if true, do not start the TV static file server; instead point phones at `devServerUrl`
- `devServerUrl?`: URL of your laptop dev server (e.g. `http://192.168.1.50:5173`)
- `stateThrottleMs?`: minimum interval (ms) between state broadcasts (default `33` ≈ 30fps)
- `disconnectTimeout?`: time (ms) before a disconnected player is permanently removed (default `300000` = 5 minutes)
- `debug?`: enable verbose logs
- `project?`: `(state, playerId) => view`. Sends each player only their own view, so hidden hands never reach other phones. Use it for any game with hidden information; the controller then omits its `reducer`. See the `@couch-kit/runtime` README.
- `authorizeAction?`: `(action, playerId, state) => action | { reject }`. The game's rule for which player actions the host accepts. Fails closed.
- `maxMessageBytes?`: largest message a phone may send, checked before parsing (default 256 KiB)
- `onPlayerJoined?`, `onPlayerLeft?`, `onPlayerAssetsLoaded?`, `onError?`: callbacks, described under [System Actions](#system-actions) below

### `useGameHost<GameState, GameAction>()`

The hook cannot infer your game's types, so name them: `useGameHost<GameState, GameAction>()`. Without them `state` is the base `IGameState` and your own fields do not typecheck.

Returns:

- `state`: canonical host state
- `dispatch(action)`: dispatches an action into your reducer
- `getState()`: the current state, for code that runs outside render
- `subscribeActions(listener)`: every action the host reduces, from any source (players, the host's own `dispatch`, joins and leaves). `useActionRecorder({ source })` uses it
- `serverUrl`: HTTP URL phones should open (or `devServerUrl` in dev mode)
- `serverError`: controller (static file) server error, if it failed to start
- `wsError`: game WebSocket server error, if it failed to start (e.g. the port is taken). Phones can load the controller but cannot connect while this is set, so show it instead of the join QR code. `null` while starting or listening.

### `useExtractAssets(manifest)`

Extracts bundled web assets from the APK to a writable directory so the native HTTP server can serve them.

On Android, assets live inside the APK and cannot be served directly. This hook copies each file listed in the manifest from the APK to the device filesystem. On iOS, extraction is skipped since assets are accessible from the bundle directory.

```tsx
import { useExtractAssets } from "@couch-kit/host";
import manifest from "./www/www-manifest.json";

function App() {
  const { staticDir, loading, error } = useExtractAssets(manifest);

  if (loading) return <Text>Extracting assets...</Text>;
  if (error) return <Text>Error: {error}</Text>;

  return (
    <GameHostProvider config={{ staticDir, reducer, initialState }}>
      ...
    </GameHostProvider>
  );
}
```

| Property    | Type                  | Description                                       |
| ----------- | --------------------- | ------------------------------------------------- |
| `staticDir` | `string \| undefined` | Filesystem path to extracted assets, or undefined |
| `loading`   | `boolean`             | Whether extraction is in progress                 |
| `error`     | `string \| null`      | Error message if extraction failed                |

## System Actions

The host automatically dispatches internal system actions (`__PLAYER_JOINED__`, `__PLAYER_LEFT__`, `__PLAYER_RECONNECTED__`, `__PLAYER_REMOVED__`, `__HYDRATE__`) into `createGameReducer`, which handles them for you. **You do not need to handle these in your reducer.**

Player tracking (`state.players`) is managed automatically:

- When a player joins, they are added to `state.players` with `connected: true`.
- When a player disconnects, they are marked as `connected: false`.
- If a player reconnects from the same device/browser, they are automatically reassigned their previous player data via `__PLAYER_RECONNECTED__` (sets `connected: true`, preserves hand, score, etc.).
- If a disconnected player does not reconnect within the timeout window (default: 5 minutes), they are permanently removed from `state.players` via `__PLAYER_REMOVED__`.

Game logic that iterates over `state.players` should account for players being removed after the timeout.

To react to player events outside of state (e.g., logging, analytics), use the callback config options:

- `onPlayerJoined?: (playerId: string, name: string) => void` -- called when a player successfully joins.
- `onPlayerLeft?: (playerId: string) => void` -- called when a player disconnects.
- `onPlayerAssetsLoaded?: (playerId: string) => void` -- called when a player's controller reports it finished preloading assets. Fires again after each reconnect.
- `onError?: (error: Error) => void` -- called when a server error occurs.

### 1. Configure the Provider

Wrap your root component (or the game screen) with `GameHostProvider`.

```tsx
import { GameHostProvider } from "@couch-kit/host";
import { gameReducer, initialState } from "./shared/gameLogic";

export default function App() {
  return (
    <GameHostProvider
      config={{
        reducer: gameReducer,
        initialState: initialState,
        port: 8080, // Optional: HTTP port (default 8080)
        wsPort: 8082, // Optional: WebSocket port (default: port + 2)
        debug: true, // Optional: Enable detailed logs
      }}
    >
      <GameScreen />
    </GameHostProvider>
  );
}
```

### 2. Access State & Actions

Use the `useGameHost` hook to access the game state, dispatch actions, and get the server URL (for QR codes).

```tsx
import { useGameHost } from "@couch-kit/host";
import QRCode from "react-native-qrcode-svg";
import { View, Text, Button } from "react-native";

function GameScreen() {
  const { state, dispatch, serverUrl, serverError, wsError } = useGameHost<
    GameState,
    GameAction
  >();

  // The controller page (serverError) or the game server (wsError) could not
  // start: a join QR code would lead nowhere, so show the problem instead.
  const hostError = serverError ?? wsError;
  if (hostError) return <Text>Cannot host: {hostError.message}</Text>;

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      {state.status === "lobby" && (
        <>
          <Text style={{ fontSize: 24, marginBottom: 20 }}>Join the Game!</Text>
          {serverUrl && <QRCode value={serverUrl} size={200} />}
          <Text style={{ marginTop: 20 }}>Scan to connect</Text>
          <Text>Players Connected: {Object.keys(state.players).length}</Text>

          <Button
            title="Start Game"
            onPress={() => dispatch({ type: "START_GAME" })}
          />
        </>
      )}

      {state.status === "playing" && (
        <Text style={{ fontSize: 40 }}>Current Score: {state.score}</Text>
      )}
    </View>
  );
}
```

## Development Mode

To iterate on your web controller without rebuilding the Android app constantly:

1. Start your web project locally (`vite dev` usually runs on `localhost:5173`).
2. Configure the Host to point to your laptop:

```tsx
<GameHostProvider
    config={{
        reducer: gameReducer,
        initialState,
        devMode: true,
        devServerUrl: 'http://192.168.1.50:5173' // Your laptop's IP
    }}
>
```

The TV will now tell phones to load the controller from your laptop.

Important: when the controller is served from the laptop, the client-side hook cannot infer the TV WebSocket host from `window.location.hostname`. In dev mode, pass `url: "ws://TV_IP:8082/ws"` to `useGameClient()` (the path `/ws` is required).

## Bundling / Assets

In production, the host serves static controller assets from the iOS bundle directory + `/www` by default. On Android, `staticDir` must be provided since bundle assets live inside the APK.

The CLI `couch-kit bundle` copies your web build output into `android/app/src/main/assets/www` (default). Ensure your app packaging makes those assets available under the expected `www` folder.

## Additional Hooks

### `useActionRecorder()`

Records game actions with timestamps for session replay and debugging. Useful for testing, bug reproduction, and replay-based features.

```tsx
import { useActionRecorder, useGameHost } from "@couch-kit/host";
import type { GameAction, GameState } from "./shared/gameLogic";

function GameScreen() {
  const host = useGameHost<GameState, GameAction>();
  const { state, dispatch } = host;
  // With `source`, every action the host reduces is recorded by itself:
  // players' actions and joins/leaves as well as the host's own dispatches.
  const { isRecording, recordedCount, startRecording, stopRecording } =
    useActionRecorder<GameState, GameAction>({ source: host });

  const handleStartRecording = () => startRecording(state);
  const handleStop = () => {
    const recording = stopRecording();
    // Save recording JSON for later replay via `couch-kit replay`
    console.log(JSON.stringify(recording));
  };

  return (
    <View>
      <Text>Actions recorded: {recordedCount}</Text>
      <Button
        title={isRecording ? "Stop" : "Record"}
        onPress={isRecording ? handleStop : handleStartRecording}
      />
      <Button title="Reset" onPress={() => dispatch({ type: "RESET" })} />
    </View>
  );
}
```

Returns:

- `isRecording`: whether a recording session is active
- `recordedCount`: number of actions captured so far
- `startRecording(currentState, metadata?)`: begin recording from the given state
- `stopRecording()`: end recording and return the `ActionRecording` object (or `null`)
- `recordAction(action)`: capture a single action with a timestamp. Only needed without `source`: then nothing is recorded automatically, and a recording made this way holds only the host's own dispatches, so a replay lacks the players' actions. Prefer `useActionRecorder({ source: useGameHost() })`. Resulting states are not stored; replay recomputes them from `initialState` and the reducer. No-op when no recording is active.
- `exportRecording()`: the current recording as a JSON string (or `null`)
- `discardRecording()`: drop the current recording and reset the count

### `getBestIpAddress()`

Returns the device's best LAN IPv4 address (or `null`). Used internally by the provider but exported for custom networking UI (e.g., displaying a manual connect URL).

It lists the TV's network interfaces through the package's small Android Expo module (`CouchKitNetwork`, autolinked, so rebuild the app after upgrading) and prefers a private address on Ethernet or Wi-Fi. A VPN tunnel (the Tailscale app, a WireGuard client) is used only when nothing else is up, so a TV running one still advertises the address phones on the LAN can reach. In a build without the module it falls back to `expo-network`.

```tsx
import { getBestIpAddress } from "@couch-kit/host";

const ip = await getBestIpAddress(); // e.g. "192.168.1.99"
```
