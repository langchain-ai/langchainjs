---
"@langchain/core": patch
---

fix(core): `mergeMessageRuns` keeps the first message's `response_metadata` instead of concatenating string fields such as `model_name`, and adds no newline when one message's content is empty
