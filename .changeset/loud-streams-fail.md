---
"@langchain/xai": patch
---

Throw when a `ChatXAIResponses` stream reports an `error` or `response.failed` event instead of returning the partial text as a finished message, and keep `status`, `incomplete_details` and usage when a streamed response is incomplete.
