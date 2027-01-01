---
"@langchain/xai": patch
---

Throw when xAI reports that a `ChatXAIResponses` reply failed, streamed or not, instead of returning the partial or empty text as a finished message, and keep `status`, `incomplete_details` and usage when a streamed response is incomplete.
