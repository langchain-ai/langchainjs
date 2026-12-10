---
"@langchain/anthropic": patch
---

feat(anthropic): require a finish signal by default on Anthropic's own API

`ChatAnthropic` now throws a retryable `IncompleteStreamError` when a stream from Anthropic's own API ends without a stop reason, instead of returning the partial reply as complete. It stays off with a custom base URL or client. Set `requireFinishSignal: false` to turn it off.
