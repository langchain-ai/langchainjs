---
"@langchain/core": patch
---

fix(core): coerce serialized FunctionMessage values

`coerceMessageLikeToMessage` mapped `FunctionMessage` class names to
`type: "function"` and then rejected that type. Round-tripping a
`FunctionMessage` or a `{ role: "function" }` object threw
`MESSAGE_COERCION_FAILURE`. Those values are now reconstructed as
`FunctionMessage`.
