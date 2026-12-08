---
"@langchain/deepseek": patch
---

chore(deepseek): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `deepseek-chat`, `deepseek-reasoner`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
