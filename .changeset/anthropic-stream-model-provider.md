---
"@langchain/anthropic": patch
---

fix(anthropic): mark streamed messages with `model_provider` in response metadata, so reasoning and server tool blocks are sent back to Anthropic on later turns
