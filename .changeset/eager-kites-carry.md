---
"@langchain/anthropic": patch
---

Report context management edits when streaming: `.stream()` now sets `response_metadata.context_management` and `streamEvents()` emits its `context_management` provider event. Both looked for the field inside the `message_delta` event's `delta`, where the API never sends it.
