---
"@couch-kit/client": minor
"@couch-kit/display": minor
---

**Runtime performance:**

- Reconnection delays are now spread at random below their backoff ceiling ("full jitter"). Before, every phone in a room retried at exactly 1, 3, 7, 15 and 25 seconds after the host went away, so they all hit the host, or the relay's per-address connection limit, in the same instant.
- **`maxRetries` now counts only the exponential attempts.** After them the client used to give up until the page was hidden and shown again, which stranded every phone when a TV app took more than about 25 seconds to come back. It now keeps trying about once per `maxDelay` for as long as the page is visible. A hidden page stops, and reconnects when shown. Final closes (a wrong room code, a full game) are still never retried. Pass the new `keepRetrying: false` for the old behaviour.
- New `random` option (default `Math.random`) for the delays, and `computeBackoffDelay` takes an optional random source; without one it returns the ceiling as before. New `computeSteadyRetryDelay`.
- An update from the host now reuses the parts of the previous state that did not change, so `useMemo` and `React.memo` keyed on a slice of state hold. An update that changes nothing no longer changes `state` at all, and with no local reducer it causes no render.
- `useDebugPanel` no longer renders twice for every state update.
- `RelayDisplayHost`: reconnect waits are spread between half of the backoff ceiling and all of it, and can be tuned with the new `reconnect` option. Per-player views that do not fit one relay frame are packed into as few `DATA_MULTI` frames as will hold them, instead of one frame per player, and each view is serialized once instead of three times.
