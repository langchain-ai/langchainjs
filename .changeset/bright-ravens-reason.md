---
"@langchain/groq": patch
---

Accept `reasoningFormat` in the `ChatGroq` constructor and send it as `reasoning_format`; the field existed but the constructor never set it. A model constructed without it sends the same request as before.
