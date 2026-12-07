---
"@langchain/anthropic": patch
---

chore(anthropic): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `claude-sonnet-4-5`, `claude-sonnet-4-5-20250929`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
