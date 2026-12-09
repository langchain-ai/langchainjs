---
"@langchain/openai": patch
---

feat(openai): require a finish signal by default on OpenAI's own API

`ChatOpenAI` now throws a retryable `IncompleteStreamError` when a stream from OpenAI's own API ends without a finish reason, instead of returning the partial reply as complete. It stays off with a custom base URL and for Azure. Set `requireFinishSignal: false` to turn it off.
