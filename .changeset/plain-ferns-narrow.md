---
"@langchain/openai": patch
---

Clear type errors where the code drifted from the OpenAI SDK and core types. The Azure classes now reject client options that `AzureOpenAI` does not accept (`provider`, `dataResidency`, `credential`, `x509Transport`, an X.509 `workloadIdentity`) with their own error instead of the SDK's; everything else is type-only.
