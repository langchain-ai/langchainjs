---
"@langchain/openai": patch
---

`ChatOpenAIResponses` and `ChatOpenAICompletions` now combine streamed chunks in linear time when `invoke()` runs on a model built with `streaming: true`. Responses with many parallel tool calls no longer block the event loop. Completions keeps one aggregator per completion index when `n > 1`. The returned message is unchanged.
