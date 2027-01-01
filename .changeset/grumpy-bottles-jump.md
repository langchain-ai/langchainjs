---
"@langchain/core": patch
---

fix(core): keep the latest `finish_reason`, `normalized_finish_reason`, `model_name`, `system_fingerprint` and `service_tier` when merging streamed chunks, instead of concatenating repeated values
