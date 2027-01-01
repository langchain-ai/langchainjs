---
"@langchain/core": patch
---

Only decrement `recursionLimit` when a `RunnableLambda` actually invokes a runnable it returns, so wrapped functions now see the caller's limit instead of one less. Matches the Python implementation.

This also means a lambda that recursively invokes itself through the implicit config context, without passing `config` explicitly, no longer counts down to `Recursion limit reached.` Pass the config to recursive calls when they should consume the recursion budget.

A non-positive `recursionLimit` (`0` or less) is now treated as exhausted when a returned runnable is about to run, so a negative limit no longer slips past the guard and recurses without bound.
