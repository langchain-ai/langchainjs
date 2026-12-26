---
"@langchain/core": patch
---

fix(core): parse XML from content-block messages

`XMLOutputParser.invoke()` JSON-serialized content-block arrays, so a
message whose text was valid XML failed with `Text data outside of root
node`. The parser now reads `message.text`, matching `JsonOutputParser`.
Reasoning blocks are ignored.
