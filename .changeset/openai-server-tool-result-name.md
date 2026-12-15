---
"@langchain/core": patch
---

fix(core): name OpenAI server tool results after their call

OpenAI `server_tool_call_result` blocks now carry a top-level `name` matching their call (`web_search`, `file_search`, `code_interpreter`, `tool_search`), as the Anthropic translator already does.
