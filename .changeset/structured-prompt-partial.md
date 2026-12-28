---
"@langchain/core": patch
---

fix(core): return a `StructuredPrompt` from `StructuredPrompt.partial()`, so the schema is still applied when piping to a model
