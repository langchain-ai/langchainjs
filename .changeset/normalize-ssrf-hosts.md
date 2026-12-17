---
"@langchain/core": patch
---

URL safety checks now normalize hostnames and IPv6 literals, block IPv6 transition ranges by default, and allow only HTTP or HTTPS for localhost with `allowPrivate: true`.
