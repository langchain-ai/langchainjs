---
"@langchain/cohere": patch
---

Return Cohere tool calls as valid `tool_calls` from `.stream()` and streaming `invoke()`, where they used to land in `invalid_tool_calls` with `args: "[object Object]"`, or were dropped when `streamUsage` was `false`. `streamUsage` now only controls whether the last chunk carries `usage_metadata`.
