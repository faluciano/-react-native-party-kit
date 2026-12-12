# @couch-kit/devtools

## [3.1.2](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/devtools@3.1.1...@couch-kit/devtools@3.1.2) (2026-12-12)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @couch-kit/client bumped to 0.25.0
  * peerDependencies
    * @couch-kit/client bumped from >=0.9.0 <1.0.0 to >=0.25.0

## [3.1.1](https://github.com/faluciano/react-native-couch-kit/compare/@couch-kit/devtools@3.1.0...@couch-kit/devtools@3.1.1) (2026-12-12)


### Dependencies

* The following workspace dependencies were updated
  * devDependencies
    * @couch-kit/client bumped to 0.24.0
  * peerDependencies
    * @couch-kit/client bumped from >=0.9.0 <1.0.0 to >=0.24.0

## 3.1.0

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

## 3.0.4

### Patch Changes

- [#252](https://github.com/faluciano/react-native-couch-kit/pull/252) [`d3276df`](https://github.com/faluciano/react-native-couch-kit/commit/d3276dfb85ed93f4696167457c347a850073d513) Thanks [@faluciano](https://github.com/faluciano)! - Housekeeping: the host README imports the bundle manifest by its real name (`www-manifest.json`), says `wsPort` defaults to the HTTP port + 2, and drops a stale claim about frame lengths. Removed an unused internal module from the host and an unused tap counter (with its timer) from `DebugOverlay`.

## 3.0.3

### Patch Changes

- [#206](https://github.com/faluciano/react-native-couch-kit/pull/206) [`cfe5bbb`](https://github.com/faluciano/react-native-couch-kit/commit/cfe5bbb1ac46eca0cb006b07473fbfab32e0182b) Thanks [@faluciano](https://github.com/faluciano)! - Publish a bundle that actually contains `DebugOverlay`.

  Every previous release shipped a 27-byte `dist/index.js` that exported `DebugOverlay` without defining it: with `sideEffects: false`, the bundler tree-shook the named re-export of the package's only value. The build also targeted React's development JSX runtime, which does not work in a production build. The entry point now uses `export *`, the bundle is built against `react/jsx-runtime`, and the build fails if either regresses.

## 3.0.2

### Patch Changes

- [#151](https://github.com/faluciano/react-native-couch-kit/pull/151) [`ff839a6`](https://github.com/faluciano/react-native-couch-kit/commit/ff839a67c54aaf1f042b598d59d7918f03814c92) Thanks [@faluciano](https://github.com/faluciano)! - Fix an over-strict peer dependency that pinned devtools to one exact client
  release.

  The peer range was `workspace:*`, which publishing rewrites to the current
  version — so `@couch-kit/devtools@3.0.0` demanded _exactly_
  `@couch-kit/client@0.11.0`, and any client patch would conflict. devtools uses
  one type-only import from client and nothing at runtime, so the peer is now a
  wide, optional range (`>=0.9.0 <1.0.0`).

  This also stops the runaway majors: because a peerDependency range change is
  treated as breaking, every client release majored devtools — 0.2.10 → 1.0.0 →
  2.0.0 → 3.0.0 in a day, each changelog reading "Patch Changes". Changesets is
  now configured to bump peer dependents only when a release actually leaves
  their range.

## 3.0.1

### Patch Changes

- [#149](https://github.com/faluciano/react-native-couch-kit/pull/149) [`182ef3d`](https://github.com/faluciano/react-native-couch-kit/commit/182ef3da3b5a2ec3ae242aa73fd4619d145eee43) Thanks [@faluciano](https://github.com/faluciano)! - Fix an over-strict peer dependency that pinned devtools to one exact client
  release.

  The peer range was `workspace:*`, which publishing rewrites to the current
  version — so `@couch-kit/devtools@3.0.0` demanded _exactly_
  `@couch-kit/client@0.11.0`, and any client patch would conflict. devtools uses
  one type-only import from client and nothing at runtime, so the peer is now a
  wide, optional range (`>=0.9.0 <1.0.0`).

  This also stops the runaway majors: because a peerDependency range change is
  treated as breaking, every client release majored devtools — 0.2.10 → 1.0.0 →
  2.0.0 → 3.0.0 in a day, each changelog reading "Patch Changes". Changesets is
  now configured to bump peer dependents only when a release actually leaves
  their range.

## 3.0.0

### Patch Changes

- Updated dependencies [[`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e), [`abf8bbe`](https://github.com/faluciano/react-native-couch-kit/commit/abf8bbe075e8f5eff00ffee7d9131009195c6a0e)]:
  - @couch-kit/client@0.11.0

## 2.0.1

### Patch Changes

- Updated dependencies [[`050239e`](https://github.com/faluciano/react-native-couch-kit/commit/050239e251b32641b0c754016510b70ae713fcaa)]:
  - @couch-kit/client@0.10.1

## 2.0.0

### Patch Changes

- Updated dependencies [[`5142ccd`](https://github.com/faluciano/react-native-couch-kit/commit/5142ccdb2ef37ab85cc57eac1e50f99b567cde70)]:
  - @couch-kit/client@0.10.0

## 1.0.0

### Patch Changes

- Updated dependencies [[`782d495`](https://github.com/faluciano/react-native-couch-kit/commit/782d4956c73918af35bff73410bf5e39d7261e56)]:
  - @couch-kit/client@0.9.0

## 0.2.10

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.9

## 0.2.9

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.8

## 0.2.8

### Patch Changes

- Updated dependencies [[`7897e88`](https://github.com/faluciano/react-native-couch-kit/commit/7897e887967c440b5b973c8dc753bf1fa705b993)]:
  - @couch-kit/client@0.8.7

## 0.2.7

### Patch Changes

- [#66](https://github.com/faluciano/react-native-couch-kit/pull/66) [`f436188`](https://github.com/faluciano/react-native-couch-kit/commit/f436188bc92cb0bb0b0e3e29205db25c4264b145) Thanks [@faluciano](https://github.com/faluciano)! - Declare `@couch-kit/client` as a `peerDependency` (with a workspace `devDependency` for local builds) instead of a runtime `dependency`. `devtools` only uses a type from the client (`DebugPanelData`) and is always used alongside an existing `@couch-kit/client` in the consumer's web controller, so this prevents a second copy of the client (and transitively React) from being installed/bundled. The published runtime bundle already externalizes `react` and `@couch-kit/client`, so there is no behavior change at runtime.

## 0.2.6

### Patch Changes

- Updated dependencies [[`bd9cd2d`](https://github.com/faluciano/react-native-couch-kit/commit/bd9cd2d6eebc464e33fd1ecbbb6731783ba3ed0c)]:
  - @couch-kit/client@0.8.6

## 0.2.5

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.5

## 0.2.4

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.4

## 0.2.3

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.3

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @couch-kit/client@0.8.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`4976357`](https://github.com/faluciano/react-native-couch-kit/commit/49763573df502e394d5591b73000f48ee711d7a8)]:
  - @couch-kit/client@0.8.1

## 0.2.0

### Minor Changes

- [#21](https://github.com/faluciano/react-native-couch-kit/pull/21) [`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133) Thanks [@faluciano](https://github.com/faluciano)! - Initial release of `@couch-kit/devtools` package with `DebugOverlay` React component. Provides a collapsible debug overlay showing action log, state tree, connection status, and RTT.

### Patch Changes

- Updated dependencies [[`f1e836d`](https://github.com/faluciano/react-native-couch-kit/commit/f1e836d8f17821f0da20db7c3c552552c9b22133)]:
  - @couch-kit/client@0.8.0
