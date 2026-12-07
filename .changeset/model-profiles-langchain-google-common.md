---
"@langchain/google-common": patch
---

chore(google-common): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `gemini-2.0-flash`, `gemini-2.0-flash-lite`, `gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-2.5-flash-lite-preview-06-17`, `gemini-2.5-flash-lite-preview-09-2025`, `gemini-2.5-flash-preview-04-17`, `gemini-2.5-flash-preview-05-20`, `gemini-2.5-flash-preview-09-2025`, `gemini-2.5-pro`, `gemini-2.5-pro-preview-05-06`, `gemini-2.5-pro-preview-06-05`, `gemini-3-pro-preview`, `gemini-flash-latest`, `gemini-flash-lite-latest`, `openai/gpt-oss-20b-maas`, `zai-org/glm-4.7-maas`, `zai-org/glm-5-maas`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
