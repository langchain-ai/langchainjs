---
"@langchain/core": patch
"@langchain/google-genai": patch
---

fix(core,google-genai): retry Gemini per-minute 429s instead of treating them as exhausted quota

Gemini uses the same "exceeded your current quota" wording for per-minute rate limits and exhausted quota. `classifyRateLimitError` now gives a short retry hint precedence over the quota wording, recognizes "retry in Ns", and honors a provider-normalized `retryAfterMs`. `ChatGoogleGenerativeAI` and `GoogleGenerativeAIEmbeddings` now read `google.rpc.RetryInfo.retryDelay` from SDK errors so these limits are retried with backoff, while true quota exhaustion remains non-retryable.
