---
"@langchain/google-common": patch
---

Name each tool result sent to Gemini after the call it answers. With several tool
calls in one turn, results after the first were labelled with the previous
result's name, so Gemini attributed them to the wrong functions.
