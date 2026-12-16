---
"@langchain/core": patch
---

fix(core): translate failed Anthropic server tool results (web search, code execution, MCP) into `server_tool_call_result` blocks with `status: "error"`

`ServerToolCallResult` gains an optional `errorCode`, set from the provider's `error_code` for failed Anthropic web search and code execution results.
