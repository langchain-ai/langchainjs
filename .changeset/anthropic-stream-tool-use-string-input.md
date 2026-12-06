---
"@langchain/anthropic": patch
"@langchain/core": patch
---

fix(anthropic): parse streamed tool_use input from tool_calls instead of leaving it as a JSON string

When streaming with tools, `ChatAnthropic` merged `input_json_delta` parts into a JSON string on the `tool_use` content block, while `tool_calls` already carried the parsed args. The merged message now replaces a string `tool_use` input with the parsed args of the tool call with the same id, and `convertToV1FromAnthropicMessage` does the same when building `contentBlocks`.
