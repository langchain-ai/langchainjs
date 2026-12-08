---
"@langchain/google": patch
"@langchain/google-common": patch
"@langchain/google-genai": patch
---

fix(google): drop Gemini `cache_read` when it exceeds the prompt token count

With grounding (for example `googleSearch`) enabled, Gemini can report a
`cachedContentTokenCount` far larger than `promptTokenCount`. Cached tokens are
a subset of the prompt, so that value is impossible; passing it through as
`input_token_details.cache_read` inflated cache-read counts and cost in
LangSmith. The count is now dropped when it exceeds the prompt, matching
`langchain-google-genai` in Python.
