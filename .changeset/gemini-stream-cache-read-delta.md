---
"@langchain/google-genai": patch
---

fix(google-genai): count streamed `cache_read` once instead of once per chunk

Gemini returns cumulative usage on every streamed chunk. `input_tokens`,
`output_tokens` and `total_tokens` were already converted to deltas, but
`input_token_details` (including `cache_read`) was not, so merging chunks
summed the cumulative cached count and reported roughly N times the real
value. Input token details are now converted to deltas too, and
`cache_read_over_200k` uses the same guarded cached count as `cache_read`.
