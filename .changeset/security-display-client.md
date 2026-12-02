---
"@couch-kit/display": patch
"@couch-kit/client": patch
---

**Security:** oversized broadcasts and full games are handled instead of failing silently.

- `@couch-kit/display`: a broadcast larger than the relay's 256 KiB frame limit is no longer sent only to be dropped. The display first retries without the echoed player actions; if the state itself is too large, it reports one `RelayError` (`MESSAGE_TOO_LARGE`) through `onError` and says what to do about it.
- `@couch-kit/client`: a `ROOM_FULL` error from the host is final. The client closes instead of retrying, and `disconnectReason` is `"ROOM_FULL"`.
