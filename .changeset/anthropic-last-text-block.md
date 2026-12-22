---
"@langchain/anthropic": patch
"langchain": patch
---

fix(anthropic): parse structured output from the last text block, so text or stale JSON written before a server tool call is ignored, and stream `jsonSchema` structured output when Claude streams content blocks
