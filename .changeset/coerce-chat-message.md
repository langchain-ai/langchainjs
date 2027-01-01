---
"@langchain/core": patch
---

fix(core): coerce serialized ChatMessage values

`coerceMessageLikeToMessage` did not recognize `ChatMessage` or
`ChatMessageChunk`. Round-tripping either class, or a `{ type: "generic" }`
object with a role, threw `MESSAGE_COERCION_FAILURE`. Those values are now
reconstructed as `ChatMessage`.
