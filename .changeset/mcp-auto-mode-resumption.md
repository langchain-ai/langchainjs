---
"@langchain/mcp-adapters": patch
---

fix(mcp-adapters): let auto mode resume dropped Streamable HTTP response streams

Only `mode: "modern"` now disables SSE stream resumption. In the default auto mode the SDK's default reconnection applies again: when a 2025-era server with resumability enabled drops a tool call's response stream, the client resumes it with `GET` + `Last-Event-ID` and the call completes instead of waiting for the request timeout. The standalone `GET` notification stream reconnects too, as in legacy mode.
