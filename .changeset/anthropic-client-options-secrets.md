---
"@langchain/anthropic": patch
---

fix(anthropic): keep `clientOptions.apiKey` and `clientOptions.authToken` out of the serialized model that callbacks and tracers receive
