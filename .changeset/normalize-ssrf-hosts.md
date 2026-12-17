---
"@langchain/core": patch
---

URL safety checks now strip IPv6 brackets and trailing dots from hostnames and check IPv4-mapped and NAT64 addresses by the IPv4 they carry, so loopback, private, and cloud metadata hosts are no longer accepted under those spellings.
