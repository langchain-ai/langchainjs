---
"@langchain/core": patch
---

Prevent `.withRetry().batch()` from repeating successful operations that return `undefined` when another input fails.
