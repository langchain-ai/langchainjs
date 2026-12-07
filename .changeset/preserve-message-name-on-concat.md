---
"@langchain/core": patch
---

fix(core): keep a message name when chunks are concatenated

`AIMessageChunk`, `HumanMessageChunk`, `SystemMessageChunk`, `ToolMessageChunk`, `ChatMessageChunk`, and `FunctionMessageChunk` dropped `name` while merging streamed chunks. The same field is now kept, including when `mergeMessageRuns` or stream aggregation folds those chunks.
