---
"@langchain/google-common": patch
---

The experimental `MediaManager` no longer fetches web URLs by default and throws when no resolver can load a URI; add a `SimpleWebBlobStore` to its `resolvers` to opt in.
