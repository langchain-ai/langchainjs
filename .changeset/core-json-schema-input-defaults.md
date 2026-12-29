---
"@langchain/core": patch
---

fix(core): stop `toJsonSchema` listing zod v4 fields with a `.default()` as required

`toJsonSchema` converted zod v4 schemas with zod's default `io: "output"`, so
every field with a default was listed in `required`, and models were told to
send it. It now defaults to `io: "input"`, matching the Standard JSON Schema
and zod v3 paths. Objects keep `additionalProperties: false`, so `required` is
the only change. Pass `io: "output"` to get the previous behaviour.
