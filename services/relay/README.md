# Couch Kit Relay Server

A small, **game-agnostic** WebSocket relay that lets a cross-network browser
**display** (which owns the game runtime) exchange messages with **phones** in a
star topology, keyed by room code. It never inspects game payloads — it only
tracks room membership and routes opaque `DATA` envelopes.

- **Zero runtime dependencies** — just [Bun](https://bun.sh).
- **One deployment serves every game** you build. It is not per-game.
- **You deploy it; the SDK never points here by default.** The relay `url` is
  required config in `@couch-kit/client`'s `createRelayTransport` and in the
  display host. No consumer of the SDK is routed through anyone else's relay.

## Run locally

```bash
bun run start        # listens on :8787 (PORT env to override)
bun run dev          # watch mode
bun test             # routing unit tests
```

`GET /healthz` returns `200 ok` for health probes.

## Abuse mitigation

The relay is a public endpoint, so it bounds the blast radius of a hostile
client without any external dependency (all limits are in-memory, per process,
matching the single-instance model). Defaults are generous for party-game scale:

| Limit                                   | Default | Env override                            | On breach                                                                         |
| --------------------------------------- | ------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| Messages / player / second              | 75      | _(code: `messagesPerWindow`)_           | `RATE_LIMITED` error, then socket closed (`1008`)                                 |
| Messages / host / second                | 1600    | _(code: `hostMessagesPerWindow`)_       | `RATE_LIMITED` error, then socket closed (`1008`) — which ends the room           |
| Player messages / room / second         | 1000    | _(code: `roomPlayerMessagesPerWindow`)_ | Messages past the budget are dropped, not forwarded; nobody is closed             |
| Host messages to an empty room / second | 20      | _(code: `hostIdleMessagesPerWindow`)_   | Not relayed; past the budget, `RATE_LIMITED` and the host is closed               |
| Joins / room / 10 seconds               | 40      | _(code: `joinsPerRoomWindow`)_          | `RATE_LIMITED` error, then that socket closed (`1008`)                            |
| Failed joins / IP / minute              | 10      | `MAX_FAILED_JOINS_PER_MINUTE`           | New connections from that address get `429` for a minute (Bun relay only)         |
| Concurrent rooms                        | 1000    | _(code: `maxRooms`)_                    | `SERVER_BUSY` error on `CREATE_ROOM`                                              |
| Players per room                        | 16      | _(code: `maxPlayersPerRoom`)_           | `ROOM_FULL` error on `JOIN_ROOM`                                                  |
| Concurrent connections / IP             | 50      | `MAX_CONNECTIONS_PER_IP`                | `429` on upgrade                                                                  |
| Message size                            | 256 KiB | _(code: `MAX_MESSAGE_BYTES`)_           | `MESSAGE_TOO_LARGE` error (frames over 512 KiB: socket closed by Bun with `1006`) |

How the message budgets fit together: the host answers each player message it
is handed at most once, so capping what the relay forwards to it (1000 a
second, all players together) caps its replies, and 1600 leaves it 600 a
second for its own broadcasts. A full room with every player at the runtime's
own limit (16 × 60) stays inside the 1000. A per-connection limit alone does
not do this: each new connection starts with a fresh allowance, so a client
that kept reconnecting could push the host over its budget, and a host over
budget is closed — ending the room. The join limit slows that cycling down.

Set `ALLOWED_ORIGINS` (comma-separated) to reject WebSocket upgrades from other
origins with `403`; unset (the default) allows any origin, since displays are
hosted at whatever URL each game happens to use. The rate/room/player limits are constructor options on
`RelayRooms` (see `DEFAULT_LIMITS`); the connection-per-IP cap and origin
allowlist are read from env in `server.ts`.

Behind a proxy or load balancer (Fly, Railway, App Service, …) every socket
appears to come from the proxy, so all clients would share one per-IP budget.
Set `TRUST_PROXY_HEADER` to the header that carries the client's address
(`Fly-Client-IP`, `X-Forwarded-For` — whose first entry is used, …). Set it only
when the relay is reachable solely through that proxy: a client that can reach
the relay directly can put any address in the header. Unset (the default), the
socket's peer address is used.

Room codes are minted by the relay (six characters from a 32-character
alphabet, drawn from the CSPRNG) when a display sends `CREATE_ROOM` without one;
a display may still name its own code, which is then only as unguessable as it
chose. The code is the only credential a phone needs, so the per-connection
rate limit plus per-IP cap are what throttle brute-force `JOIN_ROOM` scanning.
Auth tokens remain future work.

A room ends when its host leaves, and the relay closes every phone in it with
code `4001` (`HOST_LEFT`), so no phone is left connected to a room that no
longer exists. A host that closes its socket leaves at once.

A host whose socket dies without a close frame (code `1006` — a network drop)
gets 30 seconds (`hostResumeGraceMs`) to come back. `ROOM_CREATED` carries a
128-bit `resumeToken`, sent only to the host; a connection that sends
`CREATE_ROOM` with the room's code and that token takes the room back and is
answered `ROOM_RESUMED` with the phones now in it. Phones stay connected
throughout, and what they send meanwhile is held (up to 256 messages / 1 MiB)
and delivered after `ROOM_RESUMED`. A wrong token and a room that has ended
both get `ROOM_NOT_FOUND`. If the relay still thinks the old host connection
is alive, the resuming one replaces it, closing it with `4002`.

The Worker persists each room's resume state in Durable Object storage and
sets an alarm for its expiry, so a room survives hibernation; while its host
is away it also keeps a timer pending, which holds the object in memory so
held messages are not lost to hibernation.

## Protocol (summary)

Phones (and a display resuming its room) connect to **`wss://<host>/r/<ROOM>`**;
a display opening a new room connects to **`wss://<host>/new`** and lets the
relay pick the code. Both then speak JSON; `data` is an opaque Couch Kit message
string. The room appears in both the URL and the handshake because a per-room
relay (the Durable Object one) has to route the socket before reading any frame
— this server ignores the path, so both work.

The Worker also refuses a `CREATE_ROOM` or `JOIN_ROOM` naming a code other than
the one in the URL (`MALFORMED` / `ROOM_NOT_FOUND`, then a `1008` close). This
server, which has no per-room address, cannot check that.

**Room codes are case-insensitive.** They get read off a TV and retyped or
re-scanned, so `ab12` and `AB12` are the same room; `RelayRooms` canonicalises
them in one place.

| From    | Message                                     | Effect                                                                                                                      |
| ------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| display | `{type:"CREATE_ROOM"}`                      | creates a room under a code the relay mints → `ROOM_CREATED` (with `roomId`, `resumeToken`)                                 |
| display | `{type:"CREATE_ROOM", roomId}`              | creates a room under a code of its choosing → `ROOM_CREATED` (with `resumeToken`)                                           |
| display | `{type:"CREATE_ROOM", roomId, resumeToken}` | takes the room back → `ROOM_RESUMED` (with `peers`) + held phone `DATA`                                                     |
| phone   | `{type:"JOIN_ROOM", roomId}`                | joins → `ROOM_JOINED` + host `PEER_JOINED`                                                                                  |
| phone   | `{type:"DATA", roomId, data}`               | → host as `{...,from:<peerId>}`                                                                                             |
| display | `{type:"DATA", roomId, to, data}`           | → that player (unicast)                                                                                                     |
| display | `{type:"DATA", roomId, data}`               | → all players (broadcast)                                                                                                   |
| display | `{type:"DATA_MULTI", payloads}`             | `payloads` maps peer id → data; each player gets its own `DATA` (one frame for per-player views); unknown peers are skipped |

Message constants mirror `@couch-kit/client`'s `relay-protocol.ts`; they are
duplicated in `src/rooms.ts` to keep this service self-contained.

## Which relay should I run?

For a hosted, cross-network relay, prefer **[`../relay-worker`](../relay-worker)**
— Cloudflare Workers + Durable Objects, one object per room. That is what Couch
Kit itself runs. It has no single-replica ceiling, keeps each room's resume
state across a deploy (a deploy drops sockets, and displays resume within the
30-second grace window), and hibernates when idle.

This Bun server remains the **reference implementation and the self-host / LAN
option**: one process, zero dependencies, easy to read and to run anywhere.

## Self-hosting this server

```bash
docker build -t couch-kit-relay .
docker run -p 8787:8787 couch-kit-relay
```

Notes:

- **Run exactly one instance.** Rooms live in memory, so the process must stay
  warm (no scale-to-zero) and must not be replicated — multiple replicas would
  split rooms across processes. A backplane is future work; the Durable Object
  relay sidesteps this entirely by giving each room its own object.
- Ensure your ingress passes WebSocket upgrades through.
- Point your display + phones at `wss://<host>` via the relay `url`.

Any container host works (Fly, Railway, App Service for Containers, …).
