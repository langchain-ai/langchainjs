---
"@langchain/core": patch
"@langchain/google-genai": patch
---

Fix transient per-minute (RPM/TPM) HTTP 429 rate limits being misclassified as exhausted quota and never retried.

`classifyRateLimitError` now looks for a short retry hint — a `Retry-After` header, a structured `google.rpc.RetryInfo.retryDelay`, or a "retry in Ns" message — before the quota/billing message patterns, and surfaces the hint as `retryAfterMs` so the retry layer honours it. This fixes Gemini 429s, which reuse the "You exceeded your current quota ... check your plan and billing details" wording for limits that clear after ~30 seconds. Genuine daily/billing quota exhaustion (an `insufficient_quota` code, a terminal `ErrorInfo` reason, or quota wording with no retry hint) still fails fast without pointless retries.
