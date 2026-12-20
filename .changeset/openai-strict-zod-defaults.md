---
"@langchain/core": patch
"@langchain/groq": patch
"@langchain/openai": patch
"@langchain/openrouter": patch
"langchain": patch
---

Keep Zod 4 fields with defaults required in strict OpenAI and OpenRouter requests and in Groq's strict JSON Schema output. OpenAI tool calls and agent structured output honor per-call strict overrides. Agent responses now include the values Zod supplies for omitted fields.
