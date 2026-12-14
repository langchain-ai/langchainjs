---
"@langchain/anthropic": patch
---

Fix type drift from `@anthropic-ai/sdk`: type web search `userLocation` with the GA `Anthropic.UserLocation`, type tool `input_examples` and `allowed_callers` with SDK types, and accept GA as well as beta stream events.
