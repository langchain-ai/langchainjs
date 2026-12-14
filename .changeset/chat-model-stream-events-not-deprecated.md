---
"@langchain/core": patch
"langchain": patch
---

Content-block `streamEvents()` on chat models is no longer marked deprecated, and `streamV2` points to it again. The agent's `streamEvents(..., { version: "v3" })` stays deprecated.
