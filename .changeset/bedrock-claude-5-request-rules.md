---
"@langchain/aws": patch
---

fix(aws): stop ChatBedrockConverse from sending forced tool choice, temperature/topP, and thinking configs that newer Claude models reject, and merge call-level `additionalModelRequestFields` over constructor ones
