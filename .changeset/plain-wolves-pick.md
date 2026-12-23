---
"@langchain/classic": patch
---

Type `MultiVectorRetriever`'s `docstore` with the `mget` and `mset` methods of core's `BaseStore`, the two it calls, since core v1 no longer exports `BaseStoreInterface`. No behaviour change.
