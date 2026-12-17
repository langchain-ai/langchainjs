---
"@langchain/mcp-adapters": patch
---

Reject MCP tool input schemas nested more than 128 levels deep or whose `$ref` expansion exceeds 100,000 nodes, instead of overflowing the stack or exhausting memory.
