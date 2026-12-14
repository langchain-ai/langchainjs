---
"@langchain/aws": patch
---

fix(aws): keep the message cachePoint after media blocks Bedrock accepts

`ChatBedrockConverse` now skips the message `cachePoint` only after media blocks Bedrock rejects it after. Claude keeps it after images and PDF documents, and Nova after xlsx, txt and csv documents.
