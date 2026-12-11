---
"@langchain/anthropic": patch
---

Report `model_provider` in `responseMetadata` on messages assembled from `streamEvents()`, so thinking blocks and server tool blocks survive when the message is sent back to `ChatAnthropic`.
