---
"@langchain/anthropic": minor
---

feat(anthropic): accept `maxTokens` as a call option

`ChatAnthropic` now sends a `maxTokens` passed to `invoke`, `stream`, `withConfig`, or `bindTools` as the request's `max_tokens`, in place of the value set on the model. A call that leaves it unset sends the model's value, as before. With extended thinking, the call's `maxTokens` must still exceed `thinking.budget_tokens`.
