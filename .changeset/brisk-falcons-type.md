---
"@langchain/groq": patch
"@langchain/core": patch
---

Re-enable Groq SDK 1.x type-checking. `OpenAICompletionsDelta.reasoning` and `OpenAICompletionsStreamChunk.x_groq.usage` are now typed as nullable, like the chunk's other nullable fields, so Groq's stream chunks pass to the converter unchanged; the converter already treated `null` as missing, so runtime behavior does not change. `mapChunk` callbacks that read `delta.reasoning` or `x_groq.usage` may now need a null check.
