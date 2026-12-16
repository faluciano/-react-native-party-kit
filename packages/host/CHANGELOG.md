# @couch-kit/host

## [3.0.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/host@2.5.1...@couch-kit/host@3.0.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* **host:** react-native-nitro-modules is no longer a peer dependency, expo >= 55 is required, the app must be rebuilt, and hosting is Android only.

### Features

* **host:** serve the LAN from an Android Expo module instead of nitro-http-server ([#283](https://github.com/faluciano/react-native-couch-kit/issues/283)) ([0c9abd0](https://github.com/faluciano/react-native-couch-kit/commit/0c9abd021bb97e229e754c516b4b4efe894b1325))

## [2.5.1](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/host@2.5.0...@couch-kit/host@2.5.1) (2026-12-16)


### Bug Fixes

* **host:** advertise the LAN address when the TV runs a VPN ([#285](https://github.com/faluciano/react-native-couch-kit/issues/285)) ([d6b4262](https://github.com/faluciano/react-native-couch-kit/commit/d6b42627a2fba29b1e247fb271b6a2d6a9922443))

## [2.5.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/host@2.4.0...@couch-kit/host@2.5.0) (2026-12-12)


### Features

* **runtime,host:** add canJoin room admission, kickPlayer, and typed project views ([#268](https://github.com/faluciano/react-native-couch-kit/issues/268)) ([5bac84c](https://github.com/faluciano/react-native-couch-kit/commit/5bac84c590679c300aed86e64ff1387aa6ad1788))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/core bumped to 0.13.0
    * @couch-kit/runtime bumped to 0.14.0

## 2.4.0

### Minor Changes

- [#260](https://github.com/faluciano/react-native-couch-kit/pull/260) [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** the TV's game socket now checks who is connecting.

  - A WebSocket upgrade whose `Origin` is a public website (or the opaque `null` origin) is closed with 1008. Browsers let any page open a socket to any address, so a website a guest had open could join the game on the TV and read its state. Still allowed: clients that send no `Origin` (apps, bots, `couch-kit simulate`), and pages served from the local network — the TV's own controller, or a dev server on a laptop. List anything else in the new `allowedOrigins` config. `isAllowedOrigin` is exported.
  - At most `maxConnections` sockets are held at once (new config, default 64); one more is closed with 1013.

### Patch Changes

- Updated dependencies [[`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c)]:
  - @couch-kit/runtime@0.13.0
  - @couch-kit/core@0.12.0

## 2.3.0

### Minor Changes

- [#258](https://github.com/faluciano/react-native-couch-kit/pull/258) [`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** the TV's game socket now checks who is connecting.

  - A WebSocket upgrade whose `Origin` is a public website (or the opaque `null` origin) is closed with 1008. Browsers let any page open a socket to any address, so a website a guest had open could join the game on the TV and read its state. Still allowed: clients that send no `Origin` (apps, bots, `couch-kit simulate`), and pages served from the local network — the TV's own controller, or a dev server on a laptop. List anything else in the new `allowedOrigins` config. `isAllowedOrigin` is exported.
  - At most `maxConnections` sockets are held at once (new config, default 64); one more is closed with 1013.

### Patch Changes

- Updated dependencies [[`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4)]:
  - @couch-kit/runtime@0.12.0
  - @couch-kit/core@0.11.3

## 2.2.1

### Patch Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - `createGameReducer` throws `Reducer returned undefined for action "X"` when the game's reducer returns `undefined`, which is what a `switch` with no `default: return state` does. The host keeps the previous state and reports the error through `onError`. Before, the state silently became `undefined` and the first symptom was a crash on `state.players` somewhere else.

  Docs: the host README documents `project`, `authorizeAction`, `maxMessageBytes`, `getState`, `subscribeActions` and recording with `useActionRecorder({ source })`, shows `useGameHost<GameState, GameAction>()` (the untyped form did not compile), and gives the dev WebSocket URL with its `/ws` path. The runtime README lists the package's exports.

- Updated dependencies [[`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd)]:
  - @couch-kit/core@0.11.2
  - @couch-kit/runtime@0.11.1

## 2.2.0

### Minor Changes

- [#254](https://github.com/faluciano/react-native-couch-kit/pull/254) [`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2) Thanks [@faluciano](https://github.com/faluciano)! - `useGameHost()` now exposes `wsError`: the error that stopped the game (WebSocket) server from starting, such as its port being taken, or `null` once it is listening. Before, only the controller's static server had a status (`serverError`), so a TV could show a working join QR code while every phone failed to connect. `GameWebSocketServer.start()` resolves to that error (or `null`) instead of `void`. `onPlayerAssetsLoaded` from `@couch-kit/runtime` is accepted in the host config.

### Patch Changes

- Updated dependencies [[`f85e865`](https://github.com/faluciano/react-native-couch-kit/commit/f85e8656f920bdc4b9af8667bd7b2c08d90146f2)]:
  - @couch-kit/runtime@0.11.0

## 2.1.8

### Patch Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - Housekeeping: the host README imports the bundle manifest by its real name (`www-manifest.json`), says `wsPort` defaults to the HTTP port + 2, and drops a stale claim about frame lengths. Removed an unused internal module from the host and an unused tap counter (with its timer) from `DebugOverlay`.
- Updated dependencies [[`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513), [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513)]:
  - @couch-kit/core@0.11.1
  - @couch-kit/runtime@0.10.0

## 2.1.7

### Patch Changes

- [#234](https://github.com/faluciano/react-native-couch-kit/pull/234) [`c021c8b`](https://github.com/faluciano/react-native-couch-kit/commit/c021c8b61b227dc913a4ede4a3745cd198365ac7) Thanks [@faluciano](https://github.com/faluciano)! - The `react-native-nitro-modules` peer range is now `~0.35.0` instead of `>=0.35.0`. `react-native-nitro-http-server` is generated against Nitro 0.35, and Nitro minor versions change the generated C++ ABI, so 0.36 satisfied the old range but would break the native server. The README's install command and version table now say 0.35.x as well (the table said `>= 0.33.0`).

## 2.1.6

### Patch Changes

- [#233](https://github.com/faluciano/react-native-couch-kit/pull/233) [`e9adcef`](https://github.com/faluciano/react-native-couch-kit/commit/e9adcefc608f60bad04af3c06f1b4728f6fdb3d7) Thanks [@faluciano](https://github.com/faluciano)! - The TV host no longer trusts the native server more than it should.

  - **A port that is already in use is reported as an error.** The native server signals a failed bind by returning port 0 rather than throwing. Before, the WebSocket server still emitted `listening`, and the static server published a URL (and QR code) with nothing behind it. Both now surface the failure through `onError` and `useStaticServer`'s `error`.
  - **`maxMessageBytes` now also caps the native WebSocket transport.** Before, the native layer buffered messages up to its 64 MB default before the 256 KiB check in JS ran, so any device on the network could push large frames into a TV's memory.
  - **Static-server starts and stops run one at a time.** The native static server is a single process-wide instance. A restart while a start was still in flight (StrictMode's double mount, a port or directory change) could stop the replacement, or make it fail to bind, leaving a URL on screen with no server behind it.
  - **The WebSocket server restarts when `port`, `wsPort` or `maxMessageBytes` change.** It used to keep its first port, which broke the WS = HTTP + 2 convention after an HTTP port change.
  - **Asset extraction creates nested directories.** A path like `images/cards/ace.png`, with no file directly in `images/`, used to fail. Extraction also yields between files, so a large bundle no longer freezes the TV's UI and an unmount stops it part way.

## 2.1.5

### Patch Changes

- Updated dependencies [[`495dac0`](https://github.com/faluciano/react-native-couch-kit/commit/495dac0441684212f8caa049de85b7122f5fffd6)]:
  - @couch-kit/runtime@0.9.0

## 2.1.4

### Patch Changes

- Updated dependencies [[`a899a61`](https://github.com/faluciano/react-native-couch-kit/commit/a899a6146a1de19d6c81807e622a1719046fc8ea)]:
  - @couch-kit/core@0.11.0
  - @couch-kit/runtime@0.8.0

## 2.1.3

### Patch Changes

- Updated dependencies [[`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e)]:
  - @couch-kit/core@0.10.3
  - @couch-kit/runtime@0.7.1

## 2.1.2

### Patch Changes

- Updated dependencies [[`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323), [`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323)]:
  - @couch-kit/core@0.10.2
  - @couch-kit/runtime@0.7.0

## 2.1.1

### Patch Changes

- Updated dependencies [[`0810bd2`](https://github.com/faluciano/react-native-couch-kit/commit/0810bd28a55fca11eb780c9ba19e3c8e17d4086d)]:
  - @couch-kit/runtime@0.6.0

## 2.1.0

### Minor Changes

- [#208](https://github.com/faluciano/react-native-couch-kit/pull/208) [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890) Thanks [@faluciano](https://github.com/faluciano)! - State updates reach only players who have joined, and `useActionRecorder` can record whole sessions.

  - State updates go only to sockets that have completed a JOIN. A socket that connects to the LAN server and never identifies itself no longer receives game state. New `GameWebSocketServer.multicast(socketIds, data)` sends one serialization to a set of sockets.
  - `useActionRecorder` accepts `{ source }`. Pass `useGameHost()` and it records every action the host reduces, including players' actions and join/leave lifecycle actions. Before, it only saw what was passed to `recordAction`, which on a host meant only the host's own dispatches, so a recording of a real game could not be replayed. `startRecording()` may then be called without a state. A stopped recording no longer accepts actions passed to `recordAction`.
  - `useGameHost()` also returns `getState` and `subscribeActions`.

### Patch Changes

- Updated dependencies [[`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890), [`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890)]:
  - @couch-kit/core@0.10.1
  - @couch-kit/runtime@0.5.0

## 2.0.1

### Patch Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`4619047`](https://github.com/faluciano/react-native-couch-kit/commit/46190475e22cc74c72f570e6048abd8d6983e715) Thanks [@faluciano](https://github.com/faluciano)! - `useStaticServer` no longer publishes results from, or leaks, a server whose effect was torn down while it was still starting (a config change, a `StrictMode` double mount, an unmount). A stale error is also cleared when the server restarts.
- Updated dependencies [[`9465677`](https://github.com/faluciano/react-native-couch-kit/commit/9465677b63ad58273b8c0dee98ebece5d477a074)]:
  - @couch-kit/runtime@0.4.0

## 2.0.0

### Major Changes

- [#194](https://github.com/faluciano/react-native-couch-kit/pull/194) [`87c4c61`](https://github.com/faluciano/react-native-couch-kit/commit/87c4c61b524763f2a779a4ef558ed494bf01be46) Thanks [@faluciano](https://github.com/faluciano)! - Move to `react-native-nitro-http-server` 1.9 and require `react-native-nitro-modules` >= 0.35

  **Breaking changes:** the `react-native-nitro-modules` peer range moves from
  `>= 0.33.0` to `>= 0.35.0`, and `react-native-nitro-http-server` is now
  `^1.9.2` (was held on `~1.6.1`). http-server 1.7+ regenerates its Nitrogen
  C++ against nitro-modules 0.35, so the two packages are ABI-coupled: a host
  built against nitro 0.33 fails its Android native build with
  `no member named 'CxxPart' in JHybridObject`. The peer range now tells the
  package manager the truth instead of relying on a pinned patch series.
  The JavaScript surface `@couch-kit/host` uses (`ConfigServer`, `StaticServer`,
  the WebSocket mount) is unchanged; 1.9 additionally returns the bound port
  from `start()` and adds an opt-in `autoRestart` option, neither of which
  affects host behaviour.

  **Migration:** bump `react-native-nitro-modules` in your app to the latest
  0.35.x (`react-native-nitro-http-server` 1.9 declares `^0.35.0`, so 0.36+ is
  not yet supported), drop any direct `react-native-nitro-http-server` pin you
  added to work around the 1.6.x hold, then rebuild native code with
  `npx expo prebuild --clean` (or a fresh `gradlew clean` / `pod install`) so the
  regenerated Nitrogen bindings are picked up.

## 1.7.17

### Patch Changes

- [#188](https://github.com/faluciano/react-native-couch-kit/pull/188) [`cbbd1b0`](https://github.com/faluciano/react-native-couch-kit/commit/cbbd1b0bf450ce6fd6f46491866b38fa10f3d01e) Thanks [@faluciano](https://github.com/faluciano)! - Keep `react-native-nitro-http-server` on 1.6.x and drop two unused dependencies

  **Dependency cleanup:** `react-native-nitro-http-server` was declared as
  `^1.6.1`, but 1.7 and later regenerate their Nitrogen C++ against
  `react-native-nitro-modules` 0.35, while this package only asks consumers for
  `>= 0.33`. A fresh install resolved 1.9.2 next to nitro 0.33 and the Android
  native build failed with `no member named 'CxxPart' in JHybridObject`. The
  range is now `~1.6.1`, the last series that builds against the peer range this
  package actually declares. Consumers who pinned 1.6.1 by hand can drop the pin.

  `buffer` and `js-sha1` are removed: nothing in `@couch-kit/host` (or in `core`
  and `runtime`, which ship their own pure-JS SHA-256) imports either.

## 1.7.16

### Patch Changes

- Updated dependencies [[`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e), [`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e)]:
  - @couch-kit/runtime@0.3.0
  - @couch-kit/core@0.10.0

## 1.7.15

### Patch Changes

- Updated dependencies [[`4f297a1`](https://github.com/faluciano/react-native-couch-kit/commit/4f297a19c442541703c3bee7bee26354ae3476a4)]:
  - @couch-kit/runtime@0.2.0

## 1.7.14

### Patch Changes

- [#122](https://github.com/faluciano/react-native-couch-kit/pull/122) [`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d) Thanks [@faluciano](https://github.com/faluciano)! - Extract the authoritative game state, sessions, authorization, rate limiting,
  and broadcast scheduling into a transport-neutral runtime package. The React
  Native host now adapts its existing HTTP and WebSocket servers to that runtime
  without changing the public `GameHostProvider` API.

  The core ESM package metadata and declaration imports are also made compatible
  with Node's ESM and `NodeNext` resolution so the runtime can be consumed from
  supported Node versions.

- Updated dependencies [[`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d)]:
  - @couch-kit/runtime@0.1.0
  - @couch-kit/core@0.9.3

## 1.7.13

### Patch Changes

- [#89](https://github.com/faluciano/react-native-couch-kit/pull/89) [`bffc377`](https://github.com/faluciano/react-native-couch-kit/commit/bffc377952edaf9ca72f189eb936373e7ec7d4af) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** Cap the size of inbound client WebSocket messages.

  The host now discards any inbound frame larger than a configurable limit
  (default 256 KiB, via `maxMessageBytes`) before `JSON.parse`, bounding the
  memory a single malicious LAN client can force the host to allocate. The
  previous `maxFrameSize` option remains a documented no-op; this is a distinct
  application-level guard with a real default.

## 1.7.12

### Patch Changes

- [#87](https://github.com/faluciano/react-native-couch-kit/pull/87) [`ccc11d1`](https://github.com/faluciano/react-native-couch-kit/commit/ccc11d11c5861535cf3d5caa5f74a13051a8f770) Thanks [@faluciano](https://github.com/faluciano)! - **Security:** Reject client ACTIONs from sockets that have not completed a JOIN.

  Previously an ACTION from a socket with no resolved player ID was dispatched with
  `playerId: undefined`, letting an un-joined client mutate game state. The host now
  rejects such actions with an `ERROR { code: "NOT_JOINED" }`.

  The internal-action injection guard and this new un-joined guard are extracted
  into a pure, unit-tested `authorizeClientAction` helper.

## 1.7.11

### Patch Changes

- Updated dependencies [[`0064a42`](https://github.com/faluciano/react-native-couch-kit/commit/0064a42e0593d2ed2734c27926c5df686dcf3b5f)]:
  - @couch-kit/core@0.9.2

## 1.7.10

### Patch Changes

- [#72](https://github.com/faluciano/react-native-couch-kit/pull/72) [`a50e851`](https://github.com/faluciano/react-native-couch-kit/commit/a50e8516b7f8030679f24e4b8d566483ba2ce71d) Thanks [@faluciano](https://github.com/faluciano)! - Extract rate limiting, session management, message validation, and broadcast scheduling out of the host provider into dedicated, unit-tested modules. No behavior change for consumers — the protocol flow, deterministic player IDs, rate limits, disconnect timeout, and broadcast throttling are preserved.

## 1.7.9

### Patch Changes

- [#64](https://github.com/faluciano/react-native-couch-kit/pull/64) [`e0d8641`](https://github.com/faluciano/react-native-couch-kit/commit/e0d864179049d0d1dbf9d4473e413771fb356a41) Thanks [@faluciano](https://github.com/faluciano)! - Mark the unused `WebSocketConfig` options (`maxFrameSize`, `keepaliveInterval`, `keepaliveTimeout`) as `@deprecated`. These have no effect — the nitro-http WebSocket transport does not expose these knobs, and the server only honors `port` and `debug`. The deprecated fields are retained for backward compatibility and will be removed in a future major release. Application-level heartbeats continue to be handled by the host PING/PONG protocol.

## 1.7.8

### Patch Changes

- Updated dependencies [[`6860811`](https://github.com/faluciano/react-native-couch-kit/commit/6860811ec2fc0648fd9fd9d676c1b6ebcb4d14d0)]:
  - @couch-kit/core@0.9.1

## 1.7.7

### Patch Changes

- [#42](https://github.com/faluciano/react-native-couch-kit/pull/42) [`8a5be21`](https://github.com/faluciano/react-native-couch-kit/commit/8a5be21a2cbf7f49aa06f1274418cb54432f9dc4) Thanks [@faluciano](https://github.com/faluciano)! - Fix: move WELCOME useEffect debug log after early-return guard to prevent console spam on every state change

## 1.7.6

### Patch Changes

- [#36](https://github.com/faluciano/react-native-couch-kit/pull/36) [`a17371d`](https://github.com/faluciano/react-native-couch-kit/commit/a17371d9523e59c1fbffe94248bb2af080de3b51) Thanks [@faluciano](https://github.com/faluciano)! - Add CJS export for core package and fix host main field
  - Added `require` export condition and CJS build step to `@couch-kit/core` for CommonJS consumers
  - Fixed `@couch-kit/host` main field from `lib/index.d.ts` to `./src/index.tsx`
  - Removed `typescript` from core `peerDependencies`
  - Added `engines` field (`node >=18`) to all packages

- Updated dependencies [[`a17371d`](https://github.com/faluciano/react-native-couch-kit/commit/a17371d9523e59c1fbffe94248bb2af080de3b51)]:
  - @couch-kit/core@0.9.0

## 1.7.5

### Patch Changes

- [`dc840d2`](https://github.com/faluciano/react-native-couch-kit/commit/dc840d2a33c345f6a8716819a525329cf90e8723) Thanks [@faluciano](https://github.com/faluciano)! - Upgrade react-native-nitro-http-server from ^1.5.4 to ^1.6.1

## 1.7.4

### Patch Changes

- Updated dependencies [[`8773b1d`](https://github.com/faluciano/react-native-couch-kit/commit/8773b1d8687247f3f77faf116c041a26c634c8d0)]:
  - @couch-kit/core@0.8.3

## 1.7.3

### Patch Changes

- Updated dependencies [[`e5178dc`](https://github.com/faluciano/react-native-couch-kit/commit/e5178dc666f95c2893e803f1f290abcfd7db6306)]:
  - @couch-kit/core@0.8.2

## 1.7.2

### Patch Changes

- [#29](https://github.com/faluciano/react-native-couch-kit/pull/29) [`b9e1058`](https://github.com/faluciano/react-native-couch-kit/commit/b9e1058cf0ec686a1ba65aae985202e569d5bea3) Thanks [@faluciano](https://github.com/faluciano)! - Append `/index.html` to the static server URL so QR codes point directly to the client entry point. Also add error handling for the `derivePlayerId` promise in the JOIN handler to prevent silent failures that leave clients stuck on "Connected" without receiving a WELCOME message.

## 1.7.1

### Patch Changes

- [#27](https://github.com/faluciano/react-native-couch-kit/pull/27) [`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8) Thanks [@faluciano](https://github.com/faluciano)! - Fix WebSocket connection failure caused by path mismatch: the client connected to `ws://host:8082` (root path `/`) while the server only accepted upgrades on `/ws`. Added shared `DEFAULT_WS_PATH` constant to `@couch-kit/core` and use it in both client URL construction and server handler registration.

- Updated dependencies [[`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8)]:
  - @couch-kit/core@0.8.1

## 1.7.0

### Minor Changes

- [#24](https://github.com/faluciano/react-native-couch-kit/pull/24) [`8bfe970`](https://github.com/faluciano/react-native-couch-kit/commit/8bfe970bc87aef8fc55dd4bf3d5cac67b33ba651) Thanks [@faluciano](https://github.com/faluciano)! - Replace legacy `copyAsync` with expo-file-system v19 `File` API for Android asset extraction

  The `useExtractAssets` hook now uses `File.bytesSync()` and `File.write()` instead of the
  deprecated `FileSystem.copyAsync()`, which throws in expo-file-system@19.

  This is a **breaking change** for apps still on expo-file-system < 19 (Expo SDK < 54).
  The `expo-file-system` peer dependency has been tightened from `>=17.0.0` to `>=19.0.0`.

## 1.6.0

### Minor Changes

- [#21](https://github.com/faluciano/react-native-couch-kit/pull/21) [`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133) Thanks [@faluciano](https://github.com/faluciano)! - Add `useActionRecorder` hook for recording game actions during a session. Supports start/stop recording, action capture, and JSON export for replay.

### Patch Changes

- Updated dependencies [[`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133)]:
  - @couch-kit/core@0.8.0

## 1.5.1

### Patch Changes

- Updated dependencies [[`978616b`](https://github.com/faluciano/react-native-couch-kit/commit/978616b767031e02e24fe48de8dbdf37d15be783)]:
  - @couch-kit/core@0.7.0

## 1.5.0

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

## 1.4.0

### Minor Changes

- [#13](https://github.com/faluciano/react-native-couch-kit/pull/13) [`13875e9`](https://github.com/faluciano/react-native-couch-kit/commit/13875e929a37ccde2935dac7891055cec8792d65) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Migrate WebSocket implementation to use react-native-nitro-http-server's built-in WebSocket support. This replaces the custom RFC 6455 WebSocket protocol implementation with a native Rust-based implementation, reducing code complexity by ~320 lines while maintaining API compatibility.

  **Breaking changes:**
  - Removed `react-native-tcp-socket` peer dependency (no longer required)
  - `start()` and `stop()` methods are now async (but handled gracefully in existing code)

  **Benefits:**
  - Simpler, more maintainable codebase
  - Better performance with native Rust implementation
  - Fewer dependencies

### Patch Changes

- [#9](https://github.com/faluciano/react-native-couch-kit/pull/9) [`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1) Thanks [@faluciano](https://github.com/faluciano)! - Add publishConfig with public access and provenance attestation to all packages. Add missing prepublishOnly build script to CLI package.

- Updated dependencies [[`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1)]:
  - @couch-kit/core@0.5.1

## 1.3.1

### Patch Changes

- f1c47f1: Resolve expo-file-system imports to built declarations instead of raw TypeScript source files, fixing TS2420 build errors.

## 1.3.0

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

## 1.2.7

### Patch Changes

- Fix WELCOME message race condition — send state snapshot after React render settles so joining players see themselves in the state

## 1.2.6

### Patch Changes

- Fix WebSocket frame decoding crash by preserving Buffer methods when creating subarray views

## 1.2.5

### Patch Changes

- Fix Android crash in useStaticServer by checking staticDir before accessing Paths.bundle

## 1.2.4

### Patch Changes

- Fix Android asset extraction by using legacy FileSystem.copyAsync for asset:// URIs, which supports the Android AssetManager

## 1.2.3

### Patch Changes

- Fix Android asset extraction by removing unsupported arguments from Directory.create() calls for expo-file-system@18 compatibility

## 1.2.2

### Patch Changes

- Updated dependencies [81a6d8d]
  - @couch-kit/core@0.4.0

## 1.1.0

### Minor Changes

- f742819: ### Added: `useExtractAssets()` hook for Android asset extraction

  New hook that extracts bundled web assets from the APK to the filesystem on Android. Uses the manifest generated by `couch-kit bundle` to copy each file via `expo-file-system`.
  - Takes an `AssetManifest` parameter (generated by `couch-kit bundle --manifest`)
  - Returns `{ staticDir, loading, error }`
  - On iOS, skips extraction (server uses bundle path fallback)
  - Replaces the need for `react-native-fs` in consumer apps

## 1.0.0

### Major Changes

- 3646b9f: ### Breaking: React Native 0.83 upgrade with Expo module migration

  **New peer dependencies required:**
  - `expo`
  - `expo-file-system`
  - `expo-network`

  **Dependency changes:**
  - `react-native-tcp-socket` moved from a bundled dependency to a peer dependency — consumers must install it directly
  - Removed `react-native-fs` (replaced by `expo-file-system`)
  - Removed `react-native-network-info` (replaced by `expo-network`)

  **Compatibility:**
  - Dev dependency `react-native` bumped from 0.72.6 to 0.83.2
  - Now supports React Native New Architecture (Fabric / TurboModules)

  **Migration:** Consumers must install the new peer dependencies:

  ```bash
  npx expo install expo-file-system expo-network
  bun add react-native-tcp-socket
  ```

## 0.6.0

### Minor Changes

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

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.3.3

## 0.5.2

### Patch Changes

- Comprehensive documentation improvements: fix inaccurate reducer examples, add TSDoc to all public APIs, expand core README with utility/constant docs, fix CLI hardcoded version and scaffold dependency, update host devDependencies.
- Updated dependencies
  - @couch-kit/core@0.3.2

## 0.5.1

### Patch Changes

- 6387c10: fix: simplify reducer config type to accept plain `(state, action) => state`

  Both `ClientConfig.reducer` and `GameHostConfig.reducer` previously required
  `(state: S, action: A | InternalAction<S>) => S`, forcing consumers to handle
  internal actions even though the framework wraps the reducer with
  `createGameReducer` internally. The config types now accept
  `(state: S, action: A) => S`, matching how user reducers are actually written.

  Also wraps the host provider's `useReducer` call with `createGameReducer` (the
  client already did this) so internal actions are handled transparently.

## 0.5.0

### Minor Changes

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

### Patch Changes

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

## 0.1.1

### Patch Changes

- 9c2c0f5: Add `staticDir` config option to `GameHostProvider` and `useStaticServer` for overriding the default www directory path. This is required on Android where `RNFS.MainBundlePath` is undefined, so apps must extract bundled assets to the filesystem and pass the path via `staticDir`.

## 0.1.0

### Minor Changes

- - **Session Recovery:** Added support for session recovery. The client now stores a secret and sends it on join. The host tracks these secrets and restores the session (mapping the new socket to the old session).
  - **Automatic Hydration:** The client now automatically handles the `HYDRATE` action. Users no longer need to implement this in their reducer.
  - **Large Message Support:** The Host WebSocket implementation now supports messages larger than 64KB (64-bit frame lengths).

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.1.0

## 0.0.6

### Patch Changes

- Fix React Native bundling error by replacing Node.js `events` module with custom EventEmitter implementation
  - Replaced `import { EventEmitter } from "events"` with a custom lightweight EventEmitter implementation
  - Removed `events` and `@types/events` dependencies from package.json
  - Library now works out-of-the-box in React Native/Expo without Metro configuration
  - Custom EventEmitter supports: on(), once(), off(), emit(), removeAllListeners(), listenerCount()

## 0.0.5

### Patch Changes

- Fix React Native bundling error by replacing Node.js `events` module with custom EventEmitter implementation
  - Replaced `import { EventEmitter } from "events"` with a custom lightweight EventEmitter implementation
  - Removed `events` and `@types/events` dependencies from package.json
  - Library now works out-of-the-box in React Native/Expo without Metro configuration
  - Custom EventEmitter supports: on(), once(), off(), emit(), removeAllListeners(), listenerCount()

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
