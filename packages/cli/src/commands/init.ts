import { Command } from "commander";
import fs from "node:fs";
import path from "node:path";
import { toErrorMessage } from "@couch-kit/core";

/**
 * Converts a directory name (from `path.basename(targetDir)`) into a valid
 * lowercase npm package name, falling back to `"web-controller"` if empty.
 */
export function sanitizePackageName(raw: string): string {
  const sanitized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/[.-]+$/, "")
    .slice(0, 214);
  return sanitized.length > 0 ? sanitized : "web-controller";
}

function detectPackageManager(): string {
  // Check for bun runtime
  if (typeof Bun !== "undefined") return "bun";

  // Check npm_config_user_agent
  const userAgent = process.env.npm_config_user_agent ?? "";
  if (userAgent.includes("yarn")) return "yarn";
  if (userAgent.includes("pnpm")) return "pnpm";
  if (userAgent.includes("bun")) return "bun";

  return "npm";
}

export const initCommand = new Command("init")
  .description("Scaffolds a new web controller project")
  .argument("[name]", "Project name", "web-controller")
  .action(async (name) => {
    console.log(`Creating ${name}...`);

    try {
      const targetDir = path.resolve(process.cwd(), name);

      if (fs.existsSync(targetDir)) {
        throw new Error(`Directory ${name} already exists`);
      }

      fs.mkdirSync(targetDir, { recursive: true });

      // Create minimal Vite + React + TS scaffold
      const packageName = sanitizePackageName(path.basename(targetDir));
      const packageJson = {
        name: packageName,
        private: true,
        version: "0.0.0",
        type: "module",
        scripts: {
          dev: "vite",
          build: "tsc && vite build",
          preview: "vite preview",
        },
        dependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
          "@couch-kit/client": "latest",
          "@couch-kit/core": "latest",
        },
        devDependencies: {
          "@types/react": "^19.0.0",
          "@types/react-dom": "^19.0.0",
          "@vitejs/plugin-react": "^6.0.0",
          typescript: "^5.7.0",
          vite: "^8.0.0",
        },
      };

      fs.writeFileSync(
        path.join(targetDir, "package.json"),
        JSON.stringify(packageJson, null, 2) + "\n",
      );

      // Create basic tsconfig
      fs.writeFileSync(
        path.join(targetDir, "tsconfig.json"),
        JSON.stringify(
          {
            compilerOptions: {
              target: "ES2020",
              useDefineForClassFields: true,
              lib: ["ES2020", "DOM", "DOM.Iterable"],
              module: "ESNext",
              skipLibCheck: true,
              moduleResolution: "bundler",
              allowImportingTsExtensions: true,
              resolveJsonModule: true,
              isolatedModules: true,
              noEmit: true,
              jsx: "react-jsx",
              strict: true,
              noUncheckedIndexedAccess: true,
              exactOptionalPropertyTypes: true,
              noUnusedLocals: true,
              noUnusedParameters: true,
              noFallthroughCasesInSwitch: true,
            },
            include: ["src"],
            references: [{ path: "./tsconfig.node.json" }],
          },
          null,
          2,
        ) + "\n",
      );

      // Create tsconfig.node.json
      fs.writeFileSync(
        path.join(targetDir, "tsconfig.node.json"),
        JSON.stringify(
          {
            compilerOptions: {
              composite: true,
              skipLibCheck: true,
              module: "ESNext",
              moduleResolution: "bundler",
              allowSyntheticDefaultImports: true,
            },
            include: ["vite.config.ts"],
          },
          null,
          2,
        ) + "\n",
      );

      // Create vite.config.ts
      fs.writeFileSync(
        path.join(targetDir, "vite.config.ts"),
        `
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  base: './', // Important for relative paths in Android WebView
})
`,
      );

      // Create src directory
      fs.mkdirSync(path.join(targetDir, "src"), { recursive: true });

      // Create index.html
      fs.writeFileSync(
        path.join(targetDir, "index.html"),
        `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Game Controller</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
      );

      // Create main.tsx
      fs.writeFileSync(
        path.join(targetDir, "src/main.tsx"),
        `
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
`,
      );

      // Vite's types, so `import.meta.env` typechecks.
      fs.writeFileSync(
        path.join(targetDir, "src/vite-env.d.ts"),
        `/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WebSocket URL of your relay, for joining by room code away from the TV. */
  readonly VITE_RELAY_URL?: string;
  /** Explicit host WebSocket URL (e.g. ws://localhost:8082/ws) for local dev on a laptop. */
  readonly VITE_DEV_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
`,
      );

      // Create App.tsx
      fs.writeFileSync(
        path.join(targetDir, "src/App.tsx"),
        `import { useMemo, useState, type ReactNode } from 'react';
import {
  createAutoTransport,
  describeRelayError,
  useGameClient,
  useRelayRoom,
  type ConnectableAutoTransport,
} from '@couch-kit/client';
import { gameReducer, initialState } from './reducer';

function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

// One build for both ways of playing:
//  - served by the TV app on the local network: connects straight to the TV
//  - hosted on the web and opened with ?room=CODE: connects through your relay
//  - local laptop dev: set VITE_DEV_WS_URL=ws://<host-ip>:8082/ws
// Do not swap this for createRelayTransport alone: a relay-only controller
// bundled into the TV app cannot join the TV that serves it.
function App() {
  const { roomId, setRoomId, clearRoomId } = useRelayRoom();
  const relayUrl = import.meta.env.VITE_RELAY_URL;
  const transport = useMemo(
    () =>
      createAutoTransport({
        relayUrl,
        url: import.meta.env.VITE_DEV_WS_URL,
        roomId,
      }),
    [relayUrl, roomId],
  );

  if (transport.kind === 'none') {
    if (transport.reason === 'NO_RELAY_URL') {
      return (
        <Page>
          <p>This controller was built without a relay URL, so it cannot join by room code.</p>
          <p>Set VITE_RELAY_URL when building, or open the page from the TV's QR code.</p>
          <button type="button" onClick={clearRoomId} style={buttonStyle}>
            Clear room code
          </button>
        </Page>
      );
    }
    if (!relayUrl && isLocalhost()) {
      return (
        <Page>
          <p>Running on localhost without a host connection.</p>
          <p>To connect during development, choose one of:</p>
          <ul>
            <li>Open the controller from your TV host's QR code or LAN URL.</li>
            <li>Set VITE_DEV_WS_URL (for example ws://localhost:8082/ws) to connect directly to a local host.</li>
            <li>Set VITE_RELAY_URL to join by room code through a relay.</li>
          </ul>
        </Page>
      );
    }
    return <JoinScreen onJoin={setRoomId} />;
  }

  return <Controller key={transport.connectionKey} transport={transport} onLeave={clearRoomId} />;
}

function Controller({ transport, onLeave }: { transport: ConnectableAutoTransport; onLeave: () => void }) {
  const { status, playerId, state, sendAction, disconnectReason } = useGameClient({
    initialState,
    reducer: gameReducer,
    createTransport: transport.createTransport,
    connectionKey: transport.connectionKey,
  });

  // Set when the relay refused the room for good (wrong or expired code, full room).
  const joinError = describeRelayError(disconnectReason);
  if (joinError) {
    return (
      <Page>
        <p>{joinError}</p>
        <button type="button" onClick={onLeave} style={buttonStyle}>Enter another code</button>
      </Page>
    );
  }

  return (
    <Page>
      <p>
        {transport.kind === 'relay' ? \`Room \${transport.roomId}\` : 'Local'} · {status}
      </p>
      <p>Score: {state.score}</p>
      <button
        type="button"
        disabled={status !== 'connected' || !playerId}
        onClick={() => sendAction({ type: 'SCORE' })}
        style={buttonStyle}
      >
        BUZZ!
      </button>
    </Page>
  );
}

function JoinScreen({ onJoin }: { onJoin: (code: string) => void }) {
  const [code, setCode] = useState('');
  return (
    <Page>
      <p>Scan the QR code on the screen, or enter its room code:</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim()) onJoin(code);
        }}
      >
        <input
          aria-label="Room code"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          style={{ fontSize: 24, padding: 12, width: '100%', boxSizing: 'border-box' }}
        />
        <button type="submit" disabled={!code.trim()} style={buttonStyle}>
          Join
        </button>
      </form>
    </Page>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <div style={{ padding: 20, fontFamily: 'system-ui' }}>
      <h1>Controller</h1>
      {children}
    </div>
  );
}

const buttonStyle = { fontSize: 24, padding: '20px 40px', width: '100%', marginTop: 12 };

export default App
`,
      );

      fs.writeFileSync(
        path.join(targetDir, "src/index.css"),
        `
body { margin: 0; background: #111; color: #fff; }
`,
      );

      // Write sample reducer
      const reducerContent = `import type { IAction, IGameState, GameReducer } from "@couch-kit/core";

export interface GameState extends IGameState {
  score: number;
  round: number;
}

export interface GameAction extends IAction {
  type: "SCORE" | "NEXT_ROUND" | "RESET";
  payload?: { points?: number };
}

export const gameReducer: GameReducer<GameState, GameAction> = (state, action) => {
  switch (action.type) {
    case "SCORE":
      return { ...state, score: state.score + (action.payload?.points ?? 1) };
    case "NEXT_ROUND":
      return { ...state, round: state.round + 1 };
    case "RESET":
      return { ...state, score: 0, round: 1 };
    default:
      return state;
  }
};

export const initialState: GameState = {
  status: "lobby",
  players: {},
  score: 0,
  round: 1,
};
`;
      fs.writeFileSync(path.join(targetDir, "src/reducer.ts"), reducerContent);

      // Write .gitignore
      const gitignoreContent = `node_modules/
dist/
lib/
.DS_Store
*.local
`;
      fs.writeFileSync(path.join(targetDir, ".gitignore"), gitignoreContent);

      const pm = detectPackageManager();

      console.log(`Done! Created new project in ${name}`);
      console.log(
        `\nNext steps:\n  cd ${name}\n  ${pm} install\n  ${pm} run dev\n`,
      );
    } catch (e) {
      console.error(`Init failed: ${toErrorMessage(e)}`);
      process.exit(1);
    }
  });
