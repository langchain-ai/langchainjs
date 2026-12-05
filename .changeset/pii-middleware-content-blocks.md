---
"langchain": patch
---

fix(langchain): apply `piiMiddleware` to content-block (array) message content

`piiMiddleware` previously coerced message content with `String(content)`, so messages whose content is an array of content blocks were never scanned and the `block`, `redact`, `mask` and `hash` strategies were silently skipped. Text blocks are now processed individually and the block structure is preserved.
