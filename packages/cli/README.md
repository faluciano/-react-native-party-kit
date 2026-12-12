# @couch-kit/cli

Developer tooling for Couch Kit.

> **Starter Project:** See [Buzz](https://github.com/faluciano/buzz-tv-party-game) for a complete example that uses the CLI to bundle its web controller.

## Installation

```bash
bun add -d @couch-kit/cli
```

## Commands

### `init`

Scaffolds a Vite + React + TypeScript project. By default (`--template controller`) it creates a web controller to add to an existing host app. Pass `--template relay` for a browser-first starter that includes both a browser Display (`RelayDisplayHost`) and a phone Controller (`useGameClient` + `createAutoTransport`) sharing one reducer — no Android TV / Expo setup required. For a full Android TV host + client + shared repo, see the [Buzz starter](https://github.com/faluciano/buzz-tv-party-game).

```bash
# Default: web controller only
bunx couch-kit init web-controller

# Browser-first relay starter (Display + Controller in one Vite app)
bunx couch-kit init my-relay-game --template relay
```

### `bundle`

Builds the web controller and copies the assets into your Android project's `assets/www` folder, along with a `www-manifest.json` listing all files. This manifest is used by `useExtractAssets()` on the host to extract assets at runtime.

```bash
# Default (looks for ./web-controller and copies to android/app/src/main/assets/www)
bunx couch-kit bundle

# Custom paths
bunx couch-kit bundle --source ./my-web-app --output ./android/app/src/main/assets/www

# Also write the manifest into your app source, for a plain import
bunx couch-kit bundle --manifest ./src/www-manifest.json
```

Before copying, `bundle` clears the output directory. It refuses to clear a non-empty directory that has no `www-manifest.json` (so it never wipes a folder it did not create); pass `--force` to clear it anyway.

Output structure:

```
android/app/src/main/assets/www/
├── www-manifest.json   ← import this in your host app
├── index.html
├── assets/
│   └── ...
```

### `simulate`

Spawns headless WebSocket bots to simulate players (useful for load testing and quick iteration).

```bash
# Default: 4 bots, ws://localhost:8082/ws
bunx couch-kit simulate

# Custom host + count (the host serves WebSockets on the /ws path)
bunx couch-kit simulate --url ws://192.168.1.99:8082/ws --count 8

# Action interval (ms)
bunx couch-kit simulate --interval 250

# Custom action type and JSON payload for load testing a real game
bunx couch-kit simulate --action BUZZ --payload '{"points":1}'

# Connect bots through a relay server by room code
bunx couch-kit simulate --relay wss://relay.example.com --room ABCD --count 4
```

### `replay`

Replays a recorded game session against a reducer, validating state transitions. Useful for debugging, regression testing, and reproducing bugs from recordings captured with `useActionRecorder`.

```bash
# Replay a recording against your reducer
bunx couch-kit replay ./session.json ./shared/reducer.ts

# With intermediate state snapshots
bunx couch-kit replay ./session.json ./shared/reducer.ts --snapshots

# JSON output (for piping to other tools)
bunx couch-kit replay ./session.json ./shared/reducer.ts --json
```

The reducer module must export the reducer as its `default` export, or as a named `reducer` or `gameReducer` export (so files scaffolded by `couch-kit init` work directly).

The CLI runs on Node, whose ESM loader requires file extensions in imports (`"./types.ts"`, not `"./types"`). A TypeScript reducer written for a bundler usually omits them, so run `replay` under Bun instead, which resolves them:

```bash
bunx --bun couch-kit replay ./session.json ./shared/reducer.ts
```

### `dev`

Starts a Vite dev server on the LAN so phones can load the controller from your laptop during development.

```bash
# Default: port 5173, exposed to LAN
bunx couch-kit dev

# Custom port
bunx couch-kit dev --port 3000

# Suppress the terminal QR code
bunx couch-kit dev --no-qr
```

Prints the LAN URL (e.g., `http://192.168.1.50:5173`) and a scannable terminal QR code (disable with `--no-qr`) so phones can open it immediately or you can pass it as `devServerUrl` to `GameHostProvider`. Requires `vite` as a dev dependency in your web controller project.
