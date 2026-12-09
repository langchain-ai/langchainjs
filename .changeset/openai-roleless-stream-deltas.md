---
"@langchain/openai": patch
---

fix(openai): treat Chat Completions stream deltas without a role as AI message chunks

Some OpenAI-compatible servers, such as LiteLLM with `stream_options.include_usage`, omit `role` (or send `""`) on every streamed delta. Those deltas became generic `ChatMessageChunk`s with no id, which later failed message coercion. A missing or empty role now falls back to `"assistant"`, matching the Python integration.
