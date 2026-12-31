---
"@langchain/openai": patch
---

fix(openai): reject a Responses stream that reports `response.failed` or an `error` event instead of returning the partial message as a success
