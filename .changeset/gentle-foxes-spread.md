---
"@langchain/google-common": patch
---

Fix type errors where `@langchain/google-common` had drifted from core v1; valid responses convert exactly as before. A `text` block whose `text` is not a string now counts as empty text in the Google Search output parsers and makes the Anthropic `chunkToString` throw `Unexpected chunk`.
