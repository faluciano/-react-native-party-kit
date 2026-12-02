---
"@couch-kit/runtime": minor
"@couch-kit/core": minor
---

**Runtime performance:**

- With `project`, a player's view is only sent when it differs from the one that player already has. A change to one player's hand used to re-send every player's view: at 16 players and 100 KB of state that was 16 messages and about 1.6 MB per change, and is now 1 message and about 100 KB. A joining player is no longer sent the view from its `WELCOME` a second time. `resendState()` and a new transport still send every view.
- New `shareStructure(previous, next)` in `@couch-kit/core`: returns a value equal to `next` that reuses every deeply-equal subtree of `previous`. The client uses it for incoming state.
