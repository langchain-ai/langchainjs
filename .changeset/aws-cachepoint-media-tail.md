---
"@langchain/aws": patch
---

fix(aws): skip the message cachePoint when the last block is a document, image, video or audio block

`ChatBedrockConverse` no longer appends a `cachePoint` to the last message when that message ends in a media block, which Bedrock rejects with `ValidationException: ... type: Field required`. The system and tools cache points are still added.
