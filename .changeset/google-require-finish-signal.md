---
"@langchain/google": patch
---

fix(google): raise `IncompleteStreamError` when a Gemini stream ends without a finish signal

Streams from Google's own API (Gemini API, Vertex AI, or through the LangSmith gateway) that end without a `finishReason` or a terminal Interactions status now throw `IncompleteStreamError`, which is retryable. A custom `endpoint` leaves the check off; set `requireFinishSignal` to override either way. An Interactions stream that stops while still `in_progress` no longer counts as finished.
