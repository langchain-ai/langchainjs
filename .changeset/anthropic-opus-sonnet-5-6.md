---
"@langchain/anthropic": patch
---

feat(anthropic): support Claude Opus 5.6 and Sonnet 5.6, and throw `OutputParserException` from structured output when the API stops with `schema_enforcement_failed` (`stream()` can yield values before it throws)
