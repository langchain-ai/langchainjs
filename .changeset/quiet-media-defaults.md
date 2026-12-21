---
"@langchain/google-common": patch
---

The experimental `MediaManager` no longer fetches web URLs by default; add a `SimpleWebBlobStore` to its `resolvers` to opt in.
