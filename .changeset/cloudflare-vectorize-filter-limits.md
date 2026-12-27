---
"@langchain/cloudflare": patch
---

fix(cloudflare): reject oversized Vectorize metadata filters before querying

`CloudflareVectorizeStore` still sends a metadata filter on one query and does not split `$in` or `$nin` lists. A filter whose compact JSON is 2048 bytes or larger, or whose `$in` / `$nin` list is longer than 100 values, now fails first with the field or size, the limit, and what to change. The 100-value cap matches Vectorize error 40029.
