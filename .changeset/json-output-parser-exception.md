---
"@langchain/core": patch
---

`JsonOutputParser` throws an `OutputParserException` instead of a raw `SyntaxError` when the output is not valid JSON
