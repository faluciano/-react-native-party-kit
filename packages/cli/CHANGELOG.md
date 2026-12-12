# @couch-kit/cli

## [0.7.0](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/cli@0.6.0...@couch-kit/cli@0.7.0) (2026-12-12)


### Features

* **cli:** add terminal QR in dev, relay mode in simulate, and relay starter template in init ([#270](https://github.com/faluciano/react-native-couch-kit/issues/270)) ([84fe4f2](https://github.com/faluciano/react-native-couch-kit/commit/84fe4f2f2d2183cc09747d1bdbd1b32de4a2ef7f))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @couch-kit/core bumped to 0.13.0

## 0.6.0

### Minor Changes

- [#262](https://github.com/faluciano/react-native-couch-kit/pull/262) [`f7074f8`](https://github.com/faluciano/react-native-couch-kit/commit/f7074f8a2e1f2fe43e69278d4357e38d77b8414f) Thanks [@faluciano](https://github.com/faluciano)! - **CLI improvements:**

  - Externalize `commander` and `@couch-kit/core` in `@couch-kit/cli` build output and ship `CHANGELOG.md` in package files.
  - Harden `couch-kit bundle` target safety checks against non-directory targets (even with `--force`) and symlink escapes via `realpathSync`.
  - Sanitize `package.json` names in `couch-kit init`, wire `VITE_DEV_WS_URL` into `createAutoTransport`, add a `Clear room code` escape button on `NO_RELAY_URL`, and show a local-dev connection hint on `localhost`.
  - Harden `couch-kit replay` against `null`/malformed recordings, missing `startTimestamp`, missing reducer files, and CJS default-object reducer exports, and document `gameReducer` support.
  - Improve `couch-kit dev` error reporting when a project's Vite fails to load, support shorthand/`node` `exports` entries, prefer RFC1918 LAN IPs over link-local `169.254.x.x`, and close Vite cleanly on `SIGINT`/`SIGTERM`.
  - Add `--action` and `--payload` options to `couch-kit simulate`, validate `ws://`/`wss://` URLs up front, clear per-bot intervals on socket close, and handle `SIGINT` during the connect loop.

  **New features:**

  - Add state history snapshot prev/next navigation to `DebugOverlay`, guard `JsonTree` against circular references and deep nesting, format `Date`/`Error`/`RegExp`/`Map`/`Set` values cleanly, clamp panel dimensions for mobile viewports, add `type="button"` and accessible labels to all buttons, and switch `@couch-kit/devtools` to ESM (`"type": "module"`) with explicit `.js` specifiers and a cross-platform production build.

## 0.5.2

### Patch Changes

- Updated dependencies [[`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c), [`c1417f7`](https://github.com/faluciano/react-native-couch-kit/commit/c1417f73b49abc92579d2a110a3fdc338272862c)]:
  - @couch-kit/core@0.12.0

## 0.5.1

### Patch Changes

- Updated dependencies [[`4b130aa`](https://github.com/faluciano/react-native-couch-kit/commit/4b130aabf91bde592a3759e81782689f381df2d4)]:
  - @couch-kit/core@0.11.3

## 0.5.0

### Minor Changes

- [#256](https://github.com/faluciano/react-native-couch-kit/pull/256) [`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd) Thanks [@faluciano](https://github.com/faluciano)! - **CLI improvements:**

  - `couch-kit init` scaffolds a controller that picks its transport with `createAutoTransport`, so the one build joins the TV over the LAN when the TV serves it and joins through the relay when opened with a room code. It includes a join screen, a message for a build with no relay URL, and the reason a room refused the phone. The old template was LAN-only. The scaffold also gets `src/vite-env.d.ts`, so `import.meta.env.VITE_RELAY_URL` typechecks.
  - `replay` accepts a reducer exported as `gameReducer` (what `init` scaffolds), and when it finds none it lists what the module does export.
  - `bundle` says when the controller source directory is missing and to pass `--source`, instead of "skipping build" followed by "Build output not found".
  - `simulate` explains a failed connection (is the host running; port is HTTP + 2; path `/ws`) instead of printing the raw error event.

### Patch Changes

- Updated dependencies [[`415eda3`](https://github.com/faluciano/react-native-couch-kit/commit/415eda3195d1b536dd52b455a41514b00532d3dd)]:
  - @couch-kit/core@0.11.2

## 0.4.1

### Patch Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - **CLI improvements:**

  - `couch-kit bundle --force` works. The top-level command did not declare `--force`, so the flag the safety check tells you to pass failed with "unknown option".
  - `couch-kit dev --no-host` works, and `--host` is no longer advertised. The top-level command declared the wrong flag, so both failed with "unknown option". A test now checks every option of every command is accepted by the top-level program.
  - `dev` prints the port Vite actually bound when the requested one was busy, and skips the LAN URL under `--no-host`.
  - `simulate` rejects a non-numeric `--count` or `--interval` (which used to spin bots at ~1ms or hang), and exits when every bot has disconnected instead of idling forever — with code 1 if none ever connected.
  - README: the bundle manifest is `www-manifest.json`, and `replay` documents that Node needs explicit `.ts` extensions in the reducer's imports (or use `bunx --bun`).

- Updated dependencies [[`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513)]:
  - @couch-kit/core@0.11.1

## 0.4.0

### Minor Changes

- [#234](https://github.com/faluciano/react-native-couch-kit/pull/234) [`c021c8b`](https://github.com/faluciano/react-native-couch-kit/commit/c021c8b61b227dc913a4ede4a3745cd198365ac7) Thanks [@faluciano](https://github.com/faluciano)! - **CLI improvements:**

  - **`couch-kit dev` uses the project's own Vite.** A bare `import("vite")` resolved from wherever the CLI was installed, so under `bunx`, `npx` or a global install it reported "Vite is not installed" even when the project had it. The command now finds `node_modules/vite` by walking up from the working directory, falling back to a copy next to the CLI.
  - **`dev` lets Vite find its own config**, so `vite.config.js`/`.mjs` work, not only `vite.config.ts`.
  - **`dev` has a real `--no-host`** to listen on localhost only. `--host` used to default to on and could not be turned off.
  - **`dev` rejects an invalid port** given to `--port`.
  - **`couch-kit bundle` refuses to clear an output directory that would delete more than a bundle.** That covers:
    - the filesystem root
    - the current directory or a parent of it
    - a directory that contains the controller source, or one inside it
    - a non-empty directory with no `www-manifest.json`, which is not a previous bundle. This is the `-o android/app/src/main/assets` case, missing `/www`. Pass `--force` to clear it anyway.

## 0.3.15

### Patch Changes

- Updated dependencies [[`a899a61`](https://github.com/faluciano/react-native-couch-kit/commit/a899a6146a1de19d6c81807e622a1719046fc8ea)]:
  - @couch-kit/core@0.11.0

## 0.3.14

### Patch Changes

- Updated dependencies [[`8ef31ad`](https://github.com/faluciano/react-native-couch-kit/commit/8ef31adc53dc7342f1d81f8ba2e4acb6c8c1433e)]:
  - @couch-kit/core@0.10.3

## 0.3.13

### Patch Changes

- Updated dependencies [[`072bc40`](https://github.com/faluciano/react-native-couch-kit/commit/072bc40f923dd9169f2bcb344deb733223402323)]:
  - @couch-kit/core@0.10.2

## 0.3.12

### Patch Changes

- Updated dependencies [[`99598d6`](https://github.com/faluciano/react-native-couch-kit/commit/99598d6796b0bd3042aa9f3fbd3bf44ee891b890)]:
  - @couch-kit/core@0.10.1

## 0.3.11

### Patch Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`0de1742`](https://github.com/faluciano/react-native-couch-kit/commit/0de1742a2808918733f785542934e9a540d43b7b) Thanks [@faluciano](https://github.com/faluciano)! - Fix the CLI under Node.

  - `couch-kit simulate` defaulted to `ws://localhost:8082`, without the `/ws` path the host listens on, so bots could not connect. Defaults now have one source of truth and proxy commands no longer override sub-command defaults.
  - `couch-kit replay` crashed with "Bun is not defined"; it now uses Node APIs and imports the reducer by file URL.
  - The package is marked `"type": "module"` (the bundle is ESM) and declares Node >= 22, which `simulate`'s use of the global `WebSocket` already required.
  - `couch-kit init` scaffolds current dependencies: `@couch-kit/client` and `@couch-kit/core` at `latest` (core was imported but not declared) and a Vite version compatible with the React plugin.

## 0.3.10

### Patch Changes

- Updated dependencies [[`a157126`](https://github.com/faluciano/react-native-couch-kit/commit/a157126424e4d73dcc7185118d5be0db6719792e)]:
  - @couch-kit/core@0.10.0

## 0.3.9

### Patch Changes

- Updated dependencies [[`ec8a0ae`](https://github.com/faluciano/react-native-couch-kit/commit/ec8a0ae2626fce135d553e88eca1f0ad59d54e2d)]:
  - @couch-kit/core@0.9.3

## 0.3.8

### Patch Changes

- [#93](https://github.com/faluciano/react-native-couch-kit/pull/93) [`2031041`](https://github.com/faluciano/react-native-couch-kit/commit/2031041d562c992a1d9543659e0fdb9c4a1226af) Thanks [@faluciano](https://github.com/faluciano)! - **CLI improvements:** Fix argument forwarding from the top-level command to the lazily-loaded sub-commands. `couch-kit init <name>` now scaffolds into `<name>` instead of always creating a folder called `init`; `couch-kit replay <recording> <reducer>` no longer shifts its positional arguments; and positive boolean flags (`--host`, `--open`, `--snapshots`, `--json`) are now forwarded correctly instead of being silently dropped.

## 0.3.7

### Patch Changes

- Updated dependencies [[`0064a42`](https://github.com/faluciano/react-native-couch-kit/commit/0064a42e0593d2ed2734c27926c5df686dcf3b5f)]:
  - @couch-kit/core@0.9.2

## 0.3.6

### Patch Changes

- [#83](https://github.com/faluciano/react-native-couch-kit/pull/83) [`3085f53`](https://github.com/faluciano/react-native-couch-kit/commit/3085f5360a694066439544078bf86dcc72c13570) Thanks [@faluciano](https://github.com/faluciano)! - Update `init` scaffold to current dependency versions (React 19, Vite 6, TS 5.7) and wire App.tsx to the generated reducer file

## 0.3.5

### Patch Changes

- Updated dependencies [[`6860811`](https://github.com/faluciano/react-native-couch-kit/commit/6860811ec2fc0648fd9fd9d676c1b6ebcb4d14d0)]:
  - @couch-kit/core@0.9.1

## 0.3.4

### Patch Changes

- Updated dependencies [[`a17371d`](https://github.com/faluciano/react-native-couch-kit/commit/a17371d9523e59c1fbffe94248bb2af080de3b51)]:
  - @couch-kit/core@0.9.0

## 0.3.3

### Patch Changes

- Updated dependencies [[`8773b1d`](https://github.com/faluciano/react-native-couch-kit/commit/8773b1d8687247f3f77faf116c041a26c634c8d0)]:
  - @couch-kit/core@0.8.3

## 0.3.2

### Patch Changes

- Updated dependencies [[`e5178dc`](https://github.com/faluciano/react-native-couch-kit/commit/e5178dc666f95c2893e803f1f290abcfd7db6306)]:
  - @couch-kit/core@0.8.2

## 0.3.1

### Patch Changes

- [#27](https://github.com/faluciano/react-native-couch-kit/pull/27) [`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8) Thanks [@faluciano](https://github.com/faluciano)! - Fix WebSocket connection failure caused by path mismatch: the client connected to `ws://host:8082` (root path `/`) while the server only accepted upgrades on `/ws`. Added shared `DEFAULT_WS_PATH` constant to `@couch-kit/core` and use it in both client URL construction and server handler registration.

- Updated dependencies [[`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8)]:
  - @couch-kit/core@0.8.1

## 0.3.0

### Minor Changes

- [#21](https://github.com/faluciano/react-native-couch-kit/pull/21) [`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133) Thanks [@faluciano](https://github.com/faluciano)! - Add `replay` command for replaying recorded game sessions against a reducer. Add `dev` command for starting a Vite dev server with LAN URL output. Improve `init` scaffolding with package manager detection, stricter TypeScript config, sample game reducer, and .gitignore generation.

### Patch Changes

- Updated dependencies [[`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133)]:
  - @couch-kit/core@0.8.0

## 0.2.6

### Patch Changes

- Updated dependencies [[`978616b`](https://github.com/faluciano/react-native-couch-kit/commit/978616b767031e02e24fe48de8dbdf37d15be783)]:
  - @couch-kit/core@0.7.0

## 0.2.5

### Patch Changes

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

- Updated dependencies [[`86b5ff3`](https://github.com/faluciano/react-native-couch-kit/commit/86b5ff353ce9baac0c48e6a8315bbb57eb155daf)]:
  - @couch-kit/core@0.6.0

## 0.2.4

### Patch Changes

- [#9](https://github.com/faluciano/react-native-couch-kit/pull/9) [`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1) Thanks [@faluciano](https://github.com/faluciano)! - Add publishConfig with public access and provenance attestation to all packages. Add missing prepublishOnly build script to CLI package.

- Updated dependencies [[`db8bbc9`](https://github.com/faluciano/react-native-couch-kit/commit/db8bbc95c3a3334c97da3e000b2c28b9c2959fb1)]:
  - @couch-kit/core@0.5.1

## 0.2.3

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.5.0

## 0.2.2

### Patch Changes

- Fix `reconstructArgs` emitting undeclared `--build` flag for negated boolean options

## 0.2.1

### Patch Changes

- Updated dependencies [81a6d8d]
  - @couch-kit/core@0.4.0

## 0.2.0

### Minor Changes

- f742819: ### Added: Asset manifest generation in `bundle` command

  The `bundle` command now generates a `www-manifest.json` file listing all bundled assets. This manifest enables the new `useExtractAssets()` hook in `@couch-kit/host` to extract assets on Android without `react-native-fs`.
  - `www-manifest.json` is automatically written to the output directory
  - New `--manifest <path>` flag to also write the manifest to app source for TypeScript imports

## 0.1.2

### Patch Changes

- Updated dependencies
  - @couch-kit/core@0.3.3

## 0.1.1

### Patch Changes

- Comprehensive documentation improvements: fix inaccurate reducer examples, add TSDoc to all public APIs, expand core README with utility/constant docs, fix CLI hardcoded version and scaffold dependency, update host devDependencies.
- Updated dependencies
  - @couch-kit/core@0.3.2

## 0.1.0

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

## 0.0.7

### Patch Changes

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

- Updated dependencies [e31e980]
  - @couch-kit/core@0.3.0

## 0.0.6

### Patch Changes

- 95cafe9: Fix critical bugs and improve reliability across all packages.

  **@couch-kit/core**: Make `IGameState.status` a flexible `string` type instead of a restrictive union, allowing games to define custom phases like `"round_end"` or `"game_over"`.

  **@couch-kit/client**: Fix WELCOME message handler to hydrate state immediately on connect instead of waiting for the next STATE_UPDATE broadcast. Add `name` and `avatar` config options to `useGameClient` so games can customize player identity. Wrap `localStorage` access in try/catch for Safari private browsing and restrictive WebView compatibility.

  **@couch-kit/host**: Rewrite WebSocket frame processing with proper buffer management — process all complete frames per TCP packet instead of only the first (fixes silent data loss). Add RFC 6455 opcode handling for close frames (send close response), ping frames (respond with pong), and graceful handling of binary/unknown frames. Fix corrupt JSON no longer permanently blocking a connection. Retain post-handshake data that arrives in the same TCP packet. Improve socket ID generation from ~5-6 chars to 21 chars to eliminate collision risk. Update stale `declarations.d.ts` to match actual `react-native-nitro-http-server` import.

  **@couch-kit/cli**: Fix `simulate` command default WebSocket URL from port 8081 to 8082 to match actual server port.

- Updated dependencies [95cafe9]
  - @couch-kit/core@0.2.0

## 0.0.5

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
