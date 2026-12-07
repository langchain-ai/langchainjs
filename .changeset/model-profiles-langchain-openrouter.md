---
"@langchain/openrouter": patch
---

chore(openrouter): refresh model profiles from models.dev

Removes profiles for 128 retired models that models.dev no longer lists. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
