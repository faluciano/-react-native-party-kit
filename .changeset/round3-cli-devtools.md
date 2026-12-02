---
"@couch-kit/cli": minor
"@couch-kit/devtools": minor
---

**CLI improvements:**

- Externalize `commander` and `@couch-kit/core` in `@couch-kit/cli` build output and ship `CHANGELOG.md` in package files.
- Harden `couch-kit bundle` target safety checks against non-directory targets (even with `--force`) and symlink escapes via `realpathSync`.
- Sanitize `package.json` names in `couch-kit init`, wire `VITE_DEV_WS_URL` into `createAutoTransport`, add a `Clear room code` escape button on `NO_RELAY_URL`, and show a local-dev connection hint on `localhost`.
- Harden `couch-kit replay` against `null`/malformed recordings, missing `startTimestamp`, missing reducer files, and CJS default-object reducer exports, and document `gameReducer` support.
- Improve `couch-kit dev` error reporting when a project's Vite fails to load, support shorthand/`node` `exports` entries, prefer RFC1918 LAN IPs over link-local `169.254.x.x`, and close Vite cleanly on `SIGINT`/`SIGTERM`.
- Add `--action` and `--payload` options to `couch-kit simulate`, validate `ws://`/`wss://` URLs up front, clear per-bot intervals on socket close, and handle `SIGINT` during the connect loop.

**New features:**

- Add state history snapshot prev/next navigation to `DebugOverlay`, guard `JsonTree` against circular references and deep nesting, format `Date`/`Error`/`RegExp`/`Map`/`Set` values cleanly, clamp panel dimensions for mobile viewports, add `type="button"` and accessible labels to all buttons, and switch `@couch-kit/devtools` to ESM (`"type": "module"`) with explicit `.js` specifiers and a cross-platform production build.
