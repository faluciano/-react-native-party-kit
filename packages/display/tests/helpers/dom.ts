/**
 * Registers a DOM for the React hook/provider tests only.
 *
 * Imported first for its side effect so DOM globals exist before
 * `@testing-library/react` is evaluated. Call {@link registerDom} in
 * `beforeAll` and {@link unregisterDom} in `afterAll` so the non-React suites
 * in this package see a clean process.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";

export function registerDom(): void {
  if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register();
}

registerDom();

export function unregisterDom(): void {
  if (GlobalRegistrator.isRegistered) GlobalRegistrator.unregister();
}
