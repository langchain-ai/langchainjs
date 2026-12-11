---
"@langchain/mcp-adapters": patch
---

fix(mcp-adapters): tools loaded before a stdio restart or SSE reconnect now call the new client instead of failing with "Not connected"
