---
"@langchain/openai": patch
---

chore(openai): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `chatgpt-image-latest`, `gpt-4`, `gpt-4-turbo`, `gpt-4o-2024-05-13`, `gpt-image-1`, `gpt-image-1-mini`, `gpt-image-1.5`, `gpt-realtime-2.1`, `o1`, `o1-pro`, `o4-mini`.

Also reduces `gpt-3.5-turbo`, `gpt-4.1-nano`, `gpt-5.3-codex-spark` and `o3-mini` to profiles that hold only this package's overrides, because models.dev no longer lists them either. They no longer report limits such as `maxInputTokens`.

For all of these models, features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work.
