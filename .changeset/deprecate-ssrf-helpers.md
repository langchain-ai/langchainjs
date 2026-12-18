---
"@langchain/core": minor
---

Deprecate the `@langchain/core/utils/ssrf` helpers; they stay for backward compatibility but are no longer maintained, and fetching untrusted URLs on Node.js should use a client that checks resolved addresses at connect time, such as `guarded-fetch`.
