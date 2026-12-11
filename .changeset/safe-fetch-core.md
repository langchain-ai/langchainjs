---
"@langchain/core": patch
---

feat(core): add `createSafeFetch` to `@langchain/core/utils/ssrf` for fetching untrusted URLs with checked redirects, and `createPinnedFetch` / `validateSafeUrlAsync` in `@langchain/core/utils/ssrf/node` to check the addresses a hostname resolves to
