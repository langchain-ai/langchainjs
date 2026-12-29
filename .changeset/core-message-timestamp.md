---
"@langchain/core": patch
---

Document `response_metadata.created_at` on standard messages. Agent runtimes use a UTC ISO 8601 string; provider values such as numeric epochs remain supported.
