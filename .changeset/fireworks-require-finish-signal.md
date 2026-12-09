---
"@langchain/fireworks": patch
---

feat(fireworks): require a finish signal by default

`ChatFireworks` now throws a retryable `IncompleteStreamError` when a stream ends without a finish reason, instead of returning the partial reply as complete. Set `requireFinishSignal: false` to turn it off.
