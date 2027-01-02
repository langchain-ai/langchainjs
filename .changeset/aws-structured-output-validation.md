---
"@langchain/aws": patch
---

Validate `ChatBedrockConverse.withStructuredOutput` tool-call arguments against Zod and Standard schemas using `createFunctionCallingParser` from `@langchain/core` (throwing `OutputParserException` on mismatch), while preserving the existing missing-tool-call error messages.
