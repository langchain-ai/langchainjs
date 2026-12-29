---
"langchain": patch
---

Middleware lifecycle hooks now save only the fields they return. Before, a hook that returned any update also wrote the rest of the state again. That ran each field's reducer a second time, so appended lists doubled, and it saved the whole message list every time.

Two behavior changes follow:

- `streamMode: "updates"` shows only what the hook returned.
- A field that a hook assigns on `state` is no longer saved unless the hook returns it.
