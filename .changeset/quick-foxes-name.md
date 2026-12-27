---
"@langchain/classic": patch
---

Keep the tool name on the function messages that `formatToOpenAIFunctionMessages` and the `OpenAIAgent` scratchpad build. Core v1's `FunctionMessage` ignores a second constructor argument, so those messages reached OpenAI without the `name` it requires.
