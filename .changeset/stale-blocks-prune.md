---
"@langchain/aws": patch
---

Fix Bedrock Converse type errors by removing obsolete v1 content block checks and distinguishing the AWS credentials `profile` input from the inherited model profile. Runtime behavior is unchanged.
