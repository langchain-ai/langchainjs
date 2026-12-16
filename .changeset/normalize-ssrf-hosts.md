---
"@langchain/core": patch
---

URL safety checks now normalize hostnames and IPv6 literals, check embedded IPv4 addresses, and require both `allowPrivate: true` and `allowHttp: true` for HTTP URLs on localhost.
