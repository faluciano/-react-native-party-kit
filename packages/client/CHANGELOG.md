# @couch-kit/client

## [0.25.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/client@0.24.0...@couch-kit/client@0.25.0) (2026-12-12)


### Features

* **client,display:** finalize JOIN_REJECTED/KICKED in GameClient and expose display kickPlayer ([#275](https://github.com/faluciano/react-native-couch-kit/issues/275)) ([9cbb5c0](https://github.com/faluciano/react-native-couch-kit/commit/9cbb5c040bca4e1d129f8613f0fd636ad772ff18))

## [0.24.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/client@0.23.0...@couch-kit/client@0.24.0) (2026-12-12)


### Features

* **client:** extract framework-agnostic GameClient core and relax projected view typing ([#271](https://github.com/faluciano/react-native-couch-kit/issues/271)) ([3e68940](https://github.com/faluciano/react-native-couch-kit/commit/3e6894074c8f9d3bba56cc15f77e3a57134ece06))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/core bumped to 0.13.0

## 0.23.0

### Minor Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Runtime performance:**

  - Reconnection delays are now spread at random below their backoff ceiling ("full jitter"). Before, every phone in a room retried at exactly 1, 3, 7, 15 and 25 seconds after the host went away, so they all hit the host, or the relay's per-address connection limit, in the same instant.
  - **`maxRetries` now counts only the exponential attempts.** After them the client used to give up until the page was hidden and shown again, which stranded every phone when a TV app took more than about 25 seconds to come back. It now keeps trying about once per `maxDelay` for as long as the page is visible. A hidden page stops, and reconnects when shown. Final closes (a wrong room code, a full game) are still never retried. Pass the new `keepRetrying: false` for the old behaviour.
  - New `random` option (default `Math.random`) for the delays, and `computeBackoffDelay` takes an optional random source; without one it returns the ceiling as before. New `computeSteadyRetryDelay`.
  - An update from the host now reuses the parts of the previous state that did not change, so `useMemo` and `React.memo` keyed on a slice of state hold. An update that changes nothing no longer changes `state` at all, and with no local reducer it causes no render.
  - `useDebugPanel` no longer renders twice for every state update.
  - `RelayDisplayHost`: reconnect waits are spread between half of the backoff ceiling and all of it, and can be tuned with the new `reconnect` option. Per-player views that do not fit one relay frame are packed into as few `DATA_MULTI` frames as will hold them, instead of one frame per player, and each view is serialized once instead of three times.

### Patch Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** oversized broadcasts and full games are handled instead of failing silently.

  - `@couch-kit/display`: a broadcast larger than the relay's 256 KiB frame limit is no longer sent only to be dropped. The display first retries without the echoed player actions; if the state itself is too large, it reports one `RelayError` (`MESSAGE_TOO_LARGE`) through `onError` and says what to do about it.
  - `@couch-kit/client`: a `ROOM_FULL` error from the host is final. The client closes instead of retrying, and `disconnectReason` is `"ROOM_FULL"`.

- Updated dependencies [[`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c)]:
  - @couch-kit/core@0.12.0

## 0.22.1

### Patch Changes

- [#258](https://github.com/faluciano/react-native-couch-kit/pull/258) [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** oversized broadcasts and full games are handled instead of failing silently.

  - `@couch-kit/display`: a broadcast larger than the relay's 256 KiB frame limit is no longer sent only to be dropped. The display first retries without the echoed player actions; if the state itself is too large, it reports one `RelayError` (`MESSAGE_TOO_LARGE`) through `onError` and says what to do about it.
  - `@couch-kit/client`: a `ROOM_FULL` error from the host is final. The client closes instead of retrying, and `disconnectReason` is `"ROOM_FULL"`.

- Updated dependencies [[`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4)]:
  - @couch-kit/core@0.11.3

## 0.22.0

### Minor Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - - New `ConnectableAutoTransport` type: a `createAutoTransport()` result once `kind: "none"` is ruled out, for a prop that receives the transport.
  - `createAutoTransport` options and `useGameClient`'s `createTransport` accept `undefined` under `exactOptionalPropertyTypes`, so `relayUrl: import.meta.env.VITE_RELAY_URL` and `createTransport: transport.createTransport` typecheck in a strict project (such as the one `couch-kit init` scaffolds).
  - A missing or empty relay `url` now throws `relay url is required (is VITE_RELAY_URL … set at build time?)` from `createRelayTransport`, `relayRoomUrl` and `new RelayDisplayHost`, instead of `undefined is not an object (evaluating 'url.replace')`.
  - The READMEs now lead with `createAutoTransport` and warn that a relay-only controller bundled into the TV app cannot join the TV.

### Patch Changes

- Updated dependencies [[`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd)]:
  - @couch-kit/core@0.11.2

## 0.21.0

### Minor Changes

- [#254](https://github.com/faluciano/react-native-couch-kit/pull/254) [`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2) Thanks [@faluciano](https://github.com/faluciano)! - Connection health, joins, clock sync and asset reporting:

  - When the page resumes and the connection still looks open, the client sends a PING and drops the connection if nothing comes back within `livenessTimeoutMs` (default 5000, `0` disables). Phones that slept on a dead socket no longer show "connected" forever.
  - A connection that has not been welcomed within `handshakeTimeoutMs` (default 10000, `0` disables) is dropped and retried. This covers a socket stuck connecting and a relay that never confirms the join.
  - A `JOIN_FAILED` from the host is retried with the usual backoff. The retry budget now resets once a join succeeds, not when the socket opens.
  - `playerId` is cleared on a terminal close and when the target (`url`, `wsPort`, `connectionKey`) changes. It is kept across transient drops.
  - Clock sync takes the offset from the fastest round trip among the last 8 samples, not the latest one, and is seeded from `WELCOME.serverTime` until the first PONG, so `getServerTime()` is roughly right even with `timeSync: false`. `useServerTime` also returns `seedServerTime`.
  - New `reportAssetsLoaded()` from `useGameClient`. It sends `ASSETS_LOADED` once joined and again after every reconnect; the host receives it through the runtime's `onPlayerAssetsLoaded`. `usePreload(assets, client.reportAssetsLoaded)` wires it up. `usePreload`'s second parameter is now called `onLoaded`; existing callers still type-check.

## 0.20.0

### Minor Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - - The relay transport no longer ends the session on every relay `ERROR`. Once a room is joined, errors about a single frame (`MESSAGE_TOO_LARGE`, `MALFORMED`, `NOT_IN_ROOM`, ...) leave the socket open and are reported through the new optional `onRelayError(code, message)` option. Before, one oversized action closed the session with 1008, which the client never retries. `ROOM_NOT_FOUND` and `RATE_LIMITED` still end it, as does any error before `ROOM_JOINED`.
  - `useDebugPanel`'s `enabled` option is now optional and defaults to `true`, so `useDebugPanel(client)` — the documented usage — compiles and captures. The docs now say actions are recorded only through `logAction`.

### Patch Changes

- Updated dependencies [[`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513)]:
  - @couch-kit/core@0.11.1

## 0.19.0

### Minor Changes

- [#231](https://github.com/faluciano/react-native-couch-kit/pull/231) [`495dac0`](https://github.com/faluciano/react-native-couch-kit/commit/495dac0441684212f8caa049de85b7122f5fffd6) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** `createAutoTransport({ relayUrl, roomId?, url?, wsPort? })` in `@couch-kit/client` lets one controller build work both on the TV's local network and through the relay.

  - A room code, given or from `?room=` in the page URL, always selects the relay.
  - A page served over `http:` from a local-network address (the TV host) selects the LAN socket at HTTP port + 2.
  - Otherwise it returns `kind: "none"`, with reason `NEEDS_ROOM_CODE` or `NO_RELAY_URL`.

  The result carries `kind` (to show "Local" vs "Room ABCD"), plus `createTransport` and `connectionKey` to pass to `useGameClient`. The relay URL is supplied by the app, typically from build config, so it never needs to come from the page URL. Also new: `isLocalNetworkHost(hostname)`. `CreateRoomMessage.roomId` is now optional, matching how displays ask the relay to pick a code.

  `GameHostRuntime.stop()` no longer strands players. `GameHostProvider` stops and reuses the runtime on a StrictMode or Fast Refresh remount, and it used to leave every connected player marked `connected: true` forever. Players already waiting for removal were never removed. Now `stop()` marks live players disconnected. When a transport is attached again, those players and any pending removals get a fresh disconnect timeout, and a player who rejoins first is kept. A final `stop()` leaves no timers running. `HostSessionManager.clearRemovalTimers()` now returns the removals it cancelled.

  `RelayDisplayHost` no longer sits at `connecting` forever when the relay refuses to create the room (`ROOM_EXISTS`, `SERVER_BUSY`). It closes the socket, moves to `closed`, and reports the `RelayError`. A room that ends is also no longer reported twice when its socket's close event follows.

## 0.18.0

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

## 0.17.0

### Minor Changes

- [#227](https://github.com/faluciano/react-native-couch-kit/pull/227) [`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** A phone can get out of the dead ends that used to need a page reload.

  - `connectionKey` option. Changing it opens a fresh connection with the retry budget reset. With a relay, pass the room code: a phone that typed a wrong code (`ROOM_NOT_FOUND`, which is final) now connects as soon as the right code is entered. Retry the same code with `reconnect()`.
  - `reconnectOnResume` (default `true`): when the page becomes visible again, is restored from the back/forward cache, or the browser comes back online, the client reconnects at once with a fresh retry budget. A phone that slept through its five retries used to stay disconnected. Final closes and `disconnect()` are not undone.
  - `disconnectReason` now clears when a new connection starts, not when it opens.
  - `sendAction` returns `true` if the action was sent and `false` when there is no open connection. An action that was not sent is no longer applied optimistically.
  - New exported types `ClientStatus` and `UseGameClientResult`, and helpers `isRecoverableClose` and `sessionSecretKey`.

  **Security:** The relay transport keeps a separate session secret per relay and room (`ClientTransport.sessionScope`, also settable as the `sessionScope` option). Anyone can open a relay room and share its link; with one secret per site, that room's display could collect a phone's secret and rejoin the player's real room as them. The LAN default is unchanged, so existing players keep their identity.

### Patch Changes

- Updated dependencies [[`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e)]:
  - @couch-kit/core@0.10.3

## 0.16.1

### Patch Changes

- Updated dependencies [[`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323)]:
  - @couch-kit/core@0.10.2

## 0.16.0

### Minor Changes

- [#210](https://github.com/faluciano/react-native-couch-kit/pull/210) [`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d) Thanks [@faluciano](https://github.com/faluciano)! - Relay protocol support for display resumption. `CreateRoomMessage` gains an optional `resumeToken` and `RoomCreatedMessage` carries one. New in this release:

  - the `ROOM_RESUMED` message type (`RoomResumedMessage`, which lists the phones still in the room)
  - the `RELAY_CLOSE_HOST_REPLACED` (4002) close code
  - `RELAY_HOST_RESUME_GRACE_MS` (30 seconds)

  Phones need no change. They stay connected while a display reconnects.

## 0.15.1

### Patch Changes

- [#208](https://github.com/faluciano/react-native-couch-kit/pull/208) [`f4b57e3`](https://github.com/faluciano/react-native-couch-kit/commit/f4b57e3fba385d18396781d22a413a1d8afcb909) Thanks [@faluciano](https://github.com/faluciano)! - `usePreload` counts an HTTP error response (a 404, say) as a failed asset. Before, any response that arrived counted as loaded, so a missing sound file came back as `loaded: true` with an empty `failedAssets`.
- Updated dependencies [[`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890)]:
  - @couch-kit/core@0.10.1

## 0.15.0

### Minor Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`ddec122`](https://github.com/faluciano/react-native-couch-kit/commit/ddec122d9e415c54f157d6998c2b719ab31586b3) Thanks [@faluciano](https://github.com/faluciano)! - Fix the `useGameClient` connection lifecycle and make optimistic updates self-correcting.

  - Time sync now actually runs. The ping loop only started if the socket was already open when the hook first saw it, which it never was, so no `PING` was ever sent: `rtt` stayed `0` and `getServerTime()` returned the local clock. It now starts when the socket opens. Games that use neither can pass `timeSync: false` to skip the pings (on a relay each one is a billed message).
  - No more duplicate connections. A socket closed by cleanup, `disconnect()` or `reconnect()` still fires its `close` event later; that event used to overwrite the new connection's status and schedule a second, parallel reconnect. This happened on every mount under React `StrictMode` and whenever `url`, `wsPort` or the retry options changed. Events from a replaced transport are now ignored.
  - Optimistic updates no longer get stuck. The host stays silent when an action changes nothing, so an optimistic update it ignored stood forever. The client now falls back to the last host state if no update arrives within `optimisticTimeoutMs` (default 2000, `0` disables), and immediately on a host `ERROR`.
  - New `onError` callback receives host rejections (`RATE_LIMITED`, `NOT_JOINED`, …), which were silently dropped before. `interpretHostMessage` now returns an `error` effect for `ERROR` messages.
  - `disconnectReason` resets to `null` once a connection opens, as documented.
  - A stored session secret the host would reject is replaced instead of reused, so a corrupted `ck_secret` no longer fails every JOIN.
  - The relay transport reports a room whose display disconnected as a terminal `HOST_LEFT` close (new `RelayErrorCodes.HOST_LEFT`, `RELAY_CLOSE_HOST_LEFT`), and `describeRelayError` explains it.

## 0.14.0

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

### Patch Changes

- Updated dependencies [[`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e)]:
  - @couch-kit/core@0.10.0

## 0.13.0

### Minor Changes

- [#158](https://github.com/faluciano/react-native-couch-kit/pull/158) [`509ea7c`](https://github.com/faluciano/react-native-couch-kit/commit/509ea7c02aa6f2e56ebf01e781d6de74f0ded021) Thanks [@faluciano](https://github.com/faluciano)! - Let the relay assign room codes

  `RelayDisplayHost`'s `roomId` is now optional. Omit it and the relay mints an
  unused six-character code, reported through the new `onRoomCode` callback and
  the `roomCode` getter.

  A display could never check its own code for collisions — only the relay knows
  which codes are live — so a self-chosen code could land on a game already in
  progress, and did so only after it was on screen. Minted codes are drawn from
  the CSPRNG over a 32-character alphabet without `O`/`0` or `I`/`1`, giving about
  1.07 billion codes.

  Existing callers that pass `roomId` keep their current behaviour, including
  `ROOM_EXISTS` when the code is taken. New callers should expect the code to
  arrive one round trip after connecting rather than being known up front:

  ```ts
  const [roomCode, setRoomCode] = useState<string | null>(null);
  new RelayDisplayHost({ url, onRoomCode: setRoomCode, reducer, initialState });
  ```

  Relays need a matching update to mint: both bundled implementations
  (`services/relay`, `services/relay-worker`) support it. A display that omits
  `roomId` against an older relay gets `MALFORMED`.

## 0.12.0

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

## 0.11.0

### Minor Changes

- [#147](https://github.com/faluciano/react-native-couch-kit/pull/147) [`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e) Thanks [@faluciano](https://github.com/faluciano)! - Relay clients can now tell players _why_ a join failed, and ask for a room code
  when they don't have one.

  A hosted controller opened without `?room=` has no LAN host to fall back to, so
  it could only sit on "connecting" forever — and a wrong or expired code looked
  exactly the same. Two additions fix that:

  - `useGameClient` returns `disconnectReason`, carrying the relay's error code
    (`ROOM_NOT_FOUND`, `ROOM_FULL`, …) for terminal failures. Previously the
    transport collapsed these to an unexplained close.
  - New `useRelayRoom()` tracks the room from `?room=CODE` and lets the app set one
    (updating the URL so reloads and shared links keep it), plus
    `normalizeRoomCode()` and `describeRelayError()` for the entry UI.

  Games stay in control of rendering; the SDK supplies the state and the wording.

### Patch Changes

- [#147](https://github.com/faluciano/react-native-couch-kit/pull/147) [`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e) Thanks [@faluciano](https://github.com/faluciano)! - Add the `RATE_LIMITED` and `SERVER_BUSY` relay error codes, which the relay has
  sent since abuse limits landed but the client's copy of the protocol never knew
  about — a client could receive a code its own types called impossible.

  A contract test now imports both copies of the wire constants and fails if they
  ever diverge again.

## 0.10.1

### Patch Changes

- [#143](https://github.com/faluciano/react-native-couch-kit/pull/143) [`050239e`](https://github.com/faluciano/react-native-couch-kit/commit/050239e251b32641b0c754016510b70ae713fcaa) Thanks [@faluciano](https://github.com/faluciano)! - Room codes are now case-insensitive end to end.

  A code created as `6DX8` could not be joined as `6dx8`: the Cloudflare relay
  uppercased the code to route the connection to the right Durable Object, but the
  room registry inside still keyed rooms by the raw string from the
  `CREATE_ROOM` / `JOIN_ROOM` message. The join silently missed and the phone sat
  on "connecting" forever.

  Room codes get read off a TV and retyped or re-scanned, so case must not matter.
  They are now canonicalised in one place — the routing core — which fixes both the
  Bun relay and the Worker.

## 0.10.0

### Minor Changes

- [#141](https://github.com/faluciano/react-native-couch-kit/pull/141) [`5142ccd`](https://github.com/faluciano/react-native-couch-kit/commit/5142ccdb2ef37ab85cc57eac1e50f99b567cde70) Thanks [@faluciano](https://github.com/faluciano)! - Relay connections now address the room in the URL: the socket opens against
  `<relayUrl>/r/<roomId>` instead of `<relayUrl>`, and the new `relayRoomUrl()`
  helper builds it.

  The `CREATE_ROOM` / `JOIN_ROOM` handshake is unchanged, so relays that hold
  every room in one process (the Bun reference server in `services/relay`) ignore
  the path and keep working. Putting the room in the URL lets a relay route a
  connection _before_ reading any frames, which is what per-room hosting — such as
  a Cloudflare Durable Object — requires.

  No consumer code changes: both `createRelayTransport` and `RelayDisplayHost`
  already take `roomId`, and build the URL themselves.

## 0.9.0

### Minor Changes

- [#124](https://github.com/faluciano/react-native-couch-kit/pull/124) [`782d495`](https://github.com/faluciano/react-native-couch-kit/commit/782d4956c73918af35bff73410bf5e39d7261e56) Thanks [@faluciano](https://github.com/faluciano)! - **New features**

  Add an injectable client transport so the web controller can connect over
  transports other than the default LAN WebSocket. `useGameClient` now accepts a
  `createTransport` factory, and the package exports a `ClientTransport` interface
  plus `createWebSocketTransport` (the default).

  Ship a cross-network relay transport (`createRelayTransport`) and the shared
  relay wire protocol, enabling a hosted browser display to reach phones across
  networks through a game-agnostic relay server. The default WebSocket behavior is
  unchanged and fully backward compatible.

## 0.8.9

### Patch Changes

- Updated dependencies [[`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d)]:
  - @couch-kit/core@0.9.3

## 0.8.8

### Patch Changes

- Updated dependencies [[`0064a42`](https://github.com/faluciano/react-native-couch-kit/commit/0064a42e0593d2ed2734c27926c5df686dcf3b5f)]:
  - @couch-kit/core@0.9.2

## 0.8.7

### Patch Changes

- [#70](https://github.com/faluciano/react-native-couch-kit/pull/70) [`7897e88`](https://github.com/faluciano/react-native-couch-kit/commit/7897e887967c440b5b973c8dc753bf1fa705b993) Thanks [@faluciano](https://github.com/faluciano)! - Extract the client's connection logic (WebSocket URL resolution, reconnect
  backoff, session-secret recovery, and host-message interpretation) into a
  framework-free `connection` module with full unit test coverage. No behavior
  change; these pure helpers are now exported for reuse and testing.

## 0.8.6

### Patch Changes

- [#62](https://github.com/faluciano/react-native-couch-kit/pull/62) [`bd9cd2d`](https://github.com/faluciano/react-native-couch-kit/commit/bd9cd2d6eebc464e33fd1ecbbb6731783ba3ed0c) Thanks [@faluciano](https://github.com/faluciano)! - Simplify session-secret recovery in the game client to remove a redundant variable initializer. Behavior is unchanged: an existing `ck_secret` is reused, a new one is generated and persisted when absent, and a fresh secret is generated when `localStorage` is unavailable.

## 0.8.5

### Patch Changes

- Updated dependencies [[`6860811`](https://github.com/faluciano/react-native-couch-kit/commit/6860811ec2fc0648fd9fd9d676c1b6ebcb4d14d0)]:
  - @couch-kit/core@0.9.1

## 0.8.4

### Patch Changes

- Updated dependencies [[`a17371d`](https://github.com/faluciano/react-native-couch-kit/commit/a17371d9523e59c1fbffe94248bb2af080de3b51)]:
  - @couch-kit/core@0.9.0

## 0.8.3

### Patch Changes

- Updated dependencies [[`8773b1d`](https://github.com/faluciano/react-native-couch-kit/commit/8773b1d8687247f3f77faf116c041a26c634c8d0)]:
  - @couch-kit/core@0.8.3

## 0.8.2

### Patch Changes

- Updated dependencies [[`e5178dc`](https://github.com/faluciano/react-native-couch-kit/commit/e5178dc666f95c2893e803f1f290abcfd7db6306)]:
  - @couch-kit/core@0.8.2

## 0.8.1

### Patch Changes

- [#27](https://github.com/faluciano/react-native-couch-kit/pull/27) [`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8) Thanks [@faluciano](https://github.com/faluciano)! - Fix WebSocket connection failure caused by path mismatch: the client connected to `ws://host:8082` (root path `/`) while the server only accepted upgrades on `/ws`. Added shared `DEFAULT_WS_PATH` constant to `@couch-kit/core` and use it in both client URL construction and server handler registration.

- Updated dependencies [[`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8)]:
  - @couch-kit/core@0.8.1

## 0.8.0

### Minor Changes

- [#21](https://github.com/faluciano/react-native-couch-kit/pull/21) [`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133) Thanks [@faluciano](https://github.com/faluciano)! - Add `useDebugPanel` hook for capturing debug information (action log, state history, connection status, RTT). Gated behind `debug: true` option.

### Patch Changes

- Updated dependencies [[`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133)]:
  - @couch-kit/core@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies [[`978616b`](https://github.com/faluciano/react-native-couch-kit/commit/978616b767031e02e24fe48de8dbdf37d15be783)]:
  - @couch-kit/core@0.7.0

## 0.7.0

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

### Patch Changes

- Updated dependencies [[`86b5ff3`](https://github.com/faluciano/react-native-couch-kit/commit/86b5ff353ce9baac0c48e6a8315bbb57eb155daf)]:
  - @couch-kit/core@0.6.0

## 0.6.1

### Patch Changes

- [#9](https://github.com/faluciano/react-native-couch-kit/pull/9) [`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1) Thanks [@faluciano](https://github.com/faluciano)! - Add publishConfig with public access and provenance attestation to all packages. Add missing prepublishOnly build script to CLI package.

- Updated dependencies [[`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1)]:
  - @couch-kit/core@0.5.1

## 0.6.0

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

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.5.0

## 0.5.1

### Patch Changes

- Fix duplicate React bundling by marking react and @couch-kit/core as external in build

## 0.5.0

### Minor Changes

- 81a6d8d: Add compiled build output — packages now ship JS bundles in `dist/` and TypeScript declarations in `lib/` instead of raw `.ts` source. This ensures compatibility with bundlers that don't transpile `node_modules`.

### Patch Changes

- Updated dependencies [81a6d8d]
  - @couch-kit/core@0.4.0

## 0.4.4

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

- Updated dependencies
  - @couch-kit/core@0.3.3

## 0.4.3

### Patch Changes

- Comprehensive documentation improvements: fix inaccurate reducer examples, add TSDoc to all public APIs, expand core README with utility/constant docs, fix CLI hardcoded version and scaffold dependency, update host devDependencies.
- Updated dependencies
  - @couch-kit/core@0.3.2

## 0.4.2

### Patch Changes

- 6387c10: fix: simplify reducer config type to accept plain `(state, action) => state`

  Both `ClientConfig.reducer` and `GameHostConfig.reducer` previously required
  `(state: S, action: A | InternalAction<S>) => S`, forcing consumers to handle
  internal actions even though the framework wraps the reducer with
  `createGameReducer` internally. The config types now accept
  `(state: S, action: A) => S`, matching how user reducers are actually written.

  Also wraps the host provider's `useReducer` call with `createGameReducer` (the
  client already did this) so internal actions are handled transparently.

## 0.4.1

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

- Updated dependencies [e763b56]
  - @couch-kit/core@0.3.1

## 0.4.0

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

### Patch Changes

- Updated dependencies [e31e980]
  - @couch-kit/core@0.3.0

## 0.3.0

### Minor Changes

- 95cafe9: Fix critical bugs and improve reliability across all packages.

  **@couch-kit/core**: Make `IGameState.status` a flexible `string` type instead of a restrictive union, allowing games to define custom phases like `"round_end"` or `"game_over"`.

  **@couch-kit/client**: Fix WELCOME message handler to hydrate state immediately on connect instead of waiting for the next STATE_UPDATE broadcast. Add `name` and `avatar` config options to `useGameClient` so games can customize player identity. Wrap `localStorage` access in try/catch for Safari private browsing and restrictive WebView compatibility.

  **@couch-kit/host**: Rewrite WebSocket frame processing with proper buffer management — process all complete frames per TCP packet instead of only the first (fixes silent data loss). Add RFC 6455 opcode handling for close frames (send close response), ping frames (respond with pong), and graceful handling of binary/unknown frames. Fix corrupt JSON no longer permanently blocking a connection. Retain post-handshake data that arrives in the same TCP packet. Improve socket ID generation from ~5-6 chars to 21 chars to eliminate collision risk. Update stale `declarations.d.ts` to match actual `react-native-nitro-http-server` import.

  **@couch-kit/cli**: Fix `simulate` command default WebSocket URL from port 8081 to 8082 to match actual server port.

### Patch Changes

- Updated dependencies [95cafe9]
  - @couch-kit/core@0.2.0

## 0.2.0

### Minor Changes

- 38bc20e: Change default WebSocket port convention from HTTP+1 to HTTP+2 to avoid conflicts with Metro bundler (which uses port 8081). Add configurable `wsPort` option to client config. Both host and client now derive WS port as `httpPort + 2` by default (e.g., HTTP 8080 -> WS 8082).

## 0.1.0

### Minor Changes

- - **Session Recovery:** Added support for session recovery. The client now stores a secret and sends it on join. The host tracks these secrets and restores the session (mapping the new socket to the old session).
  - **Automatic Hydration:** The client now automatically handles the `HYDRATE` action. Users no longer need to implement this in their reducer.
  - **Large Message Support:** The Host WebSocket implementation now supports messages larger than 64KB (64-bit frame lengths).

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.1.0

## 0.0.4

### Patch Changes

- Fix dependency resolution for @couch-kit/core

## 0.0.3

### Patch Changes

- Fix dependency mismatch: update dependencies to point to published @couch-kit/core@0.0.2

## 0.0.2

### Patch Changes

- Initial public release. Removed example apps, refactored logging, and prepared strictly typed packages for usage.
- Updated dependencies
  - @couch-kit/core@0.0.2
