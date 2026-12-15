---
"@langchain/openai": major
---

`ChatOpenAI` now defaults to the Responses API for every model outside a frozen list of legacy Chat Completions models, so new OpenAI models (e.g. `gpt-6-luna`, `gpt-6.1-sol`, `gpt-6.1-terra`) no longer need a release to route correctly.

Breaking changes:

- GPT-5 through GPT-5.5 (`gpt-5`, `gpt-5-mini`, `gpt-5.1`, `gpt-5.4`, `gpt-5.5`, ...) now default to the Responses API instead of Chat Completions.
- Unknown and custom model names (OpenAI-compatible servers, proxies, deployment aliases) now default to the Responses API. Pass `useResponsesApi: false` to keep Chat Completions.
- Models that move to the Responses API now have their responses stored by OpenAI by default. `ChatOpenAI` sends `store: false` only when `zdrEnabled` is set, and the Responses API defaults `store` to `true`, while Chat Completions does not store by default. Set `zdrEnabled: true` or `modelKwargs: { store: false }` to opt out, or pass `useResponsesApi: false`.
- For those models, `AIMessage.content` is now an array of content blocks instead of a string. Code that treats `content` as a string (concatenation, `JSON.parse(res.content)`, equality checks) should read `res.text` instead, or pass `useResponsesApi: false`.

GPT-3.5, GPT-4, GPT-4o, GPT-4.1, GPT-4.5, the o-series, chat-latest snapshots, audio and search models, their date snapshots, and `ft:` models built on them still default to Chat Completions.
