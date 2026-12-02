# @couch-kit/runtime

Transport-neutral authoritative game runtime for Couch Kit hosts.

The runtime owns canonical game state, player sessions, action authorization,
rate limiting, and throttled state broadcasts. Platform packages provide the
connection transport: the React Native WebSocket host (`@couch-kit/host`) and
the browser relay display (`@couch-kit/display`).

Most applications should use `@couch-kit/host` rather than constructing the
runtime directly.

## Exports

- `GameHostRuntime`: the runtime itself. `getState`, `subscribe`,
  `subscribeActions`, `dispatch`, `handleConnection` / `handleMessage` /
  `handleDisconnect` (what a transport calls), `setTransport`, `updateConfig`,
  `resendState`, `stop`.
- `GameHostRuntimeConfig`: `reducer`, `initialState`, `project`,
  `authorizeAction`, `stateThrottleMs`, `disconnectTimeout`, `debug`, and the
  callbacks `onPlayerJoined`, `onPlayerLeft`, `onPlayerAssetsLoaded`, `onError`.
- `GameRuntimeTransport`, `AddressedMessage`: the interface a transport
  implements (`send`, `broadcast`, optional `sendMany`).
- `isActionRejection`, `ActionRejection`: the `{ reject }` result of
  `authorizeAction`.
- Building blocks, exported for transports and tests rather than for games:
  `HostSessionManager`, `ActionRateLimiter`, `BroadcastScheduler`,
  `isValidClientMessage`, `sanitizePlayerName`, `sanitizePlayerAvatar`.

## Hidden information and player actions

Both hosts (`GameHostProvider` in `@couch-kit/host`, `RelayDisplayHost` in
`@couch-kit/display`) take the runtime's config, so these options work the same
on either.

### `project(state, playerId)`

Narrows the state to what one player may see. With it, each player receives
only their own view, so hidden hands never reach other devices. Without it,
every player receives the whole state. Use it for any game with hidden
information, on **both** hosts.

### `authorizeAction(action, playerId, state)`

The game's rule for which player actions the host accepts. It runs for every
action a player sends (never for the host's own `dispatch`), after the
runtime's own checks. The action already carries the sender's `playerId`.

Return the action to apply, the same one or a rewritten copy, or
`{ reject: reason }` to refuse it. The reason is sent to that player.

```ts
const config = {
  initialState,
  reducer,
  project: createPlayerView,
  authorizeAction: (action, playerId, state) => {
    if (HOST_ONLY.has(action.type))
      return { reject: "Only the TV can do that" };
    if (action.type === "GAME_ACTION") {
      // Never trust a player ID inside the payload.
      return { ...action, payload: { ...action.payload, playerId } };
    }
    return action;
  },
};
```

It fails closed. If the hook throws, or returns something that is neither an
action nor a rejection, the action is refused and the error goes to `onError`.
The returned action is re-stamped with the sender's `playerId`, and may not be
an internal action type.

### Action results

A client that sends an `ACTION` with an `id` (`sendActionWithResult` in
`@couch-kit/client`) gets an `ACTION_RESULT { id, ok, code?, message? }` back:
`ok: true` once the action is applied, or a refusal with an `ErrorCodes` code.
That code is `FORBIDDEN_ACTION` from `authorizeAction`, or `ACTION_FAILED` when
the reducer threw. Actions sent without an `id` behave as before: silence on
success, `ERROR` on refusal.

## Performance

What one state change costs, and how to keep it small:

- **Without `project`**, the state is serialized once per broadcast, whatever
  the number of players, and every player receives all of it.
- **With `project`**, each player's view is serialized separately. A view that
  comes out the same as the one that player already has is not sent again, so
  a change to one player's hand costs one message, not one per player. Keep
  what differs between players small and the shared part stable.
- **Broadcasts are throttled** to one per `stateThrottleMs` (33 ms on the LAN
  host, 50 ms on the relay display); every change inside a window travels in
  one update. Each update is a full snapshot, not a diff.
- **Keep clocks out of state.** A countdown stored in state changes it every
  tick, and every tick is a full snapshot to every player. Store the deadline
  (a timestamp) once, and let each controller count down against
  `getServerTime()` from `useGameClient`.
- **On the relay, one frame holds at most 256 KiB.** Views that do not fit one
  frame are packed into as few as will hold them; a single view larger than
  that cannot be delivered at all and is reported through `onError`. `project`
  is the way to send each player less.
- **On the phone**, an update reuses the parts of the previous state that did
  not change, so `useMemo` and `React.memo` keyed on a slice of state hold, and
  an update that changes nothing causes no render.

## Lifecycle callbacks

`onPlayerJoined(playerId, name)`, `onPlayerLeft(playerId)` and
`onPlayerAssetsLoaded(playerId)` report player events outside of state. The
last fires when a joined controller sends `ASSETS_LOADED` (after its
`usePreload` finishes), and again after each reconnect, so treat it as "this
player is ready" rather than a one-off. Errors thrown by any callback are
contained and reported through `onError`.
