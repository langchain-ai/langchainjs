---
"@langchain/xai": patch
---

fix(xai): default `ChatXAI` and `ChatXAIResponses` to `grok-4.7`

The previous defaults, `grok-3-fast` and `grok-3`, are retired and no longer have model profiles. Pass `model` explicitly to keep using a different model.
