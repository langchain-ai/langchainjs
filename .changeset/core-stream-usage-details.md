---
"@langchain/core": patch
---

fix(core): keep token details when adding up streamed usage

Chat model stream events built from a model's chunks (`streamEvents` with content-block events, as LangGraph's `v3` stream uses) added up the chunks' usage as just input, output & total tokens, so the message lost its `input_token_details` (e.g. `cache_read`) & `output_token_details` (e.g. `reasoning`). They're now merged with the totals.
