/**
 * Framework-agnostic entry point (`@couch-kit/client/core`).
 *
 * Exports {@link GameClient} and all non-React transport, relay, connection,
 * and time-sync utilities with zero React dependency.
 */
export { ErrorCodes, type ErrorCode } from "@couch-kit/core";
export * from "./game-client";
export * from "./connection";
export * from "./transport";
export * from "./relay-protocol";
export * from "./relay-transport";
export * from "./relay-room-core";
export * from "./auto-transport";
export * from "./time-sync-core";
