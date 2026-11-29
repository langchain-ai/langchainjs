---
"@langchain/openai": patch
---

Responses API function tools no longer serialize `strict: null` when no strict option is configured; `strict` is left out in that case, and a tool-level `function.strict` is preserved unless a global strict override is supplied. Chat Completions behavior is unchanged.
