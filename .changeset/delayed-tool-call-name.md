---
"@langchain/core": patch
---

fix(core): keep tool names supplied after the first chunk

When constructing an `AIMessageChunk` from multiple tool call deltas, keep the first non-empty name for each call even if its first delta only includes the ID or arguments.
