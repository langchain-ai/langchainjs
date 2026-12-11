---
"@langchain/core": patch
"@langchain/openai": patch
"@langchain/deepseek": patch
---

Preserve `reasoning_content` across multi-turn Chat Completions tool-calling loops across both `additional_kwargs.reasoning_content` (`invoke()` / `stream()`) and DeepSeek `output_version: "v1"` reasoning blocks (`streamEvents()` / `ChatModelStream`).
