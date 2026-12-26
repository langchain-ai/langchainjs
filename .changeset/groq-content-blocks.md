---
"@langchain/groq": patch
---

fix(groq): convert content blocks before sending them to Groq

`ChatGroq` forwarded `message.content` unchanged. Standard `image`
blocks and reasoning blocks are not valid Groq chat content, so those
requests failed or sent the wrong payload. User image blocks are now
sent as `image_url` parts, and non-text blocks are omitted from the
message text.
