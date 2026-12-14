---
"@langchain/classic": patch
---

`loadEvaluator` now throws ``The "<type>" evaluator requires an `llm`.`` when an LLM-based evaluator is loaded without one, instead of returning an evaluator that failed on every example with a `TypeError`. `LoadEvaluatorOptions.llm` is now optional in the types, so embedding distance configs compile without a model.
