---
"@langchain/xai": patch
---

chore(xai): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `grok-2-latest`, `grok-2-vision`, `grok-2-vision-1212`, `grok-2-vision-latest`, `grok-3`, `grok-3-fast`, `grok-3-fast-latest`, `grok-3-latest`, `grok-3-mini`, `grok-3-mini-fast`, `grok-3-mini-fast-latest`, `grok-3-mini-latest`, `grok-4`, `grok-4-1-fast`, `grok-4-1-fast-non-reasoning`, `grok-4-fast`, `grok-4-fast-non-reasoning`, `grok-code-fast-1`, `grok-vision-beta`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
