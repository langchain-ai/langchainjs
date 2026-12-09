---
"@langchain/groq": patch
---

Fix TypeScript compatibility with Groq SDK 1.x and re-enable build type-checking. `ChatGroq` now forwards `reasoningFormat` and `topLogprobs` set in its constructor to Groq.
