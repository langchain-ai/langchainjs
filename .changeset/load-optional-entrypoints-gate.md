---
"@langchain/core": patch
"langchain": patch
"@langchain/classic": patch
---

fix(core,langchain,classic): `load()` no longer builds classes from optional entrypoints (such as `chat_models/universal`) unless they are passed in `optionalImportsMap`
