---
"@langchain/core": patch
"@langchain/anthropic": patch
---

fix(anthropic): translate web fetch server tool calls and results

The Anthropic block translator turns `web_fetch` `server_tool_use` blocks into `server_tool_call` blocks with the URL in `args`, and `web_fetch_tool_result` blocks into `server_tool_call_result` blocks, with `status: "error"` and `errorCode` on failure. `ChatAnthropic` streaming keeps `web_fetch_tool_result` blocks, and v1 history sends web fetch calls and results back to Anthropic.
