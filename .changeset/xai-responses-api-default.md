---
"@langchain/xai": minor
"langchain": patch
---

feat(xai): use the Responses API by default in `ChatXAI`, deprecate Chat Completions and add the `ChatGrok` alias

`ChatXAI` now sends requests to the xAI Responses API (`/v1/responses`). Invoking, streaming, tool calling, structured output, `reasoning` / `reasoningEffort` and server-side tools such as `tools.xaiWebSearch()` all go through it. On this API `content` is a list of content blocks, so read the reply text from `.text`.

Chat Completions (`/v1/chat/completions`) is deprecated and will be removed in a future release. `useResponsesApi: false` keeps a model on it, unchanged, and logs a deprecation warning once per process.

`@langchain/xai` also exports `ChatGrok` as an alias of `ChatXAI`, with the `ChatGrokInput` and `ChatGrokCallOptions` types, and `initChatModel` accepts `grok` as an alias of the `xai` provider: `initChatModel("grok:grok-4.5")`.

`ChatXAI`, `ChatGrok` and `ChatXAIResponses` read the `GROK_API_KEY` environment variable when no `apiKey` is passed and `XAI_API_KEY` is not set.
