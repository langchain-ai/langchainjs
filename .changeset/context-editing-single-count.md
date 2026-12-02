---
"langchain": patch
---

Count the conversation once per model call in `ClearToolUsesEdit` when `clearAtLeast` is unset, instead of recounting after every cleared tool result.
