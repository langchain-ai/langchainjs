---
"@langchain/core": patch
---

fix(core): parse list output from content-block messages

`CommaSeparatedListOutputParser`, `MarkdownListOutputParser`, and
`NumberedListOutputParser` treated `message.content` as a string. Chat
models that emit content-block arrays therefore produced JSON fragments
on `invoke()` and `"[object Object]"` on `stream()`. List parsers now
read `message.text`, matching `StringOutputParser`.
