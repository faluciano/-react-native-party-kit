---
"@couch-kit/host": minor
---

**Security:** the TV's game socket now checks who is connecting.

- A WebSocket upgrade whose `Origin` is a public website (or the opaque `null` origin) is closed with 1008. Browsers let any page open a socket to any address, so a website a guest had open could join the game on the TV and read its state. Still allowed: clients that send no `Origin` (apps, bots, `couch-kit simulate`), and pages served from the local network — the TV's own controller, or a dev server on a laptop. List anything else in the new `allowedOrigins` config. `isAllowedOrigin` is exported.
- At most `maxConnections` sockets are held at once (new config, default 64); one more is closed with 1013.
