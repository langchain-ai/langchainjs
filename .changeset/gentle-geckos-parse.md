---
"@langchain/google": patch
---

Fix type errors in `ChatGoogle`'s error parsing. `RequestError.fromResponse` and `AuthError.fromResponse` now use an error body's message field only when it is a string, so a non-string field gives the status-code message instead of `[object Object]`.
