---
"@langchain/openai": patch
---

fix(openai): nest a Responses-style `{ type: "function", name }` tool_choice for Chat Completions

The `tool_choice` call option accepts both API shapes, but `formatToOpenAIToolChoice` passed the flat Responses form through unchanged, so Chat Completions rejected it with a 400. It is now sent as `{ type: "function", function: { name } }`.
