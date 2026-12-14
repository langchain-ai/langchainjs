---
"@langchain/xai": patch
---

Remove a dead `streamUsage` read from `ChatXAIResponses` streaming; it has no such option, so usage was always streamed and still is.
