---
"@langchain/core": patch
---

URL safety checks normalize hostnames and IPv6 literals, block additional special-use IP ranges by default, and continue to allow HTTP for `localhost` and `localhost.localdomain` with `allowPrivate: true` alone.
