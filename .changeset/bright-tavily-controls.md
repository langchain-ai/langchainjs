---
"@langchain/tavily": minor
---

Expose optional Search date, language, domain-preference and safe-search controls and fast search depths, plus Extract/Crawl chunk counts and Extract/Crawl/Map processing timeouts. Preserve API error details within the existing returned-error contract and consistently identify direct requests through client-name/source headers.

Add constructor-only Search content-freshness controls: `maxAgeHours`, `fetchTimeout` and `cacheFallback`.

Add the constructor-only Search `exactMatch` option.
