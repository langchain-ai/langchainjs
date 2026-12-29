---
"@langchain/exa": patch
---

fix(exa): use the summary as page content in ExaRetriever when only summaries were requested, instead of returning "No results found." for every document
