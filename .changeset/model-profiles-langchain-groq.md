---
"@langchain/groq": patch
---

chore(groq): refresh model profiles from models.dev

Removes profiles for retired models that models.dev no longer lists: `deepseek-r1-distill-llama-70b`, `gemma2-9b-it`, `llama-guard-3-8b`, `llama3-70b-8192`, `llama3-8b-8192`, `meta-llama/llama-4-maverick-17b-128e-instruct`, `meta-llama/llama-4-scout-17b-16e-instruct`, `meta-llama/llama-guard-4-12b`, `mistral-saba-24b`, `moonshotai/kimi-k2-instruct`, `moonshotai/kimi-k2-instruct-0905`, `qwen-qwq-32b`, `qwen/qwen3-32b`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.
