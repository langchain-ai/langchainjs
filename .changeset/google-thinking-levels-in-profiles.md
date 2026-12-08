---
"@langchain/google": patch
---

feat(google): read supported thinking levels from model profiles

`ChatGoogle` now reads `reasoningEffortLevels` from the model profile to decide whether a model accepts the `minimal` and `xhigh` thinking levels, instead of two hardcoded model lists. Profiles for Gemini 3 and 4 models carry these fields.
