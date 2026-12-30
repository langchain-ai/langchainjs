---
"@langchain/classic": patch
---

fix(classic): support deleting documents from MemoryVectorStore by id and honour ids passed to addDocuments/addVectors, so indexing cleanup works with the in-memory store
