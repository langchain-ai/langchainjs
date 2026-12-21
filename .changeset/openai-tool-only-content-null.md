---
"@langchain/openai": patch
---

fix(openai): send `content: null` for assistant messages that only hold tool calls

An assistant message whose content was only `tool_use` or `functionCall` blocks, such as a reply from another provider, was sent to Chat Completions with an empty `content` array, which the API rejects.
