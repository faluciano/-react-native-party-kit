---
"@couch-kit/runtime": minor
"@couch-kit/core": patch
---

**Security:** limits that stop one player from breaking the game for everyone.

- New `maxPlayers` config (default 32). A JOIN from a new player beyond it is refused with the new `ROOM_FULL` error code (`ErrorCodes.ROOM_FULL` in `@couch-kit/core`); a player already in the game always gets back in. Disconnected players still inside their `disconnectTimeout` count. Before, anyone who could reach the host could add players without end, each one part of every broadcast.
- Avatars are capped at 256 UTF-8 bytes (`MAX_PLAYER_AVATAR_BYTES`), down from 16,384 characters, and control characters are stripped from names and avatars. An avatar is for an emoji, an icon name or a short URL: three large avatars were enough to push every state update past a relay's frame limit. Data-URI avatars no longer fit and are dropped. `MAX_PLAYER_AVATAR_LENGTH` remains as a deprecated alias.
- The player actions echoed in a `STATE_UPDATE` are bounded: an action over 2 KB of JSON is applied but not echoed, and at most 16 KB is echoed per update. A padded action could otherwise make the update that carried it too large to deliver.
- A PING `id` is capped at 64 characters; it is echoed back in the PONG.
- With `debug: true`, a JOIN's session secret is no longer written to the log.
