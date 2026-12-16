---
"@langchain/anthropic": patch
---

`ChatAnthropic` now combines streamed chunks in linear time when `invoke()` runs on a model built with `streaming: true`. Responses with many parallel tool calls no longer block the event loop. The abort and incomplete-stream checks after the stream are unchanged.
