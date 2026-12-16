---
"@langchain/google-common": patch
---

Chat models built on `ChatGoogleBase` (Vertex AI, GAuth, WebAuth) now combine streamed chunks in linear time when `invoke()` runs on a model built with `streaming: true`. Responses with many parallel tool calls no longer block the event loop. The returned message is unchanged.
