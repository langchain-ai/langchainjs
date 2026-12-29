---
"langchain": patch
---

fix(langchain): `createAgent` with middleware no longer passes a thread's saved state back in as input on every call. Reducers ran again on saved values, so a list that a hook appends to once per call held 15 items after 4 calls instead of 4, and every other field was saved again.
