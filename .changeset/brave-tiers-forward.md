---
"@langchain/openai": patch
---

`ChatOpenAI` now sends `service_tier: "ultrafast"` through the Responses API automatically, as it does for other Responses-only options. A per-call `service_tier` now overrides the constructor's on the Responses API too, as it already did on Chat Completions.
