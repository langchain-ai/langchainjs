---
"@langchain/google-genai": patch
---

`ChatGoogleGenerativeAI` now combines streamed chunks in linear time when `invoke()` runs on a model built with `streaming: true`, keeping one result per candidate. Responses with many parallel tool calls no longer block the event loop. The returned messages are unchanged.
