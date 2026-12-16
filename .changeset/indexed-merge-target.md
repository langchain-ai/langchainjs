---
"@langchain/core": patch
---

Find the item a streamed list item merges into without scanning the whole list. `ChatGenerationChunkAggregator` now indexes the lists it merges into (tool call chunks, content blocks, `additional_kwargs.tool_calls`) by `index`, or by `id` for items without one, once a list reaches 32 items, and `collapseToolCallChunks` groups tool call chunks with a map instead of scanning its groups, so a response with many parallel tool calls aggregates in linear time. The match rules are unchanged.
