---
"@langchain/google-genai": patch
---

fix(google-genai): count streamed `cache_read` once instead of once per chunk

Gemini reports cumulative usage on every streamed chunk. `_streamResponseChunks` already turned `input_tokens`, `output_tokens` and `total_tokens` into per-chunk deltas, but not `input_token_details`, so `cache_read` (and the `gemini-3-pro-preview` over-200k fields) were summed once per chunk when the stream was concatenated.
