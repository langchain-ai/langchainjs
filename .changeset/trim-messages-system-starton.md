---
"@langchain/core": patch
---

Keep the preserved system message when `trimMessages` uses `strategy: "last"`, `includeSystem: true`, and `startOn`, but no later message matches `startOn`. Previously this returned `[undefined]`.
