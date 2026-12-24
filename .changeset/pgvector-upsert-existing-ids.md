---
"@langchain/pgvector": patch
---

`PGVectorStore.addVectors` updates rows whose id already exists instead of failing with a duplicate key error, so re-indexing with `forceUpdate` works. Ids that exist outside the store's collection still throw. Needs a unique id column, as in tables the store creates.
