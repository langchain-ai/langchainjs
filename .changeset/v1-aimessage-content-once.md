---
"@langchain/core": patch
---

Serialize a v1 `AIMessage` built from `content` with its content once. `toJSON()` and `toDict()` wrote it under both `content` and `content_blocks`.
