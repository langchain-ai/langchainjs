---
"@langchain/core": patch
---

URL safety checks now strip IPv6 brackets and trailing dots from hostnames, check IPv4-mapped and well-known NAT64 addresses by the IPv4 they carry, and treat local-use NAT64 addresses as private, so loopback, private, and cloud metadata hosts are no longer accepted under those spellings.
