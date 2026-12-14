---
"@langchain/classic": patch
---

Fix `runOnDataset` with `evaluators` or `customEvaluators`, which failed with `client.evaluateRun is not a function` on langsmith 0.4 and later. It now runs each evaluator itself and logs the result as feedback, so results contain one `Feedback` per evaluator again.
