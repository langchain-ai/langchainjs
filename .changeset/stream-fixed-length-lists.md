---
"@langchain/core": patch
---

Validate the item count in `CustomListOutputParser` after the stream ends when a fixed list length is set. Partial chunks no longer trigger a premature length error.
