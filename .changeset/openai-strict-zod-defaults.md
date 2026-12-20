---
"@langchain/groq": patch
"@langchain/openai": patch
"@langchain/openrouter": patch
"langchain": patch
---

OpenAI, OpenRouter and Groq tools accept omitted Zod 4 defaults in non-strict
calls with the updated core. OpenAI tools honor per-call strict overrides.
Agent structured responses apply defaults and keep the original JSON arguments
in messages when Zod transforms the result.
