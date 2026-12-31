---
"@langchain/openai": patch
---

fix(openai): align streaming Responses `response_metadata` with non-streaming `invoke`

Avoid copying echoed request configuration fields (such as full `tools` schemas, `instructions`, `text`, and `output_text`) from `event.response` into `AIMessageChunk.response_metadata` on `response.completed` and `response.incomplete` events. Streaming chunks now populate `response_metadata` from `convertResponsesMessageToAIMessage(event.response)` so `.stream()` matches `.invoke()` and avoids retaining redundant copies of large tool schemas and system prompts across multi-step agent loops.
