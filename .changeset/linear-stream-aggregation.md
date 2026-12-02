---
"@langchain/core": patch
---

perf(core): aggregate a streamed chat response in linear time, so a response with many parallel tool calls no longer takes time that grows with the square of their number
