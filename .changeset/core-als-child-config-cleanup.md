---
"@langchain/core": patch
---

fix(core): release `lc:child_config` from `AsyncLocalStorage` `RunTree` store when `runWithConfig` completes to prevent Keep-Alive socket memory retention
