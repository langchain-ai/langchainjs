# @langchain/groq

## 1.3.4

### Patch Changes

- [#12514](https://github.com/langchain-ai/langchainjs/pull/12514) [`7b474e8`](https://github.com/langchain-ai/langchainjs/commit/7b474e873a6dc2890e0fef12166eb77c778ffcd9) Thanks [@byhow](https://github.com/byhow)! - Accept `reasoningFormat` in the `ChatGroq` constructor and send it as `reasoning_format`; the field existed but the constructor never set it. A model constructed without it sends the same request as before.

- [#11817](https://github.com/langchain-ai/langchainjs/pull/11817) [`dd885fb`](https://github.com/langchain-ai/langchainjs/commit/dd885fb9e6aa626756369e670f0e41bc83db6639) Thanks [@byhow](https://github.com/byhow)! - Re-enable Groq SDK 1.x type-checking. `OpenAICompletionsDelta.reasoning` and `OpenAICompletionsStreamChunk.x_groq.usage` are now typed as nullable, like the chunk's other nullable fields, so Groq's stream chunks pass to the converter unchanged; the converter already treated `null` as missing, so runtime behavior does not change. `mapChunk` callbacks that read `delta.reasoning` or `x_groq.usage` may now need a null check.

## 1.3.3

### Patch Changes

- [#12478](https://github.com/langchain-ai/langchainjs/pull/12478) [`df661c4`](https://github.com/langchain-ai/langchainjs/commit/df661c4091a4e1d5ab94c47ba739ff7803ceac29) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - chore(groq): refresh model profiles from models.dev

  Removes profiles for retired models that models.dev no longer lists: `deepseek-r1-distill-llama-70b`, `gemma2-9b-it`, `llama-guard-3-8b`, `llama3-70b-8192`, `llama3-8b-8192`, `meta-llama/llama-4-maverick-17b-128e-instruct`, `meta-llama/llama-4-scout-17b-16e-instruct`, `meta-llama/llama-guard-4-12b`, `mistral-saba-24b`, `moonshotai/kimi-k2-instruct`, `moonshotai/kimi-k2-instruct-0905`, `qwen-qwq-32b`, `qwen/qwen3-32b`. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.

## 1.3.2

### Patch Changes

- [#12252](https://github.com/langchain-ai/langchainjs/pull/12252) [`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - Set `normalized_finish_reason` in `response_metadata` on `invoke` and streamed results; unmapped values normalize to `other`.

## 1.3.1

### Patch Changes

- [#11072](https://github.com/langchain-ai/langchainjs/pull/11072) [`d2e6afc`](https://github.com/langchain-ai/langchainjs/commit/d2e6afcf17b269aa11a2f18444c208bc8a4b2520) Thanks [@atimothee](https://github.com/atimothee)! - fix(groq): require `@langchain/core` >= 1.1.30 in peer dependency

  The package imports `@langchain/core/utils/standard_schema` and
  `@langchain/core/language_models/structured_output`, both of which were
  introduced in `@langchain/core@1.1.30`. The previous `^1.0.0` peer
  dependency range allowed installing incompatible older versions and
  caused module-resolution failures at build/runtime.

## 1.3.0

### Minor Changes

- [#10924](https://github.com/langchain-ai/langchainjs/pull/10924) [`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(groq): add native OpenAI-compatible streamEvents events

### Patch Changes

- [#11069](https://github.com/langchain-ai/langchainjs/pull/11069) [`7d61f5f`](https://github.com/langchain-ai/langchainjs/commit/7d61f5f19861643bd39eda333628e59783c75fa9) Thanks [@brandonhawi](https://github.com/brandonhawi)! - Tighten the `@langchain/core` peer dependency to `^1.1.30`, the version that introduced the `utils/standard_schema` and `language_models/structured_output` export subpaths imported by `ChatGroq`. The previous `^1.0.0` range allowed core versions below 1.1.30 that lack these exports, causing module-not-found build failures.

## 1.2.1

### Patch Changes

- [#10872](https://github.com/langchain-ai/langchainjs/pull/10872) [`a640079`](https://github.com/langchain-ai/langchainjs/commit/a64007997a4940f51bba3c1c83dae89d1ccfb692) Thanks [@hntrl](https://github.com/hntrl)! - chore(deps): remove redundant @types/uuid declarations

  Remove `@types/uuid` from package manifests that rely on `@langchain/core/utils/uuid` or do not require uuid type stubs directly, and refresh the lockfile entries accordingly.

## 1.2.0

### Minor Changes

- [#10603](https://github.com/langchain-ai/langchainjs/pull/10603) [`66effb0`](https://github.com/langchain-ai/langchainjs/commit/66effb028baf5c923501801c989c7377efb8b77a) Thanks [@dependabot](https://github.com/apps/dependabot)! - chore(deps): bump groq-sdk from 0.37.0 to 1.1.2

## 1.1.5

### Patch Changes

- [#10134](https://github.com/langchain-ai/langchainjs/pull/10134) [`a46d28c`](https://github.com/langchain-ai/langchainjs/commit/a46d28c769da3875916987618058765a572cd163) Thanks [@YJack0000](https://github.com/YJack0000)! - feat(groq): add reasoning_effort support to ChatGroq

## 1.1.4

### Patch Changes

- [#10210](https://github.com/langchain-ai/langchainjs/pull/10210) [`6d5d1bf`](https://github.com/langchain-ai/langchainjs/commit/6d5d1bf96a9b76a595661a8a1ea7ea4f89c9a500) Thanks [@colifran](https://github.com/colifran)! - feat(groq): implement standard schema support for structured output

## 1.1.3

### Patch Changes

- [#10106](https://github.com/langchain-ai/langchainjs/pull/10106) [`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc) Thanks [@hntrl](https://github.com/hntrl)! - Add package version metadata to runnable traces. Each package now stamps its version in `this.metadata.versions` at construction time, making version info available in LangSmith trace metadata.

## 1.1.2

### Patch Changes

- [#10080](https://github.com/langchain-ai/langchainjs/pull/10080) [`b583729`](https://github.com/langchain-ai/langchainjs/commit/b583729e99cf0c035630f6b311c4d069a1980cca) Thanks [@hntrl](https://github.com/hntrl)! - Add string-model constructor overloads for chat models (with supporting tests where applicable).

## 1.1.1

### Patch Changes

- [#10078](https://github.com/langchain-ai/langchainjs/pull/10078) [`7be50a7`](https://github.com/langchain-ai/langchainjs/commit/7be50a7014d7622e0ab8d303dfc9c633ebc96333) Thanks [@christian-bromann](https://github.com/christian-bromann)! - chore(\*): update model profiles

## 1.1.0

### Minor Changes

- [#9923](https://github.com/langchain-ai/langchainjs/pull/9923) [`dd31da9`](https://github.com/langchain-ai/langchainjs/commit/dd31da9c09683996090cbb5388731c091c8f2f81) Thanks [@eusoubrasileiro](https://github.com/eusoubrasileiro)! - feat(groq): add native JSON Schema structured output for gpt-oss models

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

- [#9777](https://github.com/langchain-ai/langchainjs/pull/9777) [`3efe79c`](https://github.com/langchain-ai/langchainjs/commit/3efe79c62ff2ffe0ada562f7eecd85be074b649a) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix(core): properly elevate reasoning tokens

## 1.0.2

### Patch Changes

- [#9416](https://github.com/langchain-ai/langchainjs/pull/9416) [`0fe9beb`](https://github.com/langchain-ai/langchainjs/commit/0fe9bebee6710f719e47f913eec1ec4f638e4de4) Thanks [@hntrl](https://github.com/hntrl)! - fix 'moduleResultion: "node"' compatibility

## 1.0.1

### Patch Changes

- [#9387](https://github.com/langchain-ai/langchainjs/pull/9387) [`ac0d4fe`](https://github.com/langchain-ai/langchainjs/commit/ac0d4fe3807e05eb2185ae8a36da69498e6163d4) Thanks [@hntrl](https://github.com/hntrl)! - Add `ModelProfile` and `.profile` properties to ChatModel

## 1.0.0

This release updates the package for compatibility with LangChain v1.0. See the v1.0 [release notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1) for details on what's new.

## 0.2.4

### Patch Changes

- 2808057: fix(groq): Support generic messages in messageToGroqRole
