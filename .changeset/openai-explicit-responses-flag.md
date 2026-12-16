---
"@langchain/openai": minor
---

An explicit `useResponsesApi` on `ChatOpenAI` now wins over model-name routing, matching Python's `use_responses_api`. Leaving it unset keeps the current routing.

Behavior change: `useResponsesApi: false` now keeps every model on Chat Completions, including models that previously routed to the Responses API by name (`gpt-5.6*`, Codex models, `gpt-5.x-pro`). This lets OpenAI-compatible servers that only serve `/chat/completions` use those model names. If you pass `false` with a Responses-only model on OpenAI's API, remove it or leave it unset. Built-in or custom tools and Responses-only kwargs still use the Responses API.
