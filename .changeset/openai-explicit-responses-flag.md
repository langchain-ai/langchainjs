---
"@langchain/openai": patch
---

`ChatOpenAI` now honors an explicit `useResponsesApi: false` over model-name routing, so models that default to the Responses API (such as `gpt-5.6` and Codex models) can be kept on Chat Completions, e.g. for OpenAI-compatible servers that only serve `/chat/completions`. Built-in or custom tools and Responses-only kwargs still use the Responses API. Leaving `useResponsesApi` unset keeps the current routing.
