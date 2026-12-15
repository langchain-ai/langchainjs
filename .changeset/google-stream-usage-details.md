---
"@langchain/google": patch
---

fix(google): report streamed usage like the usage of a response

Gemini's stream events reported usage as `promptTokenCount`, `candidatesTokenCount` & `totalTokenCount` only, so streamed messages had no cache reads (`cachedContentTokenCount`) or reasoning tokens (`thoughtsTokenCount`) & their output tokens left out thinking. They now use the same conversion as a response that isn't streamed.
