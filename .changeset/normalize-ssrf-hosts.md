---
"@langchain/core": patch
---

URL safety checks now strip IPv6 brackets and trailing dots from hostnames, check IPv4-mapped and well-known NAT64 addresses by the IPv4 they carry, treat local-use NAT64 addresses as private and names under `.localhost` as localhost, and block AWS IPv6 and EKS Pod Identity metadata addresses, so loopback, private, and cloud metadata hosts are no longer accepted under those spellings.
