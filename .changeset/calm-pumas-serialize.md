---
"@langchain/classic": patch
---

The deprecated `LLMChain.serialize()` now throws `LLMChain cannot serialize a "<type>" prompt. Use .toJSON() instead.` for prompts core v1 can no longer serialize, instead of `this.prompt.serialize is not a function`. `PromptTemplate` and `FewShotPromptTemplate` serialize and deserialize as before.
