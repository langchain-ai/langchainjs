---
"@langchain/core": patch
---

fix(core): throw `OutputParserException` from `JsonOutputParser` on invalid JSON instead of a raw `SyntaxError`
