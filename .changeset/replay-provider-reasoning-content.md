---
"@langchain/core": patch
"@langchain/openai": patch
"@langchain/deepseek": patch
"@langchain/fireworks": patch
---

Preserve and replay `reasoning_content` in DeepSeek and Fireworks tool loops across `invoke()`, `stream()`, and `streamEvents()`. Replay excludes reasoning tagged with another provider and stays disabled for OpenAI.
