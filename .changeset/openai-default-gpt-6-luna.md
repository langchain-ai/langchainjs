---
"@langchain/openai": patch
---

fix(openai): default `ChatOpenAI` to `gpt-6-luna`

The previous default, `gpt-3.5-turbo`, was shut down in the OpenAI API on October 23, 2026, so a `ChatOpenAI` created without `model` failed on every call. It now defaults to `gpt-6-luna`, OpenAI's current small model. Pass `model` explicitly to use a different model.
