---
"@langchain/core": patch
---

OpenAI tool conversion accepts omitted Zod 4 defaults with `strict: false` or
`io: "input"`. Strict calls keep defaulted fields required. Calling
`toJsonSchema` or converting a tool without options keeps the existing
output schema for integrations that set strict mode after conversion.

The structured output parser now preserves Markdown code blocks inside
valid JSON strings.
