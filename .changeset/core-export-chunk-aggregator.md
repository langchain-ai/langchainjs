---
"@langchain/core": patch
---

Export `ChatGenerationChunkAggregator` from `@langchain/core/language_models/chat_models`. A provider whose `_generate` uses its own `_streamResponseChunks` can now combine the chunks in linear time. Folding them with `concat` takes time that grows with the square of the number of parallel tool calls.
