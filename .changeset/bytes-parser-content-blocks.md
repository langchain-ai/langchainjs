---
"@langchain/core": patch
---

fix(core): encode BytesOutputParser text from content-block messages

`BytesOutputParser` JSON-stringified content-block arrays, so `invoke()`
and `stream()` emitted the serialized blocks instead of the model text.
The parser now encodes `message.text`, matching `StringOutputParser`.
