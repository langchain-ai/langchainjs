# @langchain/tavily

## 1.2.2

### Patch Changes

- [#11691](https://github.com/langchain-ai/langchainjs/pull/11691) [`86419f4`](https://github.com/langchain-ai/langchainjs/commit/86419f498a0cea2caa9334230d78f81ef042487e) Thanks [@byhow](https://github.com/byhow)! - Fix type errors surfaced by typechecking

  - `@langchain/tavily`: the published type declarations imported
    `InferInteropZodOutput` from `@langchain/core/dist/utils/types/zod.js`, a
    path `@langchain/core` does not export, so the type could not be resolved.
    It now comes from the public `@langchain/core/utils/types`.
  - `@langchain/ibm` and `@langchain/mistralai` set `object` and `created` on
    their OpenAI-shaped stream chunks. Neither field exists on
    `OpenAICompletionsStreamChunk`, and nothing reads them, so both are removed.
  - `@langchain/cloudflare`: `CloudflareWorkersAIEmbeddings` now throws a clear
    error when Workers AI returns something other than a number matrix in
    `data`, instead of returning it unchecked.

## 1.2.1

### Patch Changes

- [#12192](https://github.com/langchain-ai/langchainjs/pull/12192) [`9920d4b`](https://github.com/langchain-ai/langchainjs/commit/9920d4b33dee5bc0cfb33d859246edf8973c86eb) Thanks [@jkennedyvz](https://github.com/jkennedyvz)! - Require Zod 4.6.6 or newer for installed dependencies to exclude versions affected by GHSA-mrhx-c7xc-m3w5. Zod v3 schemas remain supported through the bundled `zod/v3` entry point.

## 1.2.0

### Minor Changes

- [#9672](https://github.com/langchain-ai/langchainjs/pull/9672) [`80183b9`](https://github.com/langchain-ai/langchainjs/commit/80183b9f7bd662cb50939ea4da937060e8e85030) Thanks [@guy-hartstein](https://github.com/guy-hartstein)! - Added intent-based-extraction, supporting new query and chunks_per_source parameters for extract and crawl

## 1.1.0

### Minor Changes

- [#9600](https://github.com/langchain-ai/langchainjs/pull/9600) [`a01877d`](https://github.com/langchain-ai/langchainjs/commit/a01877d7310bc9d553aa040fabb403ab989770b1) Thanks [@maya-sivan](https://github.com/maya-sivan)! - feat(langchain-tavily): added Tavily's research endpoint

## 1.0.1

### Patch Changes

- [#9416](https://github.com/langchain-ai/langchainjs/pull/9416) [`0fe9beb`](https://github.com/langchain-ai/langchainjs/commit/0fe9bebee6710f719e47f913eec1ec4f638e4de4) Thanks [@hntrl](https://github.com/hntrl)! - fix 'moduleResultion: "node"' compatibility

## 1.0.0

This release updates the package for compatibility with LangChain v1.0. See the v1.0 [release notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1) for details on what's new.
