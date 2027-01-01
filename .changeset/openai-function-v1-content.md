---
"@langchain/openai": patch
---

fix(openai): send FunctionMessage text for v1 content blocks

The Chat Completions v1 converter joined function-message content blocks
with `Array.join`, which stringified each block as `"[object Object]"`.
Function messages with `output_version: "v1"` or `contentBlocks` now send
the concatenated text, matching the legacy string-content path.
