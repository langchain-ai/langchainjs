---
"@langchain/core": patch
---

fix(core): include FunctionMessage in getBufferString

`getBufferString` threw `Got unsupported message type: function` for a
`FunctionMessage`. Summarization and memory formatting that call it then
failed on histories that still contain function results. Function messages
are rendered as `Function: <name>, <content>`.
