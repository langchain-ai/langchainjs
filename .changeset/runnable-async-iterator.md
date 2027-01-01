---
"@langchain/core": patch
---

Fix a `TypeError` in `RunnableLambda.invoke()` and `RunnableLambda.stream()` when an async iterable returns a separate iterator.
