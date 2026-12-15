---
"@langchain/openai": patch
---

feat(openai): support persistent reasoning output items

`ChatOpenAI` now keeps the `reasoning_deadline`, `current_time_reminder`, `clock_call`, and `clock_call_output` items that persistent reasoning returns. It keeps them when streaming and sends them back on the next request, including with `zdrEnabled`. Setting `reasoning.experimental` now routes requests to the Responses API, and `tools.clock()` returns the hosted clock tool that persistent reasoning needs.
