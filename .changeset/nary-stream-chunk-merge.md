---
"@langchain/core": patch
---

perf(core): merge a streamed chat response's chunks without copying the whole aggregate on every chunk, so a response with many parallel tool calls no longer blocks the event loop for time that grows with the square of their number
