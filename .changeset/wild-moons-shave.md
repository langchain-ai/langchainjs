---
"@langchain/fireworks": patch
"@langchain/openai": patch
"@langchain/together-ai": patch
---

Restore the `configuration` option on the input types

`configuration` moved from `OpenAIChatInput` to `BaseChatOpenAIFields` in
`@langchain/openai`, so these packages' input interfaces lost the field while
their constructors still read `fields.configuration`. It is now picked up from
the constructor or interface that owns it.

OpenAI completion methods now accept streaming-or-non-streaming request unions
while preserving their specific return types for callers that know the mode.

`ChatTogetherAI.lc_aliases` is now typed `Record<string, string>`, matching
the `@langchain/openai` class it overrides.
