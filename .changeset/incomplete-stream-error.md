---
"@langchain/core": patch
---

feat(core): throw `IncompleteStreamError` when a stream ends without a finish signal

Chat models can now throw a retryable `IncompleteStreamError` when a streamed response ends without a finish reason, instead of returning the partial message as complete. Turn it on with `requireFinishSignal: true`; integrations will enable it by default where their APIs always send a finish reason.
