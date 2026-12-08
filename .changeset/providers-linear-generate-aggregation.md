---
"@langchain/core": patch
"@langchain/openai": patch
"@langchain/anthropic": patch
---

Aggregate a streamed response in linear time when `invoke()` runs on a model built with `streaming: true`. `ChatOpenAIResponses`, `ChatOpenAICompletions` and `ChatAnthropic` folded their own stream in `_generate` with `concat`, which takes time that grows with the square of the number of parallel tool calls; they now use `ChatGenerationChunkAggregator`, which `@langchain/core/language_models/chat_models` now exports for providers that aggregate their own stream.
