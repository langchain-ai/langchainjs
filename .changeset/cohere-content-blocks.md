---
"@langchain/cohere": patch
---

fix(cohere): send text from content-block messages

`ChatCohere` called `content.toString()` on the current user message, so
text content blocks were sent as `[object Object]`. History messages with
the same content threw. Text blocks are now joined into the Cohere
`message` string. Non-text blocks are still rejected.
