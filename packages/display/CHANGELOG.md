# @couch-kit/display

## [0.10.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/display@0.9.0...@couch-kit/display@0.10.0) (2026-12-12)


### Features

* **client,display:** finalize JOIN_REJECTED/KICKED in GameClient and expose display kickPlayer ([#275](https://github.com/faluciano/react-native-couch-kit/issues/275)) ([9cbb5c0](https://github.com/faluciano/react-native-couch-kit/commit/9cbb5c040bca4e1d129f8613f0fd636ad772ff18))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/client bumped to 0.25.0

## [0.9.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/display@0.8.0...@couch-kit/display@0.9.0) (2026-12-12)


### Features

* **display:** add React hook and provider at @couch-kit/display/react ([#269](https://github.com/faluciano/react-native-couch-kit/issues/269)) ([b187724](https://github.com/faluciano/react-native-couch-kit/commit/b1877242272c7e2ba8bcfac7ac16b2b4c7a59063))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/client bumped to 0.24.0
    * @couch-kit/core bumped to 0.13.0
    * @couch-kit/runtime bumped to 0.14.0

## 0.8.0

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

- Updated dependencies [[`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c)]:
  - @couch-kit/runtime@0.13.0
  - @couch-kit/core@0.12.0
  - @couch-kit/client@0.23.0

## 0.7.8

### Patch Changes

- [#258](https://github.com/faluciano/react-native-couch-kit/pull/258) [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** oversized broadcasts and full games are handled instead of failing silently.

  - `@couch-kit/display`: a broadcast larger than the relay's 256 KiB frame limit is no longer sent only to be dropped. The display first retries without the echoed player actions; if the state itself is too large, it reports one `RelayError` (`MESSAGE_TOO_LARGE`) through `onError` and says what to do about it.
  - `@couch-kit/client`: a `ROOM_FULL` error from the host is final. The client closes instead of retrying, and `disconnectReason` is `"ROOM_FULL"`.

- Updated dependencies [[`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4), [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4)]:
  - @couch-kit/client@0.22.1
  - @couch-kit/runtime@0.12.0
  - @couch-kit/core@0.11.3

## 0.7.7

### Patch Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - - New `ConnectableAutoTransport` type: a `createAutoTransport()` result once `kind: "none"` is ruled out, for a prop that receives the transport.
  - `createAutoTransport` options and `useGameClient`'s `createTransport` accept `undefined` under `exactOptionalPropertyTypes`, so `relayUrl: import.meta.env.VITE_RELAY_URL` and `createTransport: transport.createTransport` typecheck in a strict project (such as the one `couch-kit init` scaffolds).
  - A missing or empty relay `url` now throws `relay url is required (is VITE_RELAY_URL … set at build time?)` from `createRelayTransport`, `relayRoomUrl` and `new RelayDisplayHost`, instead of `undefined is not an object (evaluating 'url.replace')`.
  - The READMEs now lead with `createAutoTransport` and warn that a relay-only controller bundled into the TV app cannot join the TV.
- Updated dependencies [[`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd), [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd)]:
  - @couch-kit/client@0.22.0
  - @couch-kit/core@0.11.2
  - @couch-kit/runtime@0.11.1

## 0.7.6

### Patch Changes

- Updated dependencies [[`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2), [`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2)]:
  - @couch-kit/client@0.21.0
  - @couch-kit/runtime@0.11.0

## 0.7.5

### Patch Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - While a reconnected display is taking its room back, it no longer sends game frames before the relay confirms with `ROOM_RESUMED`. Those frames were refused with `NOT_IN_ROOM`, surfaced as spurious `onError` reports on every network blip, and counted against the display's rate limit; the state is re-sent once the room is back, as before. Socket `error` events are no longer reported separately either: the close that always follows reports the end of a room once.
- Updated dependencies [[`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513), [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513), [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513)]:
  - @couch-kit/client@0.20.0
  - @couch-kit/core@0.11.1
  - @couch-kit/runtime@0.10.0

## 0.7.4

### Patch Changes

- [#231](https://github.com/faluciano/react-native-couch-kit/pull/231) [`495dac0`](https://github.com/faluciano/react-native-couch-kit/commit/495dac0441684212f8caa049de85b7122f5fffd6) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** `createAutoTransport({ relayUrl, roomId?, url?, wsPort? })` in `@couch-kit/client` lets one controller build work both on the TV's local network and through the relay.

  - A room code, given or from `?room=` in the page URL, always selects the relay.
  - A page served over `http:` from a local-network address (the TV host) selects the LAN socket at HTTP port + 2.
  - Otherwise it returns `kind: "none"`, with reason `NEEDS_ROOM_CODE` or `NO_RELAY_URL`.

  The result carries `kind` (to show "Local" vs "Room ABCD"), plus `createTransport` and `connectionKey` to pass to `useGameClient`. The relay URL is supplied by the app, typically from build config, so it never needs to come from the page URL. Also new: `isLocalNetworkHost(hostname)`. `CreateRoomMessage.roomId` is now optional, matching how displays ask the relay to pick a code.

  `GameHostRuntime.stop()` no longer strands players. `GameHostProvider` stops and reuses the runtime on a StrictMode or Fast Refresh remount, and it used to leave every connected player marked `connected: true` forever. Players already waiting for removal were never removed. Now `stop()` marks live players disconnected. When a transport is attached again, those players and any pending removals get a fresh disconnect timeout, and a player who rejoins first is kept. A final `stop()` leaves no timers running. `HostSessionManager.clearRemovalTimers()` now returns the removals it cancelled.

  `RelayDisplayHost` no longer sits at `connecting` forever when the relay refuses to create the room (`ROOM_EXISTS`, `SERVER_BUSY`). It closes the socket, moves to `closed`, and reports the `RelayError`. A room that ends is also no longer reported twice when its socket's close event follows.

- Updated dependencies [[`495dac0`](https://github.com/faluciano/react-native-couch-kit/commit/495dac0441684212f8caa049de85b7122f5fffd6)]:
  - @couch-kit/client@0.19.0
  - @couch-kit/runtime@0.9.0

## 0.7.3

### Patch Changes

- Updated dependencies [[`a899a61`](https://github.com/faluciano/react-native-couch-kit/commit/a899a6146a1de19d6c81807e622a1719046fc8ea)]:
  - @couch-kit/core@0.11.0
  - @couch-kit/runtime@0.8.0
  - @couch-kit/client@0.18.0

## 0.7.2

### Patch Changes

- Updated dependencies [[`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e), [`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e)]:
  - @couch-kit/client@0.17.0
  - @couch-kit/core@0.10.3
  - @couch-kit/runtime@0.7.1

## 0.7.1

### Patch Changes

- Updated dependencies [[`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323), [`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323)]:
  - @couch-kit/core@0.10.2
  - @couch-kit/runtime@0.7.0
  - @couch-kit/client@0.16.1

## 0.7.0

### Minor Changes

- [#210](https://github.com/faluciano/react-native-couch-kit/pull/210) [`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d) Thanks [@faluciano](https://github.com/faluciano)! - **New features:** `RelayDisplayHost` takes its room back after a dropped relay connection. It used to lose the room on any drop.

  When the display's network blinks, it moves to the new `reconnecting` status. It reconnects with backoff and claims the room with the resume token the relay issued at creation. Phones stay connected throughout and the room code does not change. On success it:

  - disconnects phones that left while it was away
  - connects phones that arrived, whose held JOINs follow
  - re-sends the current state to everyone

  The room ends, as before, if:

  - the relay's 30-second grace period runs out
  - the relay no longer has the room
  - the relay closed the display on purpose
  - the relay predates resumption

  Set `resume: false` to end the room on any drop. `stop()` now closes with code 1000, so the relay ends the room at once rather than holding it.

  **Migration:** `RelayDisplayStatus` gains `"reconnecting"`. An exhaustive `switch` over it needs a new case.

### Patch Changes

- Updated dependencies [[`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d), [`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d)]:
  - @couch-kit/client@0.16.0
  - @couch-kit/runtime@0.6.0

## 0.6.0

### Minor Changes

- [#208](https://github.com/faluciano/react-native-couch-kit/pull/208) [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890) Thanks [@faluciano](https://github.com/faluciano)! - `RelayDisplayHost` gains `subscribeActions(listener)`, the runtime's complete action stream: the display's own dispatches, players' actions, and join/leave lifecycle actions. State updates are no longer sent through the relay while no phone has joined the game.

### Patch Changes

- Updated dependencies [[`f4b57e3`](https://github.com/faluciano/react-native-couch-kit/commit/f4b57e3fba385d18396781d22a413a1d8afcb909), [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890), [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890)]:
  - @couch-kit/client@0.15.1
  - @couch-kit/core@0.10.1
  - @couch-kit/runtime@0.5.0

## 0.5.0

### Minor Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`a438965`](https://github.com/faluciano/react-native-couch-kit/commit/a43896586f43a2f7e4811fb9c4394a25b1018d69) Thanks [@faluciano](https://github.com/faluciano)! - Make `RelayDisplayHost` aware of its relay connection.

  - New `status` (`connecting` → `open` → `closed`) and `onStatusChange` option. When the relay connection drops, every player is marked disconnected, the status becomes `closed`, and the loss is reported through `onError` — previously the display kept running with no sign that the room was gone.
  - Nothing is written to a socket that is not open. A display that dispatched before the socket opened threw from the broadcast timer.
  - Room broadcasts are skipped while no phone is in the room, saving a billed relay message per state change in an empty lobby.
  - `stateThrottleMs` defaults to 50ms here (`DEFAULT_RELAY_STATE_THROTTLE_MS`) so a continuously updating game stays inside the relay's 30 messages/second limit, which closes the display's socket when exceeded.
  - Relay errors reach `onError` as `RelayError` with the relay's `code`.

### Patch Changes

- Updated dependencies [[`ddec122`](https://github.com/faluciano/react-native-couch-kit/commit/ddec122d9e415c54f157d6998c2b719ab31586b3), [`9465677`](https://github.com/faluciano/react-native-couch-kit/commit/9465677b63ad58273b8c0dee98ebece5d477a074)]:
  - @couch-kit/client@0.15.0
  - @couch-kit/runtime@0.4.0

## 0.4.0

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

- Updated dependencies [[`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e), [`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e)]:
  - @couch-kit/runtime@0.3.0
  - @couch-kit/client@0.14.0
  - @couch-kit/core@0.10.0

## 0.3.0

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

### Patch Changes

- Updated dependencies [[`509ea7c`](https://github.com/faluciano/react-native-couch-kit/commit/509ea7c02aa6f2e56ebf01e781d6de74f0ded021)]:
  - @couch-kit/client@0.13.0

## 0.2.3

### Patch Changes

- Updated dependencies [[`4f297a1`](https://github.com/faluciano/react-native-couch-kit/commit/4f297a19c442541703c3bee7bee26354ae3476a4)]:
  - @couch-kit/runtime@0.2.0
  - @couch-kit/client@0.12.0

## 0.2.2

### Patch Changes

- Updated dependencies [[`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e), [`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e)]:
  - @couch-kit/client@0.11.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`050239e`](https://github.com/faluciano/react-native-couch-kit/commit/050239e251b32641b0c754016510b70ae713fcaa)]:
  - @couch-kit/client@0.10.1

## 0.2.0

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

### Patch Changes

- Updated dependencies [[`5142ccd`](https://github.com/faluciano/react-native-couch-kit/commit/5142ccdb2ef37ab85cc57eac1e50f99b567cde70)]:
  - @couch-kit/client@0.10.0

## 0.1.2

### Patch Changes

- [#136](https://github.com/faluciano/react-native-couch-kit/pull/136) [`973805a`](https://github.com/faluciano/react-native-couch-kit/commit/973805af754a8e22c1c6c81de4c858ffa353556c) Thanks [@faluciano](https://github.com/faluciano)! - **Bundle & tree-shaking**

  - Fix `RelayDisplayHost` resolving as "not exported" for consumers on
    `moduleResolution: NodeNext`/`Node16`. The package is `type: module`, so the
    emitted `.d.ts` is read in strict-ESM mode where an extensionless relative
    re-export (`export * from "./relay-display-host"`) is not resolved. Add the
    `.js` extension to the barrel specifier, matching the other ESM packages.

## 0.1.1

### Patch Changes

- [#134](https://github.com/faluciano/react-native-couch-kit/pull/134) [`2b29581`](https://github.com/faluciano/react-native-couch-kit/commit/2b29581a8c4eddee4d4131030c375fcf1f0f4f98) Thanks [@faluciano](https://github.com/faluciano)! - **Bundle & tree-shaking**

  - Fix an empty published `dist/index.js`. With `sideEffects: false`, a named
    re-export barrel (`export { RelayDisplayHost } from …`) let bun's bundler
    tree-shake the sole class out of the built entry, so `0.1.0` shipped a bundle
    with no implementation. Use an `export *` barrel and add a post-build guard
    that fails if `RelayDisplayHost` is missing from the output.

## 0.1.0

### Minor Changes

- [#132](https://github.com/faluciano/react-native-couch-kit/pull/132) [`514d108`](https://github.com/faluciano/react-native-couch-kit/commit/514d108a57717b1bbd12d96e27c2c8f8bbb49470) Thanks [@faluciano](https://github.com/faluciano)! - **New features**

  - New `@couch-kit/display` package. `RelayDisplayHost` owns the authoritative
    `GameHostRuntime` in a browser tab and bridges it to a game-agnostic relay,
    enabling cross-network play where phones on different networks join by room
    code. Framework-agnostic (`subscribe` / `getState` / `dispatch` / `stop`);
    promoted from the in-repo reference example so games no longer vendor it.
