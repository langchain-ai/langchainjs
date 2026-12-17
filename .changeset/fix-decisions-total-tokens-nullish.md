---
"@langchain/core": patch
---

fix(decisions): use `??` for `total_tokens` fallback so a reported value of `0` is preserved instead of replaced by the input+output sum
