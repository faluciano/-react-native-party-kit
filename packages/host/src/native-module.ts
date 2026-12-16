/**
 * The JS side of the `CouchKitServer` Expo module (`android/`): the TV's
 * static file server and WebSocket endpoint.
 *
 * Android only. The module is looked up when a server is started, not when
 * this file is imported, so importing `@couch-kit/host` on a platform without
 * it does not throw.
 */
import { requireOptionalNativeModule } from "expo";

export interface WebSocketOpenEvent {
  connectionId: string;
  path: string;
  query: string;
  /** Upgrade request headers; names are lower-case. */
  headers: Record<string, string>;
}

export interface WebSocketMessageEvent {
  connectionId: string;
  /** Text. A binary message arrives decoded as UTF-8. */
  data: string;
}

export interface WebSocketCloseEvent {
  connectionId: string;
  code: number;
  reason: string;
  wasClean: boolean;
}

export interface WebSocketErrorEvent {
  /** `null` for an error that belongs to no one connection. */
  connectionId: string | null;
  message: string;
}

export type ServerModuleEvents = {
  onWebSocketOpen: (event: WebSocketOpenEvent) => void;
  onWebSocketMessage: (event: WebSocketMessageEvent) => void;
  onWebSocketClose: (event: WebSocketCloseEvent) => void;
  onWebSocketError: (event: WebSocketErrorEvent) => void;
};

export interface ServerModuleSubscription {
  remove(): void;
}

/** One IPv4 address of one of the TV's network interfaces that is up. */
export interface NetworkInterfaceAddress {
  /** Interface name, e.g. `eth0`, `wlan0`, `tun0`. */
  name: string;
  /** Dotted IPv4 address. */
  address: string;
  /** A point-to-point link: a VPN tunnel, not the LAN. */
  pointToPoint: boolean;
}

export interface CouchKitServerModule {
  /** Resolves with the bound port; rejects if the port cannot be bound. */
  startStaticServer(
    port: number,
    rootDir: string,
    host: string,
  ): Promise<number>;
  stopStaticServer(): Promise<void>;
  /** Resolves with the bound port; rejects if the port cannot be bound. */
  startWebSocketServer(
    port: number,
    path: string,
    maxMessageBytes: number,
    host: string,
  ): Promise<number>;
  stopWebSocketServer(): Promise<void>;
  /** `false` if the connection is gone or too far behind to take more. */
  send(connectionId: string, text: string): Promise<boolean>;
  /** Starts a closing handshake. `false` if there is no such connection. */
  close(connectionId: string, code: number, reason: string): Promise<boolean>;
  /** The IPv4 addresses of the interfaces that are up, loopback excluded. */
  getNetworkInterfaces(): Promise<NetworkInterfaceAddress[]>;
  addListener<EventName extends keyof ServerModuleEvents>(
    eventName: EventName,
    listener: ServerModuleEvents[EventName],
  ): ServerModuleSubscription;
}

/** The native server module, or `null` when it is not part of this build. */
export function getOptionalServerModule(): CouchKitServerModule | null {
  return requireOptionalNativeModule<CouchKitServerModule>("CouchKitServer");
}

/**
 * The native server module.
 *
 * @throws if it is not part of this build: on a platform other than Android,
 *   or in an app that was not rebuilt after `@couch-kit/host` was installed.
 */
export function getServerModule(): CouchKitServerModule {
  const nativeModule = getOptionalServerModule();
  if (!nativeModule) {
    throw new Error(
      "The Couch Kit native server is not available. It runs on Android " +
        "only, and the app must be rebuilt (npx expo prebuild, then a " +
        "native build) after @couch-kit/host is installed.",
    );
  }
  return nativeModule;
}
