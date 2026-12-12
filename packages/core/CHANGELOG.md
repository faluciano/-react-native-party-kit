# @couch-kit/core

## [0.13.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/core@0.12.0...@couch-kit/core@0.13.0) (2026-12-12)


### Features

* **runtime,host:** add canJoin room admission, kickPlayer, and typed project views ([#268](https://github.com/faluciano/react-native-couch-kit/issues/268)) ([5bac84c](https://github.com/faluciano/react-native-couch-kit/commit/5bac84c590679c300aed86e64ff1387aa6ad1788))

## 0.12.0

### Minor Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Runtime performance:**

  - With `project`, a player's view is only sent when it differs from the one that player already has. A change to one player's hand used to re-send every player's view: at 16 players and 100 KB of state that was 16 messages and about 1.6 MB per change, and is now 1 message and about 100 KB. A joining player is no longer sent the view from its `WELCOME` a second time. `resendState()` and a new transport still send every view.
  - New `shareStructure(previous, next)` in `@couch-kit/core`: returns a value equal to `next` that reuses every deeply-equal subtree of `previous`. The client uses it for incoming state.

### Patch Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** limits that stop one player from breaking the game for everyone.

  - New `maxPlayers` config (default 32). A JOIN from a new player beyond it is refused with the new `ROOM_FULL` error code (`ErrorCodes.ROOM_FULL` in `@couch-kit/core`); a player already in the game always gets back in. Disconnected players still inside their `disconnectTimeout` count. Before, anyone who could reach the host could add players without end, each one part of every broadcast.
  - Avatars are capped at 256 UTF-8 bytes (`MAX_PLAYER_AVATAR_BYTES`), down from 16,384 characters, and control characters are stripped from names and avatars. An avatar is for an emoji, an icon name or a short URL: three large avatars were enough to push every state update past a relay's frame limit. Data-URI avatars no longer fit and are dropped. `MAX_PLAYER_AVATAR_LENGTH` remains as a deprecated alias.
  - The player actions echoed in a `STATE_UPDATE` are bounded: an action over 2 KB of JSON is applied but not echoed, and at most 16 KB is echoed per update. A padded action could otherwise make the update that carried it too large to deliver.
  - A PING `id` is capped at 64 characters; it is echoed back in the PONG.
  - With `debug: true`, a JOIN's session secret is no longer written to the log.

## 0.11.3

### Patch Changes

- [#258](https://github.com/faluciano/react-native-couch-kit/pull/258) [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** limits that stop one player from breaking the game for everyone.

  - New `maxPlayers` config (default 32). A JOIN from a new player beyond it is refused with the new `ROOM_FULL` error code (`ErrorCodes.ROOM_FULL` in `@couch-kit/core`); a player already in the game always gets back in. Disconnected players still inside their `disconnectTimeout` count. Before, anyone who could reach the host could add players without end, each one part of every broadcast.
  - Avatars are capped at 256 UTF-8 bytes (`MAX_PLAYER_AVATAR_BYTES`), down from 16,384 characters, and control characters are stripped from names and avatars. An avatar is for an emoji, an icon name or a short URL: three large avatars were enough to push every state update past a relay's frame limit. Data-URI avatars no longer fit and are dropped. `MAX_PLAYER_AVATAR_LENGTH` remains as a deprecated alias.
  - The player actions echoed in a `STATE_UPDATE` are bounded: an action over 2 KB of JSON is applied but not echoed, and at most 16 KB is echoed per update. A padded action could otherwise make the update that carried it too large to deliver.
  - A PING `id` is capped at 64 characters; it is echoed back in the PONG.
  - With `debug: true`, a JOIN's session secret is no longer written to the log.

## 0.11.2

### Patch Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - `createGameReducer` throws `Reducer returned undefined for action "X"` when the game's reducer returns `undefined`, which is what a `switch` with no `default: return state` does. The host keeps the previous state and reports the error through `onError`. Before, the state silently became `undefined` and the first symptom was a crash on `state.players` somewhere else.

  Docs: the host README documents `project`, `authorizeAction`, `maxMessageBytes`, `getState`, `subscribeActions` and recording with `useActionRecorder({ source })`, shows `useGameHost<GameState, GameAction>()` (the untyped form did not compile), and gives the dev WebSocket URL with its `/ws` path. The runtime README lists the package's exports.

## 0.11.1

### Patch Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - `applyMiddleware` no longer swallows errors thrown by the reducer (or further down the chain). They used to be caught by each middleware's error boundary, logged as "Middleware N threw", and the action reported as applied. They now propagate, so the runtime reports them through `onError` and `ACTION_FAILED`. A middleware that throws on its own is still logged and skipped as before, and a middleware can still catch a downstream error itself.

## 0.11.0

### Minor Changes

- [#229](https://github.com/faluciano/react-native-couch-kit/pull/229) [`a899a61`](https://github.com/faluciano/react-native-couch-kit/commit/a899a6146a1de19d6c81807e622a1719046fc8ea) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** Games can decide which player actions the host accepts, and players learn what happened to their actions.

  - **`authorizeAction(action, playerId, state)`** runtime option, available on `GameHostProvider` and `RelayDisplayHost`. It runs for every player action after the runtime's own checks, with the action already stamped with the sender's `playerId`.
    - Return the action to apply, or a rewritten copy, for example to overwrite a player ID nested in the payload or strip a field players may not set.
    - Return `{ reject: reason }` to refuse it. The sender gets `FORBIDDEN_ACTION` with that reason.
    - It fails closed: a hook that throws or returns garbage refuses the action and reports through `onError`.
    - The result is re-stamped with the sender's ID and may not be an internal action type.
    - Host dispatches never pass through it.
  - **Action results.** An `ACTION` may carry an `id`. The host then answers with the new `ACTION_RESULT { id, ok, code?, message? }` message instead of staying silent on success. On the client, `sendActionWithResult(action)` returns a promise of that verdict: `{ ok: true }`, a refusal, or `NOT_CONNECTED` / `DISCONNECTED` / `NO_RESULT`. Use it to keep a button disabled until the host has answered, so a double tap sends one action. Refusals also reach `onError`. Actions sent without an `id` behave as before.
  - **Reducer failures are reported to the sender.** A player action whose reducer throws is now answered with the new `ACTION_FAILED` code.
  - **New exports.**
    - Core: `ErrorCodes`, the `ErrorCode` type, `ActionResult`, `MAX_ACTION_ID_LENGTH`, and `isInternalActionType()`. The runtime and middleware now share that one list of internal action types.
    - Runtime: `AuthorizeAction`, `ActionRejection` and `isActionRejection`.
    - Client: `ClientActionErrorCodes` and `DEFAULT_ACTION_RESULT_TIMEOUT`.
  - **`STATE_UPDATE.payload.action` change.** For a player action it is now the action as applied, including the sender's `playerId`.

## 0.10.3

### Patch Changes

- [#227](https://github.com/faluciano/react-native-couch-kit/pull/227) [`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e) Thanks [@faluciano](https://github.com/faluciano)! - A player who rejoins under a new name or avatar is renamed. `__PLAYER_RECONNECTED__` now carries the rejoining JOIN's `name` and `avatar`, and the reducer applies them. Before, a reconnect kept the old name, so "change name" in a controller did nothing. Recordings without them replay as before.

## 0.10.2

### Patch Changes

- [#225](https://github.com/faluciano/react-native-couch-kit/pull/225) [`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** `actionValidator` drops an action whose validator throws. Before, the middleware error boundary passed it on to the reducer, so a malformed payload (exactly what makes a validator like `(a) => a.payload.points > 0` throw) skipped validation. `isValidSecret` now also rejects secrets longer than 128 hex characters (`MAX_SECRET_HEX_LENGTH`), so a client cannot make the host hash and store an arbitrarily long string.

## 0.10.1

### Patch Changes

- [#208](https://github.com/faluciano/react-native-couch-kit/pull/208) [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890) Thanks [@faluciano](https://github.com/faluciano)! - `replayActions` wraps the reducer it is given with `createGameReducer`. A recording that contains internal actions (`__PLAYER_JOINED__` and the others a host recorder captures) now replays the way it ran. Before, those actions were silently ignored, because a game's own reducer does not handle them. Passing a reducer that is already wrapped is harmless.

## 0.10.0

### Minor Changes

- [#164](https://github.com/faluciano/react-native-couch-kit/pull/164) [`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e) Thanks [@faluciano](https://github.com/faluciano)! - Back the time-sync ping off to 30s once the clock estimate settles

  `useGameClient`'s clock sync pinged every 5 seconds for the life of the
  connection. It now starts there and doubles to a 30-second ceiling
  (`MAX_SYNC_INTERVAL`), resetting to the fast interval whenever a new socket is
  established, including after a reconnect.

  The first few pings are what converge the offset; the clock difference they
  measure does not drift on a human timescale, so the fast interval stops earning
  its cost within about a minute. On a relay transport it is not free: each ping
  is a message in and a `PONG` back out, and pings are the only traffic an idle
  table generates at all. A four-player lobby went from 5,760 relay messages an
  hour to under 1,000 while sitting untouched.

  `rtt` and `getServerTime()` are unchanged in accuracy — both are updated by the
  same `PONG` handling as before, just less often once settled. Games needing the
  old cadence can dispatch their own pings; the constants
  (`DEFAULT_SYNC_INTERVAL`, `MAX_SYNC_INTERVAL`, `SYNC_BACKOFF_FACTOR`) are
  exported from `@couch-kit/core`.

## 0.9.3

### Patch Changes

- [#122](https://github.com/faluciano/react-native-couch-kit/pull/122) [`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d) Thanks [@faluciano](https://github.com/faluciano)! - Extract the authoritative game state, sessions, authorization, rate limiting,
  and broadcast scheduling into a transport-neutral runtime package. The React
  Native host now adapts its existing HTTP and WebSocket servers to that runtime
  without changing the public `GameHostProvider` API.

  The core ESM package metadata and declaration imports are also made compatible
  with Node's ESM and `NodeNext` resolution so the runtime can be consumed from
  supported Node versions.

## 0.9.2

### Patch Changes

- [#85](https://github.com/faluciano/react-native-couch-kit/pull/85) [`0064a42`](https://github.com/faluciano/react-native-couch-kit/commit/0064a42e0593d2ed2734c27926c5df686dcf3b5f) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** Derive public player IDs with a real SHA-256 on React Native / Hermes.

  `derivePlayerId` hashes the session secret with SHA-256 via the Web Crypto API,
  but Hermes (where the host runs) does not expose `crypto.subtle`. The previous
  fallback used `derivePlayerIdLegacy`, which simply truncated the secret —
  exposing the first half of the raw session token as the public `playerId`
  broadcast in game state.

  The fallback now uses a dependency-free pure-JS SHA-256 that produces the exact
  same digest as `crypto.subtle`, so player IDs are secure and identical across
  all host runtimes. `derivePlayerIdLegacy` is retained only for reconnect
  migration of players who joined under the old scheme.

## 0.9.1

### Patch Changes

- [#54](https://github.com/faluciano/react-native-couch-kit/pull/54) [`6860811`](https://github.com/faluciano/react-native-couch-kit/commit/6860811ec2fc0648fd9fd9d676c1b6ebcb4d14d0) Thanks [@faluciano](https://github.com/faluciano)! - Move `createGameReducer` and `CreateGameReducerOptions` from `types.ts` into a dedicated `reducer.ts` module. This is an internal refactor — the public API is unchanged (both remain exported from `@couch-kit/core`) and runtime behaviour is identical. It also removes a circular import between `types.ts` and `middleware.ts`.

## 0.9.0

### Minor Changes

- [#36](https://github.com/faluciano/react-native-couch-kit/pull/36) [`a17371d`](https://github.com/faluciano/react-native-couch-kit/commit/a17371d9523e59c1fbffe94248bb2af080de3b51) Thanks [@faluciano](https://github.com/faluciano)! - Add CJS export for core package and fix host main field
  - Added `require` export condition and CJS build step to `@couch-kit/core` for CommonJS consumers
  - Fixed `@couch-kit/host` main field from `lib/index.d.ts` to `./src/index.tsx`
  - Removed `typescript` from core `peerDependencies`
  - Added `engines` field (`node >=18`) to all packages

## 0.8.3

### Patch Changes

- [#33](https://github.com/faluciano/react-native-couch-kit/pull/33) [`8773b1d`](https://github.com/faluciano/react-native-couch-kit/commit/8773b1d8687247f3f77faf116c041a26c634c8d0) Thanks [@faluciano](https://github.com/faluciano)! - Access `crypto` via `globalThis.crypto` to avoid `ReferenceError` in React Native's Hermes engine where `typeof crypto` throws instead of returning `"undefined"`. Fixes `derivePlayerId` and `generateId` on Android TV.

## 0.8.2

### Patch Changes

- [#31](https://github.com/faluciano/react-native-couch-kit/pull/31) [`e5178dc`](https://github.com/faluciano/react-native-couch-kit/commit/e5178dc666f95c2893e803f1f290abcfd7db6306) Thanks [@faluciano](https://github.com/faluciano)! - Fall back to legacy player ID derivation when `crypto.subtle` is unavailable (React Native / Hermes). Previously, `derivePlayerId` unconditionally called `crypto.subtle.digest("SHA-256", ...)` which threw in Hermes, silently preventing the JOIN handshake from completing and leaving clients stuck on a loading spinner.

## 0.8.1

### Patch Changes

- [#27](https://github.com/faluciano/react-native-couch-kit/pull/27) [`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8) Thanks [@faluciano](https://github.com/faluciano)! - Fix WebSocket connection failure caused by path mismatch: the client connected to `ws://host:8082` (root path `/`) while the server only accepted upgrades on `/ws`. Added shared `DEFAULT_WS_PATH` constant to `@couch-kit/core` and use it in both client URL construction and server handler registration.

## 0.8.0

### Minor Changes

- [#21](https://github.com/faluciano/react-native-couch-kit/pull/21) [`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133) Thanks [@faluciano](https://github.com/faluciano)! - Add `replayActions` utility function for replaying recorded game sessions against a reducer. Includes `Recording`, `RecordedAction`, `StateSnapshot`, and `ReplayResult` types.

## 0.7.0

### Minor Changes

- [#19](https://github.com/faluciano/react-native-couch-kit/pull/19) [`978616b`](https://github.com/faluciano/react-native-couch-kit/commit/978616b767031e02e24fe48de8dbdf37d15be783) Thanks [@faluciano](https://github.com/faluciano)! - Add middleware system with `applyMiddleware`, `actionLogger`, and `actionValidator`. Middleware can observe and transform actions flowing through `createGameReducer`. Includes error boundaries for fault tolerance.

## 0.6.0

### Minor Changes

- [#16](https://github.com/faluciano/react-native-couch-kit/pull/16) [`86b5ff3`](https://github.com/faluciano/react-native-couch-kit/commit/86b5ff353ce9baac0c48e6a8315bbb57eb155daf) Thanks [@faluciano](https://github.com/faluciano)! - ### Phase 1: Quick Wins — Bug Fixes, Security, and Cleanup

  **Bug fixes:**
  - Fix `simulate` command: add missing `secret` to JOIN payload so bots are no longer rejected with `INVALID_SECRET`
  - Send `RECONNECTED` message (instead of `WELCOME`) when a player reconnects, enabling clients to distinguish reconnections
  - Wire `ASSETS_LOADED` end-to-end: `usePreload` now accepts an optional `sendMessage` callback to notify the host when assets finish loading; host tracks per-player asset status
  - Include dispatched action(s) in `STATE_UPDATE` broadcasts via an action queue, so clients receive the `action` field

  **Security:**
  - Replace `derivePlayerId` with SHA-256 (Web Crypto API) — the old implementation exposed the first 16 hex chars of the player secret
  - Add dual-derivation migration: host tries SHA-256 first, falls back to legacy ID for existing players
  - Add per-socket rate limiting (60 actions/second) with `RATE_LIMITED` error response
  - Cache `socketId → playerId` mapping to avoid async derivation in hot paths

  **Cleanup:**
  - Remove dead code: `buffer-utils.ts`, `declarations.d.ts`, and their test file (TCP WebSocket remnants)
  - Deprecate unused constants: `MAX_FRAME_SIZE`, `KEEPALIVE_INTERVAL`, `KEEPALIVE_TIMEOUT` (will be removed in next major)
  - Extract `DEFAULT_DISCONNECT_TIMEOUT` constant (replaces hardcoded 5-minute magic number)
  - Add configurable `disconnectTimeout` to `GameHostConfig`

  **DX improvements:**
  - Auto-detect package manager in `bundle` command (checks lock files instead of hardcoding `bun`)
  - Show build output (`stdio: "inherit"` instead of `"ignore"`)
  - Log bot WELCOME/ERROR responses in `simulate` command

## 0.5.1

### Patch Changes

- [#9](https://github.com/faluciano/react-native-couch-kit/pull/9) [`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1) Thanks [@faluciano](https://github.com/faluciano)! - Add publishConfig with public access and provenance attestation to all packages. Add missing prepublishOnly build script to CLI package.

## 0.5.0

### Minor Changes

- Fix player state not restored on page refresh

  Players now maintain their identity across page refreshes and network reconnections. The library uses a stable player ID derived from a persistent session secret (stored in localStorage) instead of the ephemeral WebSocket socket ID.

  **New features:**
  - `__PLAYER_RECONNECTED__` internal action: dispatched when a returning player reconnects, preserving all game data (hand, score, turn, etc.)
  - `__PLAYER_REMOVED__` internal action: dispatched when a disconnected player times out (default: 5 minutes), permanently removing them from state
  - Race-safe disconnect handling: prevents marking a player as disconnected if they've already reconnected on a new socket
  - Secret validation: malformed session secrets are rejected at the JOIN boundary

  **Breaking changes:**
  - `state.players` keys are now stable derived player IDs instead of ephemeral socket IDs
  - `playerId` returned by `useGameClient()` and sent in `WELCOME` messages is now a stable identifier that persists across reconnections
  - `secret` field in `JOIN` payload is now required (was optional)

  **Security:**
  - Raw session secret is never stored on `IPlayer` or broadcast to clients
  - Only the derived public player ID is shared in game state

## 0.4.0

### Minor Changes

- 81a6d8d: Add compiled build output — packages now ship JS bundles in `dist/` and TypeScript declarations in `lib/` instead of raw `.ts` source. This ensures compatibility with bundlers that don't transpile `node_modules`.

## 0.3.3

### Patch Changes

- Improve type safety, error handling, and test coverage
  - Eliminated `any` types in host WebSocket server with proper `TcpSocketInstance` interface
  - Replaced 7 empty catch blocks with contextual debug logging
  - Fixed stale closure bug in `useGameClient` hook (`handlePong` ref pattern)
  - Added 34 tests for host package (EventEmitter + buffer utilities)
  - Extracted buffer utilities into standalone module for testability
  - Added `.prettierrc` configuration
  - Fixed React type version mismatch (`@types/react` 19 → 18)
  - Pinned `@types/bun` to deterministic version range
  - Tightened host peer dependencies from wildcards to minimum versions

## 0.3.2

### Patch Changes

- Comprehensive documentation improvements: fix inaccurate reducer examples, add TSDoc to all public APIs, expand core README with utility/constant docs, fix CLI hardcoded version and scaffold dependency, update host devDependencies.

## 0.3.1

### Patch Changes

- e763b56: Performance and dependency/bundle improvements

  **Dependency cleanup:**
  - Remove unused root-level dependencies (expo-\*, @react-native/assets-registry, js-sha1)
  - Move `buffer` from root to @couch-kit/host where it's actually used
  - Move `react-native-nitro-modules` to peerDependencies in @couch-kit/host
  - Remove unused `chalk` dependency from @couch-kit/cli
  - Replace `fs-extra`, `ora`, and `ws` with built-in alternatives in @couch-kit/cli

  **Bundle & tree-shaking:**
  - Add `sideEffects: false` to all library packages for better tree-shaking
  - Add modern `exports` field to all package.json files
  - Fix @couch-kit/core build target from `node` to `browser` (it's environment-agnostic)

  **Runtime performance:**
  - Throttle state broadcasts to ~30fps to reduce serialization overhead for fast-updating games
  - Replace per-event `Buffer.concat` with a growing buffer strategy in WebSocket server to reduce GC pressure
  - Replace deprecated `Buffer.slice()` with `Buffer.subarray()`

  **CLI improvements:**
  - Lazy-load CLI commands via dynamic `import()` for faster startup
  - Replace `ws` with Bun's native WebSocket
  - Replace `fs-extra` with `node:fs` built-in APIs
  - Replace `ora` with simple console output

## 0.3.0

### Minor Changes

- e31e980: Comprehensive code audit: security, correctness, performance, and type safety improvements

  **Core:**
  - Add shared constants module (ports, timeouts, frame limits, reconnection defaults)
  - Add `generateId()` utility using cryptographic randomness instead of `Math.random()`
  - Add `toErrorMessage()` for safe error extraction from unknown caught values
  - Add `InternalAction` type union and `InternalActionTypes` constants for `__HYDRATE__`, `__PLAYER_JOINED__`, `__PLAYER_LEFT__`
  - Update `createGameReducer()` to handle all internal actions with proper types (no more double-casts)
  - Expand reducer tests from 2 to 7 cases

  **Host:**
  - Rewrite `EventEmitter` as a generic class with full type safety on `on`/`off`/`once`/`emit`
  - Add WebSocket `maxFrameSize` enforcement to prevent OOM attacks
  - Add server-side keepalive pings to detect dead connections
  - Use `ManagedSocket` interface instead of mutating raw socket objects
  - Add graceful `stop()` with WebSocket close frames
  - Safe `broadcast()` and `send()` with per-socket error handling
  - Add client message validation and internal action injection prevention in provider
  - Fix WELCOME race condition using `queueMicrotask()`
  - Memoize context value to prevent unnecessary consumer re-renders
  - Add `loading` state to server hook

  **Client:**
  - Add configurable reconnection with `maxRetries`, `baseDelay`, `maxDelay` props
  - Fix stale closures via `configRef` pattern
  - Add `disconnect()` and `reconnect()` methods
  - Respect WebSocket close codes (1008, 1011 skip reconnection)
  - Add ping map TTL cleanup to prevent unbounded growth in time sync
  - Fix `usePreload` error swallowing — track and report `failedAssets`
  - Replace `JSON.stringify(assets)` dependency with stable ref comparison

  **CLI:**
  - Replace unsafe `(e as Error).message` casts with `toErrorMessage()`
  - Fix interval leak in simulate command — clear intervals on SIGINT

## 0.2.0

### Minor Changes

- 95cafe9: Fix critical bugs and improve reliability across all packages.

  **@couch-kit/core**: Make `IGameState.status` a flexible `string` type instead of a restrictive union, allowing games to define custom phases like `"round_end"` or `"game_over"`.

  **@couch-kit/client**: Fix WELCOME message handler to hydrate state immediately on connect instead of waiting for the next STATE_UPDATE broadcast. Add `name` and `avatar` config options to `useGameClient` so games can customize player identity. Wrap `localStorage` access in try/catch for Safari private browsing and restrictive WebView compatibility.

  **@couch-kit/host**: Rewrite WebSocket frame processing with proper buffer management — process all complete frames per TCP packet instead of only the first (fixes silent data loss). Add RFC 6455 opcode handling for close frames (send close response), ping frames (respond with pong), and graceful handling of binary/unknown frames. Fix corrupt JSON no longer permanently blocking a connection. Retain post-handshake data that arrives in the same TCP packet. Improve socket ID generation from ~5-6 chars to 21 chars to eliminate collision risk. Update stale `declarations.d.ts` to match actual `react-native-nitro-http-server` import.

  **@couch-kit/cli**: Fix `simulate` command default WebSocket URL from port 8081 to 8082 to match actual server port.

## 0.1.0

### Minor Changes

- - **Session Recovery:** Added support for session recovery. The client now stores a secret and sends it on join. The host tracks these secrets and restores the session (mapping the new socket to the old session).
  - **Automatic Hydration:** The client now automatically handles the `HYDRATE` action. Users no longer need to implement this in their reducer.
  - **Large Message Support:** The Host WebSocket implementation now supports messages larger than 64KB (64-bit frame lengths).

## 0.0.2

### Patch Changes

- Initial public release. Removed example apps, refactored logging, and prepared strictly typed packages for usage.
