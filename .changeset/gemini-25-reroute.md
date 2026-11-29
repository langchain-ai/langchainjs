---
"@langchain/google": patch
"@langchain/google-genai": patch
"@langchain/google-common": patch
---

fix(google): handle the Gemini 2.5 reroute to Gemini 3.x models by adding placeholder thought signatures for `gemini-2.5-flash` / `gemini-2.5-pro` and omitting `thinkingBudget: 0` for `gemini-2.5-flash`
