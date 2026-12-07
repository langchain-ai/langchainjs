---
"@langchain/core": patch
---

feat(core): describe supported reasoning-effort levels in model profiles

`ModelProfile` gains `reasoningEffortLevels` and `reasoningEffortDefault`, so chat models can tell which reasoning-effort levels a model accepts and which one it uses by default.
