# @langchain/mistralai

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

- [#12252](https://github.com/langchain-ai/langchainjs/pull/12252) [`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - Set `finish_reason` and `normalized_finish_reason` in `response_metadata` on `invoke` and streamed results (`model_length` normalizes to `length`, `error` to `error`); unmapped values normalize to `other`.

## 1.2.0

### Minor Changes

- [#10924](https://github.com/langchain-ai/langchainjs/pull/10924) [`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(mistralai): add native streamEvents event conversion

## 1.1.0

### Minor Changes

- [#10873](https://github.com/langchain-ai/langchainjs/pull/10873) [`a74d574`](https://github.com/langchain-ai/langchainjs/commit/a74d574f7f086bea2f5c7a852e869f7d24be2f55) Thanks [@baptistejamin](https://github.com/baptistejamin)! - chore(mistralai): upgrade to @mistralai/mistralai v2

  Also populates `response_metadata.model` on chat completions (was missing before).

## 1.0.8

### Patch Changes

- [#10776](https://github.com/langchain-ai/langchainjs/pull/10776) [`20a9abe`](https://github.com/langchain-ai/langchainjs/commit/20a9abea23ffacf4ae8dc9a7aeec217143bbdeb6) Thanks [@hntrl](https://github.com/hntrl)! - fix(deps): remediate uuid vulnerability by removing direct uuid usage

## 1.0.7

### Patch Changes

- [#10211](https://github.com/langchain-ai/langchainjs/pull/10211) [`a4d257f`](https://github.com/langchain-ai/langchainjs/commit/a4d257fe4919e26662e9001fa8252a93625b17e0) Thanks [@colifran](https://github.com/colifran)! - feat(mistralai): implement standard schema support for structured output

## 1.0.6

### Patch Changes

- [#10106](https://github.com/langchain-ai/langchainjs/pull/10106) [`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc) Thanks [@hntrl](https://github.com/hntrl)! - Add package version metadata to runnable traces. Each package now stamps its version in `this.metadata.versions` at construction time, making version info available in LangSmith trace metadata.

## 1.0.5

### Patch Changes

- [#10080](https://github.com/langchain-ai/langchainjs/pull/10080) [`b583729`](https://github.com/langchain-ai/langchainjs/commit/b583729e99cf0c035630f6b311c4d069a1980cca) Thanks [@hntrl](https://github.com/hntrl)! - Add string-model constructor overloads for chat models (with supporting tests where applicable).

## 1.0.4

### Patch Changes

- [#9900](https://github.com/langchain-ai/langchainjs/pull/9900) [`a9b5059`](https://github.com/langchain-ai/langchainjs/commit/a9b50597186002221aaa4585246e569fa44c27c8) Thanks [@hntrl](https://github.com/hntrl)! - Improved abort signal handling for chat models:
  - Added `ModelAbortError` class in `@langchain/core/errors` that contains partial output when a model invocation is aborted mid-stream
  - `invoke()` now throws `ModelAbortError` with accumulated `partialOutput` when aborted during streaming (when using streaming callback handlers)
  - `stream()` throws a regular `AbortError` when aborted (since chunks are already yielded to the caller)
  - All provider implementations now properly check and propagate abort signals in both `_generate()` and `_streamResponseChunks()` methods
  - Added standard tests for abort signal behavior

- [#9900](https://github.com/langchain-ai/langchainjs/pull/9900) [`a9b5059`](https://github.com/langchain-ai/langchainjs/commit/a9b50597186002221aaa4585246e569fa44c27c8) Thanks [@hntrl](https://github.com/hntrl)! - fix(providers): add proper abort signal handling for invoke and stream operations
  - Added early abort check (`signal.throwIfAborted()`) at the start of `_generate` methods to immediately throw when signal is already aborted
  - Added abort signal checks inside streaming loops in `_streamResponseChunks` to return early when signal is aborted
  - Propagated abort signals to underlying SDK calls where applicable (Google GenAI, Google Common/VertexAI, Cohere)
  - Added standard tests for abort signal behavior in `@langchain/standard-tests`

  This enables proper cancellation behavior for both invoke and streaming operations, and allows fallback chains to correctly proceed to the next runnable when the previous one is aborted.

## 1.0.3

### Patch Changes

- [#9807](https://github.com/langchain-ai/langchainjs/pull/9807) [`35df8fb`](https://github.com/langchain-ai/langchainjs/commit/35df8fb592c69d482520ee3ae1a60b05dd48bbb0) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix(mistralai): fix type compatibility and streaming issues

## 1.0.2

### Patch Changes

- [#9646](https://github.com/langchain-ai/langchainjs/pull/9646) [`86b651a`](https://github.com/langchain-ai/langchainjs/commit/86b651a4d3616b0c93b6892b76a1d6154b0aae9e) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix(mistralai): add useFim option to toggle between FIM and chat APIs

## 1.0.1

### Patch Changes

- [#9416](https://github.com/langchain-ai/langchainjs/pull/9416) [`0fe9beb`](https://github.com/langchain-ai/langchainjs/commit/0fe9bebee6710f719e47f913eec1ec4f638e4de4) Thanks [@hntrl](https://github.com/hntrl)! - fix 'moduleResultion: "node"' compatibility

## 1.0.0

This release updates the package for compatibility with LangChain v1.0. See the v1.0 [release notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1) for details on what's new.

## 0.2.3

### Patch Changes

- 5d24ff1: roll back toolCall and response pairing

## 0.2.2

### Patch Changes

- 9eb78b7: Added logic to ensure toolCalls have corresponding toolResponses when sending messages to the Mistral API
