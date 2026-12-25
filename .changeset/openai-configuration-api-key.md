---
"@langchain/openai": patch
---

fix(openai): keep `configuration.apiKey`, and `openAIApiKey` on the Azure chat models, out of the serialized model that callbacks and tracers receive
