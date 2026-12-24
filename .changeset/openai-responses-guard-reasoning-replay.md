---
"@langchain/openai": patch
---

Guard Responses API assistant message replay against non-OpenAI `additional_kwargs.reasoning` shapes (such as `ChatXAIResponses` `{ effort, summary: "detailed" }` objects or plain strings) so cross-provider message history does not throw a `TypeError`.
