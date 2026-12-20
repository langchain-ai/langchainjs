---
"@langchain/core": patch
---

`toJsonSchema` now describes Zod 4 inputs by default. Tool callers can omit
fields with `.default()` and let Zod supply the value. Input mode can also
change tuple lengths, prefaults, and the types represented by pipelines.
Pass `{ io: "output" }` to describe the parsed result as before.

When using strict structured output, upgrade `langchain` and the provider
integration together with `@langchain/core`. Older integrations that rely on
the previous default may omit defaulted fields from `required`.
