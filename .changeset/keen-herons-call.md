---
"@langchain/cohere": patch
---

Report each Cohere tool call's name, arguments and a generated id in `streamEvents()`. They were read in OpenAI's shape, which Cohere does not send, so every streamed tool call came out with no name, no id and empty arguments.
