---
"@langchain/anthropic": patch
---

fix(anthropic): keep code execution and MCP blocks when streaming and in history

`ChatAnthropic` streaming no longer drops `code_execution_tool_result`, `bash_code_execution_tool_result`, `text_editor_code_execution_tool_result`, `mcp_tool_use` and `mcp_tool_result` blocks. When replaying history, `web_fetch_tool_result`, `code_execution_tool_result`, `mcp_tool_use` and `mcp_tool_result` blocks are sent back to Anthropic, and streamed `mcp_tool_use` input is rebuilt from its JSON deltas.
