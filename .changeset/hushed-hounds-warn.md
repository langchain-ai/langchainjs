---
"@langchain/classic": patch
---

Stop `@langchain/classic/load`, `/hub` and `/hub/node` from printing the empty root entrypoint warning. The import map behind `load()` no longer re-exports the root entrypoint, which exports nothing.
