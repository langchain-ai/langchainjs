---
"@langchain/textsplitters": patch
---

fix(textsplitters): reject non-positive chunkSize and negative chunkOverlap instead of silently skipping tokens or looping forever in TokenTextSplitter
