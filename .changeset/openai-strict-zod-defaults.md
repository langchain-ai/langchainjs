---
"@langchain/core": patch
"@langchain/openai": patch
"langchain": patch
---

Keep Zod 4 fields with defaults in `required` for strict OpenAI tools and structured outputs. Non-strict tools still accept omitted fields and apply their defaults at invocation.
