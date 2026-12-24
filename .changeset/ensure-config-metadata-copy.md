---
"@langchain/core": patch
---

`ensureConfig` no longer writes `model` and `timeoutMs` into the caller's `metadata` object; it adds them to a copy
