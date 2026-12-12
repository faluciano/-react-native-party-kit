# @couch-kit/runtime

## [0.14.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/runtime@0.13.0...@couch-kit/runtime@0.14.0) (2026-12-12)


### Features

* **runtime,host:** add canJoin room admission, kickPlayer, and typed project views ([#268](https://github.com/faluciano/react-native-couch-kit/issues/268)) ([5bac84c](https://github.com/faluciano/react-native-couch-kit/commit/5bac84c590679c300aed86e64ff1387aa6ad1788))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/core bumped to 0.13.0

## 0.13.0

### Minor Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Runtime performance:**

  - With `project`, a player's view is only sent when it differs from the one that player already has. A change to one player's hand used to re-send every player's view: at 16 players and 100 KB of state that was 16 messages and about 1.6 MB per change, and is now 1 message and about 100 KB. A joining player is no longer sent the view from its `WELCOME` a second time. `resendState()` and a new transport still send every view.
  - New `shareStructure(previous, next)` in `@couch-kit/core`: returns a value equal to `next` that reuses every deeply-equal subtree of `previous`. The client uses it for incoming state.

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** limits that stop one player from breaking the game for everyone.

  - New `maxPlayers` config (default 32). A JOIN from a new player beyond it is refused with the new `ROOM_FULL` error code (`ErrorCodes.ROOM_FULL` in `@couch-kit/core`); a player already in the game always gets back in. Disconnected players still inside their `disconnectTimeout` count. Before, anyone who could reach the host could add players without end, each one part of every broadcast.
  - Avatars are capped at 256 UTF-8 bytes (`MAX_PLAYER_AVATAR_BYTES`), down from 16,384 characters, and control characters are stripped from names and avatars. An avatar is for an emoji, an icon name or a short URL: three large avatars were enough to push every state update past a relay's frame limit. Data-URI avatars no longer fit and are dropped. `MAX_PLAYER_AVATAR_LENGTH` remains as a deprecated alias.
  - The player actions echoed in a `STATE_UPDATE` are bounded: an action over 2 KB of JSON is applied but not echoed, and at most 16 KB is echoed per update. A padded action could otherwise make the update that carried it too large to deliver.
  - A PING `id` is capped at 64 characters; it is echoed back in the PONG.
  - With `debug: true`, a JOIN's session secret is no longer written to the log.

### Patch Changes

- Updated dependencies [[`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c)]:
  - @couch-kit/core@0.12.0

## 0.12.0

### Minor Changes

- [#258](https://github.com/faluciano/react-native-couch-kit/pull/258) [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** limits that stop one player from breaking the game for everyone.

  - New `maxPlayers` config (default 32). A JOIN from a new player beyond it is refused with the new `ROOM_FULL` error code (`ErrorCodes.ROOM_FULL` in `@couch-kit/core`); a player already in the game always gets back in. Disconnected players still inside their `disconnectTimeout` count. Before, anyone who could reach the host could add players without end, each one part of every broadcast.
  - Avatars are capped at 256 UTF-8 bytes (`MAX_PLAYER_AVATAR_BYTES`), down from 16,384 characters, and control characters are stripped from names and avatars. An avatar is for an emoji, an icon name or a short URL: three large avatars were enough to push every state update past a relay's frame limit. Data-URI avatars no longer fit and are dropped. `MAX_PLAYER_AVATAR_LENGTH` remains as a deprecated alias.
  - The player actions echoed in a `STATE_UPDATE` are bounded: an action over 2 KB of JSON is applied but not echoed, and at most 16 KB is echoed per update. A padded action could otherwise make the update that carried it too large to deliver.
  - A PING `id` is capped at 64 characters; it is echoed back in the PONG.
  - With `debug: true`, a JOIN's session secret is no longer written to the log.

### Patch Changes

- Updated dependencies [[`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4)]:
  - @couch-kit/core@0.11.3

## 0.11.1

### Patch Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - `createGameReducer` throws `Reducer returned undefined for action "X"` when the game's reducer returns `undefined`, which is what a `switch` with no `default: return state` does. The host keeps the previous state and reports the error through `onError`. Before, the state silently became `undefined` and the first symptom was a crash on `state.players` somewhere else.

  Docs: the host README documents `project`, `authorizeAction`, `maxMessageBytes`, `getState`, `subscribeActions` and recording with `useActionRecorder({ source })`, shows `useGameHost<GameState, GameAction>()` (the untyped form did not compile), and gives the dev WebSocket URL with its `/ws` path. The runtime README lists the package's exports.

- Updated dependencies [[`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd)]:
  - @couch-kit/core@0.11.2

## 0.11.0

### Minor Changes

- [#254](https://github.com/faluciano/react-native-couch-kit/pull/254) [`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2) Thanks [@faluciano](https://github.com/faluciano)! - New `onPlayerAssetsLoaded(playerId)` config callback, fired each time a joined player's controller reports `ASSETS_LOADED` (it may report again after a reconnect). Errors it throws are contained and reported through `onError`. Messages from connections that have not joined, or whose session was taken over, are ignored.

## 0.10.0

### Minor Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - Runtime fixes from an improvements pass:

  - A JOIN whose reply fails (for example, a `project` that throws for the new player) is now rolled back like a disconnect, so the client's retry reconnects instead of getting `ALREADY_JOINED`.
  - When a second connection joins with the same secret, the old connection stops receiving state updates and can JOIN again to take its session back. Before, it kept receiving state but could neither act nor rejoin.
  - The host now stamps `timestamp: Date.now()` on every player action, alongside `playerId`. A client-supplied `timestamp` is overwritten, so a game can trust it to order actions.
  - `updateConfig` applies a new `reducer` instead of silently keeping the original, so Fast Refresh edits and reducers that close over props take effect.
  - `stop()` calls `onPlayerLeft` for each player it marks disconnected, and drops queued actions.
  - Removed the write-only `assetsLoaded` bookkeeping.

### Patch Changes

- Updated dependencies [[`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513)]:
  - @couch-kit/core@0.11.1

## 0.9.0

### Minor Changes

- [#231](https://github.com/faluciano/react-native-couch-kit/pull/231) [`495dac0`](https://github.com/faluciano/react-native-couch-kit/commit/495dac0441684212f8caa049de85b7122f5fffd6) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** `createAutoTransport({ relayUrl, roomId?, url?, wsPort? })` in `@couch-kit/client` lets one controller build work both on the TV's local network and through the relay.

  - A room code, given or from `?room=` in the page URL, always selects the relay.
  - A page served over `http:` from a local-network address (the TV host) selects the LAN socket at HTTP port + 2.
  - Otherwise it returns `kind: "none"`, with reason `NEEDS_ROOM_CODE` or `NO_RELAY_URL`.

  The result carries `kind` (to show "Local" vs "Room ABCD"), plus `createTransport` and `connectionKey` to pass to `useGameClient`. The relay URL is supplied by the app, typically from build config, so it never needs to come from the page URL. Also new: `isLocalNetworkHost(hostname)`. `CreateRoomMessage.roomId` is now optional, matching how displays ask the relay to pick a code.

  `GameHostRuntime.stop()` no longer strands players. `GameHostProvider` stops and reuses the runtime on a StrictMode or Fast Refresh remount, and it used to leave every connected player marked `connected: true` forever. Players already waiting for removal were never removed. Now `stop()` marks live players disconnected. When a transport is attached again, those players and any pending removals get a fresh disconnect timeout, and a player who rejoins first is kept. A final `stop()` leaves no timers running. `HostSessionManager.clearRemovalTimers()` now returns the removals it cancelled.

  `RelayDisplayHost` no longer sits at `connecting` forever when the relay refuses to create the room (`ROOM_EXISTS`, `SERVER_BUSY`). It closes the socket, moves to `closed`, and reports the `RelayError`. A room that ends is also no longer reported twice when its socket's close event follows.

## 0.8.0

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

### Patch Changes

- Updated dependencies [[`a899a61`](https://github.com/faluciano/react-native-couch-kit/commit/a899a6146a1de19d6c81807e622a1719046fc8ea)]:
  - @couch-kit/core@0.11.0

## 0.7.1

### Patch Changes

- [#227](https://github.com/faluciano/react-native-couch-kit/pull/227) [`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e) Thanks [@faluciano](https://github.com/faluciano)! - A player who rejoins under a new name or avatar is renamed. `__PLAYER_RECONNECTED__` now carries the rejoining JOIN's `name` and `avatar`, and the reducer applies them. Before, a reconnect kept the old name, so "change name" in a controller did nothing. Recordings without them replay as before.
- Updated dependencies [[`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e)]:
  - @couch-kit/core@0.10.3

## 0.7.0

### Minor Changes

- [#225](https://github.com/faluciano/react-native-couch-kit/pull/225) [`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** A player can no longer join as someone else. A JOIN used to fall back to a "legacy" player ID made from the first 16 characters of the secret. Player IDs are public (they key `state.players`, which every client receives), so a client could send a secret that starts with another player's ID, get `RECONNECTED` as that player with their projected view, and act as them. The runtime now maps a secret only to its SHA-256 player ID. The `derivePlayerIdLegacy` option of `HostSessionManager` is removed.

  **Security:** Errors thrown by game code no longer escape the runtime. A reducer that throws on a player's action leaves the state unchanged and is reported through `onError`. A `project` that throws for one player skips only that player's update, where it used to throw from the broadcast timer and lose the update for everyone. A state subscriber that throws no longer stops state from being broadcast. A failed JOIN is reported through `onError` as well as answered with `JOIN_FAILED`.

### Patch Changes

- Updated dependencies [[`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323)]:
  - @couch-kit/core@0.10.2

## 0.6.0

### Minor Changes

- [#210](https://github.com/faluciano/react-native-couch-kit/pull/210) [`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d) Thanks [@faluciano](https://github.com/faluciano)! - New `resendState()`: schedules a state update to every joined connection as if the state had just changed. It is for a transport that may have lost updates, such as a relay connection that dropped and came back.

## 0.5.0

### Minor Changes

- [#208](https://github.com/faluciano/react-native-couch-kit/pull/208) [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890) Thanks [@faluciano](https://github.com/faluciano)! - Bound the host's replies to a flooding client, stop broadcasting to sockets that never joined, and publish every reduced action.

  - The per-connection rate limit (60 per second) now counts every inbound message, not just actions. Pings, malformed frames and forbidden actions each cost the host a reply, and none of them were limited. Only the first message over the limit gets a `RATE_LIMITED` error; the rest of that second is dropped silently. Before, every rejected action earned its own error, so a client could make the host send as fast as it received. Over the relay those replies count against the display's own budget, and when the relay closes the display the room ends. `RateLimitResult` gains `firstRejection`.
  - `GameRuntimeTransport.broadcast` receives a second argument, `recipients`: the connections that have completed a JOIN. Transports that address sockets themselves should send to those only. Nothing is broadcast while nobody has joined. Existing one-argument implementations still type-check.
  - New `subscribeActions(listener)`: every action the runtime reduces, in order, whatever its source (host dispatches, player actions stamped with `playerId`, and `__PLAYER_JOINED__` and the other lifecycle actions) and whether or not it changed state. A throwing listener is reported through `onError`. New type: `RuntimeActionListener`.

### Patch Changes

- Updated dependencies [[`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890)]:
  - @couch-kit/core@0.10.1

## 0.4.0

### Minor Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`9465677`](https://github.com/faluciano/react-native-couch-kit/commit/9465677b63ad58273b8c0dee98ebece5d477a074) Thanks [@faluciano](https://github.com/faluciano)! - Make state broadcasts a real throttle and harden JOIN handling.

  - `BroadcastScheduler` no longer resets its timer on every change. It was a debounce: a host updating faster than `stateThrottleMs` sent nothing until the updates paused. The first change now opens a window and everything inside it is coalesced into one broadcast when the window closes.
  - Projected games (`project`) no longer attach client actions to `STATE_UPDATE`. They leaked one player's action payload to every other player, which is what a projection exists to prevent.
  - Actions that leave state unchanged are no longer queued for the next `STATE_UPDATE`, and the queue is capped. Previously they accumulated without bound until an unrelated change flushed them all.
  - A JOIN whose socket closes while the player ID is being derived no longer touches session state. It used to cancel the player's pending removal (leaving a disconnected ghost forever) and could orphan their live connection. `HostSessionManager` gains `derivePlayerIdFor` and `registerJoin` for this; `handleJoin` is unchanged.
  - JOIN fields are sanitized: the name is trimmed, capped at 64 characters and never blank; an avatar that is not a string of at most 16 KiB is dropped (the avatar is re-sent on every state update). A non-string `avatar` is rejected as `INVALID_MESSAGE`. New exports: `sanitizePlayerName`, `sanitizePlayerAvatar`, `MAX_PLAYER_NAME_LENGTH`, `MAX_PLAYER_AVATAR_LENGTH`, `DEFAULT_PLAYER_NAME`.

## 0.3.0

### Minor Changes

- [#164](https://github.com/faluciano/react-native-couch-kit/pull/164) [`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e) Thanks [@faluciano](https://github.com/faluciano)! - Send a projected state update as one relay frame instead of one per player

  A game with a `project` function sends every player their own view, which meant
  one WebSocket frame per player for every state change. Relays bill and
  rate-limit per inbound frame, so a four-player table paid four messages for one
  update and spent four of the display's 30-per-second budget.

  `GameRuntimeTransport` gains an optional `sendMany(entries)`. When a transport
  implements it, the runtime hands over the whole projected batch at once;
  transports that do not — the LAN WebSocket path — keep receiving one `send` per
  connection and are unaffected.

  `RelayDisplayHost` implements it with a new `DATA_MULTI` envelope carrying a
  peer-id-to-payload map, which the relay unpacks into ordinary `DATA` frames.
  Phones need no update — nothing on the client side can tell a batched update
  from a unicast one. If the combined frame would exceed the relay's 256KB
  ceiling, the display falls back to individual frames rather than send something
  the relay would drop.

  Relays must be updated before displays: both bundled implementations
  (`services/relay`, `services/relay-worker`) understand `DATA_MULTI`, and an
  older relay answers it with `MALFORMED`. The type is host-only — a phone sending
  it is rejected, so it cannot be used to reach another phone directly.

### Patch Changes

- Updated dependencies [[`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e)]:
  - @couch-kit/core@0.10.0

## 0.2.0

### Minor Changes

- [#155](https://github.com/faluciano/react-native-couch-kit/pull/155) [`4f297a1`](https://github.com/faluciano/react-native-couch-kit/commit/4f297a19c442541703c3bee7bee26354ae3476a4) Thanks [@faluciano](https://github.com/faluciano)! - Hidden information can now be hidden for real: `GameHostRuntimeConfig` takes an
  optional `project(state, playerId)` that narrows the authoritative state to what
  one player may see.

  Without it the runtime broadcasts the same state to everyone, so hiding a hand
  depends on the client choosing not to look — any player could read opponents'
  cards from devtools. With it, the data never reaches their device: the runtime
  sends each connection its own projection, in `WELCOME`, `RECONNECTED`, and every
  state update.

  Games with no hidden information omit `project` and are unchanged — state is
  still broadcast in one frame.

  Because a projected client holds a _view_ rather than the whole state, it cannot
  run the game reducer, so `ClientConfig.reducer` is now optional. Omit it and the
  client renders what the host sends (no optimistic updates); a round trip is
  imperceptible for turn-based games, and it is what makes the guarantee real.

## 0.1.0

### Minor Changes

- [#122](https://github.com/faluciano/react-native-couch-kit/pull/122) [`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d) Thanks [@faluciano](https://github.com/faluciano)! - Extract the authoritative game state, sessions, authorization, rate limiting,
  and broadcast scheduling into a transport-neutral runtime package. The React
  Native host now adapts its existing HTTP and WebSocket servers to that runtime
  without changing the public `GameHostProvider` API.

  The core ESM package metadata and declaration imports are also made compatible
  with Node's ESM and `NodeNext` resolution so the runtime can be consumed from
  supported Node versions.

### Patch Changes

- Updated dependencies [[`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d)]:
  - @couch-kit/core@0.9.3
