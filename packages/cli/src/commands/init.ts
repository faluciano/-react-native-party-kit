import { Command } from "commander";
import fs from "node:fs";
import path from "node:path";
import { toErrorMessage } from "@couch-kit/core";

export const INIT_TEMPLATES = ["controller", "relay"] as const;
export type InitTemplate = (typeof INIT_TEMPLATES)[number];

/** Whether `value` is a supported `couch-kit init --template` name. */
export function isInitTemplate(value: string): value is InitTemplate {
  return (INIT_TEMPLATES as readonly string[]).includes(value);
}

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

function writeSharedScaffoldFiles(
  targetDir: string,
  packageName: string,
  template: InitTemplate,
): void {
  const dependencies: Record<string, string> = {
    react: "^19.0.0",
    "react-dom": "^19.0.0",
    "@couch-kit/client": "latest",
    "@couch-kit/core": "latest",
  };

  if (template === "relay") {
    dependencies["@couch-kit/display"] = "latest";
    dependencies["@couch-kit/runtime"] = "latest";
  }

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
    dependencies,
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
  const title =
    template === "relay" ? "Couch Kit Relay Starter" : "Game Controller";
  fs.writeFileSync(
    path.join(targetDir, "index.html"),
    `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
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

  fs.writeFileSync(
    path.join(targetDir, "src/index.css"),
    `
body { margin: 0; background: #111; color: #fff; }
`,
  );

  // Write sample reducer (shared between Display and Controller in relay mode)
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
}

function writeControllerTemplateFiles(targetDir: string): void {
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
}

function writeRelayTemplateFiles(targetDir: string): void {
  fs.writeFileSync(
    path.join(targetDir, ".env.example"),
    `# WebSocket URL of your Couch Kit relay server (e.g. local services/relay or deployed Cloudflare Worker)
VITE_RELAY_URL=ws://localhost:8787
`,
  );

  fs.writeFileSync(
    path.join(targetDir, "src/DisplayView.tsx"),
    `import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { RelayDisplayHost, type RelayDisplayStatus } from '@couch-kit/display';
import {
  gameReducer,
  initialState,
  type GameAction,
  type GameState,
} from './reducer';

interface DisplayViewProps {
  relayUrl: string;
  onSwitchToController: () => void;
}

export function DisplayView({
  relayUrl,
  onSwitchToController,
}: DisplayViewProps) {
  const [host, setHost] = useState<RelayDisplayHost<GameState, GameAction> | null>(
    null,
  );
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [status, setStatus] = useState<RelayDisplayStatus>('connecting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRoomCode(null);
    setStatus('connecting');
    setError(null);

    const instance = new RelayDisplayHost<GameState, GameAction>({
      url: relayUrl,
      reducer: gameReducer,
      initialState,
      onRoomCode: (code) => setRoomCode(code),
      onStatusChange: (nextStatus) => setStatus(nextStatus),
      onError: (err) => setError(err.message),
    });

    setHost(instance);
    return () => {
      instance.stop();
      setHost(null);
    };
  }, [relayUrl]);

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      host ? host.subscribe(onStoreChange) : () => {},
    [host],
  );
  const getSnapshot = useCallback(
    () => (host ? host.getState() : initialState),
    [host],
  );
  const state = useSyncExternalStore(subscribe, getSnapshot);

  const joinUrl =
    roomCode && typeof window !== 'undefined'
      ? \`\${window.location.origin}\${window.location.pathname}?room=\${encodeURIComponent(roomCode)}\`
      : null;

  const players = Object.values(state.players);

  return (
    <div style={containerStyle}>
      <header style={headerStyle}>
        <h1 style={{ margin: 0 }}>Couch Kit Display</h1>
        <button
          type="button"
          onClick={onSwitchToController}
          style={secondaryButtonStyle}
        >
          Join as Player
        </button>
      </header>

      <p style={{ opacity: 0.75 }}>Relay status: {status}</p>
      {error && <p style={{ color: '#f87171' }}>Error: {error}</p>}

      <section style={cardStyle}>
        <p style={{ margin: 0, opacity: 0.75 }}>Room Code</p>
        <p
          style={{
            fontSize: 48,
            fontWeight: 700,
            letterSpacing: 6,
            margin: '8px 0',
          }}
        >
          {roomCode ?? '----'}
        </p>
        {joinUrl && (
          <p style={{ margin: '8px 0 0', wordBreak: 'break-all' }}>
            Join link:{' '}
            <a
              href={joinUrl}
              target="_blank"
              rel="noreferrer"
              style={{ color: '#60a5fa' }}
            >
              {joinUrl}
            </a>
          </p>
        )}
      </section>

      <section style={cardStyle}>
        <h2 style={{ marginTop: 0 }}>Score: {state.score}</h2>
        <p style={{ opacity: 0.75 }}>Round {state.round}</p>
        <button
          type="button"
          disabled={!host || status !== 'open'}
          onClick={() => host?.dispatch({ type: 'RESET' })}
          style={secondaryButtonStyle}
        >
          Reset Score
        </button>
      </section>

      <section style={cardStyle}>
        <h2 style={{ marginTop: 0 }}>Players ({players.length})</h2>
        {players.length === 0 ? (
          <p style={{ opacity: 0.75 }}>
            Open the join link on a phone or in a second browser tab to buzz in.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {players.map((player) => (
              <li key={player.id} style={{ padding: '6px 0' }}>
                {player.name} ·{' '}
                {player.connected ? 'connected' : 'disconnected'}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const containerStyle = {
  maxWidth: 640,
  margin: '0 auto',
  padding: 24,
  fontFamily: 'system-ui',
};

const headerStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 12,
};

const cardStyle = {
  background: '#1c1c1e',
  borderRadius: 12,
  padding: 20,
  marginTop: 16,
};

const secondaryButtonStyle = {
  fontSize: 16,
  padding: '10px 16px',
  cursor: 'pointer',
};
`,
  );

  fs.writeFileSync(
    path.join(targetDir, "src/ControllerView.tsx"),
    `import { useMemo, useState, type ReactNode } from 'react';
import {
  createAutoTransport,
  describeRelayError,
  useGameClient,
  useRelayRoom,
  type ConnectableAutoTransport,
} from '@couch-kit/client';
import { gameReducer, initialState } from './reducer';

interface ControllerViewProps {
  relayUrl?: string | undefined;
  onSwitchToDisplay: () => void;
}

export function ControllerView({
  relayUrl,
  onSwitchToDisplay,
}: ControllerViewProps) {
  const { roomId, setRoomId, clearRoomId } = useRelayRoom();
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
        <Page onSwitchToDisplay={onSwitchToDisplay}>
          <p>
            No relay URL is configured, so this controller cannot join by room
            code yet.
          </p>
          <p>Set VITE_RELAY_URL in .env.local or configure one on the Display screen.</p>
          <button type="button" onClick={clearRoomId} style={buttonStyle}>
            Clear room code
          </button>
        </Page>
      );
    }
    return (
      <JoinScreen
        onJoin={setRoomId}
        onSwitchToDisplay={onSwitchToDisplay}
      />
    );
  }

  return (
    <ConnectedController
      key={transport.connectionKey}
      transport={transport}
      onLeave={clearRoomId}
      onSwitchToDisplay={onSwitchToDisplay}
    />
  );
}

function ConnectedController({
  transport,
  onLeave,
  onSwitchToDisplay,
}: {
  transport: ConnectableAutoTransport;
  onLeave: () => void;
  onSwitchToDisplay: () => void;
}) {
  const { status, playerId, state, sendAction, disconnectReason } =
    useGameClient({
      initialState,
      reducer: gameReducer,
      createTransport: transport.createTransport,
      connectionKey: transport.connectionKey,
    });

  const joinError = describeRelayError(disconnectReason);
  if (joinError) {
    return (
      <Page onSwitchToDisplay={onSwitchToDisplay}>
        <p>{joinError}</p>
        <button type="button" onClick={onLeave} style={buttonStyle}>
          Enter another code
        </button>
      </Page>
    );
  }

  return (
    <Page onSwitchToDisplay={onSwitchToDisplay}>
      <p>
        {transport.kind === 'relay' ? \`Room \${transport.roomId}\` : 'Local'} ·{' '}
        {status}
      </p>
      <p style={{ fontSize: 28, fontWeight: 700 }}>Score: {state.score}</p>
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

function JoinScreen({
  onJoin,
  onSwitchToDisplay,
}: {
  onJoin: (code: string) => void;
  onSwitchToDisplay: () => void;
}) {
  const [code, setCode] = useState('');
  return (
    <Page onSwitchToDisplay={onSwitchToDisplay}>
      <p>Open the join link from the Display screen, or enter its room code:</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim()) onJoin(code);
        }}
      >
        <input
          aria-label="Room code"
          placeholder="ABCD"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          style={{
            fontSize: 24,
            padding: 12,
            width: '100%',
            boxSizing: 'border-box',
          }}
        />
        <button type="submit" disabled={!code.trim()} style={buttonStyle}>
          Join
        </button>
      </form>
    </Page>
  );
}

function Page({
  children,
  onSwitchToDisplay,
}: {
  children: ReactNode;
  onSwitchToDisplay: () => void;
}) {
  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: 20, fontFamily: 'system-ui' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0 }}>Controller</h1>
        <button type="button" onClick={onSwitchToDisplay} style={{ fontSize: 14, padding: '8px 12px' }}>
          Host Display
        </button>
      </header>
      {children}
    </div>
  );
}

const buttonStyle = {
  fontSize: 24,
  padding: '20px 40px',
  width: '100%',
  marginTop: 12,
};
`,
  );

  fs.writeFileSync(
    path.join(targetDir, "src/App.tsx"),
    `import { useState } from 'react';
import { ControllerView } from './ControllerView';
import { DisplayView } from './DisplayView';

type AppMode = 'display' | 'controller';

function initialModeFromLocation(): AppMode {
  if (typeof window === 'undefined') return 'display';
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'display') return 'display';
  if (mode === 'controller' || params.get('room')) return 'controller';
  return 'display';
}

function updateUrlMode(mode: AppMode): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (mode === 'display') {
      url.searchParams.delete('room');
      url.searchParams.set('mode', 'display');
    } else {
      url.searchParams.delete('mode');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history errors in restricted environments.
  }
}

// Browser-first starter: one Vite app with both the Display host (?mode=display
// or /) and the Phone controller (?room=CODE), sharing src/reducer.ts.
function App() {
  const [mode, setMode] = useState<AppMode>(() => initialModeFromLocation());
  const configuredRelay = import.meta.env.VITE_RELAY_URL ?? '';
  const [relayUrl, setRelayUrl] = useState<string>(configuredRelay);
  const [draftRelayUrl, setDraftRelayUrl] = useState<string>(
    configuredRelay || 'ws://localhost:8787',
  );

  const switchMode = (nextMode: AppMode) => {
    setMode(nextMode);
    updateUrlMode(nextMode);
  };

  if (mode === 'controller') {
    return (
      <ControllerView
        relayUrl={relayUrl || undefined}
        onSwitchToDisplay={() => switchMode('display')}
      />
    );
  }

  if (!relayUrl) {
    return (
      <div style={{ maxWidth: 520, margin: '0 auto', padding: 24, fontFamily: 'system-ui' }}>
        <h1>Couch Kit Relay Starter</h1>
        <p>
          Point this app at your Couch Kit relay server (for example a local{' '}
          <code>services/relay</code> instance or your deployed Cloudflare Worker),
          or set <code>VITE_RELAY_URL</code> in <code>.env.local</code>.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draftRelayUrl.trim()) setRelayUrl(draftRelayUrl.trim());
          }}
        >
          <input
            aria-label="Relay WebSocket URL"
            value={draftRelayUrl}
            onChange={(event) => setDraftRelayUrl(event.target.value)}
            style={{
              fontSize: 18,
              padding: 12,
              width: '100%',
              boxSizing: 'border-box',
            }}
          />
          <button
            type="submit"
            disabled={!draftRelayUrl.trim()}
            style={{ fontSize: 18, padding: '14px 24px', width: '100%', marginTop: 12 }}
          >
            Start Browser Display
          </button>
        </form>
      </div>
    );
  }

  return (
    <DisplayView
      relayUrl={relayUrl}
      onSwitchToController={() => switchMode('controller')}
    />
  );
}

export default App
`,
  );
}

export const initCommand = new Command("init")
  .description("Scaffolds a new web controller or relay starter project")
  .argument("[name]", "Project name", "web-controller")
  .option(
    "-t, --template <type>",
    'Project template ("controller" or "relay")',
    "controller",
  )
  .action(async (name: string, options: { template?: string }) => {
    try {
      const rawTemplate = String(options.template ?? "controller");
      const template = rawTemplate.trim().toLowerCase();
      if (!isInitTemplate(template)) {
        throw new Error(
          `Unknown template "${rawTemplate}". Expected one of: ${INIT_TEMPLATES.join(", ")}`,
        );
      }

      console.log(`Creating ${name}...`);

      const targetDir = path.resolve(process.cwd(), name);

      if (fs.existsSync(targetDir)) {
        throw new Error(`Directory ${name} already exists`);
      }

      fs.mkdirSync(targetDir, { recursive: true });

      // Create minimal Vite + React + TS scaffold
      const packageName = sanitizePackageName(path.basename(targetDir));
      writeSharedScaffoldFiles(targetDir, packageName, template);

      if (template === "relay") {
        writeRelayTemplateFiles(targetDir);
      } else {
        writeControllerTemplateFiles(targetDir);
      }

      const pm = detectPackageManager();

      console.log(`Done! Created new project in ${name}`);
      if (template === "relay") {
        console.log(
          `\nNext steps:\n  cd ${name}\n  ${pm} install\n  VITE_RELAY_URL=ws://localhost:8787 ${pm} run dev\n` +
            `\nOpen / for the Display view and ?room=CODE on a phone or second tab to join.\n`,
        );
      } else {
        console.log(
          `\nNext steps:\n  cd ${name}\n  ${pm} install\n  ${pm} run dev\n`,
        );
      }
    } catch (e) {
      console.error(`Init failed: ${toErrorMessage(e)}`);
      process.exit(1);
    }
  });
