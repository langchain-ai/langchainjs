---
"@langchain/core": patch
---

feat(core): add `AIMessage.normalizedFinishReason`, which uses the integration's `normalized_finish_reason` or derives it from the provider's raw finish reason through the block translators; `message-finish` events derive it the same way when the integration set none
