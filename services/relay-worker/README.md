# Couch Kit relay — Cloudflare Workers + Durable Objects

The game-agnostic relay, with **one Durable Object per room**.

It shares its routing core (`../relay/src/rooms.ts`) with the Bun reference
server, so both speak an identical wire protocol. This deployment differs only
in how rooms are hosted:

|           | Bun relay (`../relay`)                | This Worker                                                                                   |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| Rooms     | all in one process                    | one Durable Object each                                                                       |
| Replicas  | exactly 1, forever                    | not a concept                                                                                 |
| Deploy    | restarts the process, ends every room | drops sockets; rooms keep their resume state and displays resume within the 30 s grace window |
| Idle cost | a container sitting there             | none — objects hibernate                                                                      |

Hibernation is safe here because the relay holds no game state: the browser
display owns the game. A room object only knows who is in it, and that is
rebuilt from the sockets themselves on wake (`RelayRooms.restore`).

## Room addressing

Clients connect to `wss://<host>/r/<ROOM>`. The room has to be in the URL
because a Durable Object must be addressed _before_ any frame is read — the
`CREATE_ROOM` / `JOIN_ROOM` handshake still follows, unchanged, so the Bun relay
(which ignores the path) accepts the same clients. A `CREATE_ROOM` or
`JOIN_ROOM` that names a different code than the URL is refused and the socket
closed (`1008`).

A display opening a new room connects to `wss://<host>/new` and sends
`CREATE_ROOM` with no code. The router picks a candidate code and offers it to
the object that would own it; an object already hosting a room refuses (`409`)
and the router tries another, up to five times. The display learns its code from
`ROOM_CREATED`.

## Limits

On top of the shared core's limits (see `../relay/README.md`):

| Limit                            | Default                                            | On breach                                    |
| -------------------------------- | -------------------------------------------------- | -------------------------------------------- |
| New connections / IP / minute    | 60 (`ratelimits` in `wrangler.jsonc`)              | `429` on upgrade                             |
| New rooms (`/new`) / IP / minute | 6 (`MINT_LIMITER` in `wrangler.jsonc`)             | `429` on upgrade                             |
| Sockets per room                 | 33 (16 players + display + slack for dead sockets) | `503` on upgrade                             |
| Time to create or join           | 10 s                                               | Closed (`1008`) when the next socket arrives |

Both rate limits key an IPv6 address by its /64, since one subscriber holds
the whole prefix. The connection limit bounds the rate, not how many sockets
stay open — that is what the per-room cap is for. A socket that connects and
then neither creates nor joins the room is closed once it is 10 seconds old, as
the next socket arrives, so idle sockets cannot hold a room's capacity against
its phones or its display resuming. A room whose display was still connected when the
runtime restarted is cleaned up by a backstop alarm (12 h), which starts its
grace period; otherwise nothing would ever wake it, and its code would stay
taken.

Room codes are case-insensitive; `RelayRooms` canonicalises them.

## Local development

No Cloudflare account needed — `wrangler dev` runs the real runtime locally:

```bash
bun install
bunx wrangler dev --local    # http://localhost:8787
```

## Tests

```bash
bun test
```

The routing rules are tested with the shared core, in `../relay/tests`. The
tests here cover what only this deployment has — the router, one Durable Object
per room, the per-room limits, resuming a room, and what a room leaves in
storage — by starting
`wrangler dev --local` and talking to it over real WebSockets. They restart it
partway through, because losing memory is the only way to see what was really
persisted.

## Deployment

Deploys run through **Workers Builds**, Cloudflare's native Git integration:
Cloudflare watches the repository and builds on push, authenticating through its
GitHub App. There is **no API token and no deploy secret in GitHub** — nothing
long-lived to leak or rotate, and no credential in CI at all.

CI still gates quality: the `relay` job in `.github/workflows/ci.yml` runs the
routing-core tests, typechecks both relays (and their tests), and runs the
Worker's own tests on every PR.

### One-time setup

In the Cloudflare dashboard, under **Workers & Pages → couch-kit-relay →
Settings → Build**:

1. **Connect** the `faluciano/react-native-couch-kit` repository (authorizes the
   Cloudflare GitHub App).
2. Set **root directory** to `services/relay-worker`.
3. Set the production **branch** to `main`.
4. Leave the build and deploy commands at their defaults (`bun run build` and
   `bunx wrangler deploy`). `build` is wired to `tsc --noEmit`, so a type error
   fails the build before anything deploys.

Cloudflare's build image picks the package manager from the lockfile, and this
package ships a `bun.lock` — the same toolchain as the rest of the repo. If a
build ever reports `bun: not found`, the image failed to detect it; `npm` works
as a fallback.

After that, every push to `main` that touches this Worker deploys itself, and
pull requests get build status reported back on the PR.

Manual deploy, if you ever need one (requires `wrangler login`):

```bash
bunx wrangler deploy
```
