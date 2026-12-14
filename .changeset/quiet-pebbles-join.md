---
"@langchain/openai": patch
---

Rebuild reasoning summaries for the Responses API from `additional_kwargs.reasoning` without sending the first part twice, merging parts that have no index, or modifying the message's own summary. Messages that carry `response_metadata.output` were not affected.
