---
"@langchain/openai": patch
---

feat(openai): accept `maxTokens` as a call option

`ChatOpenAI` now sends a `maxTokens` passed to `invoke`, `stream`, `withConfig`, or `bindTools` in place of the value set on the model, as `max_output_tokens` on the Responses API and as `max_tokens` or `max_completion_tokens` on Chat Completions. A call that leaves it unset sends the model's value, as before.
