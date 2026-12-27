# @langchain/aws

## 1.5.6

### Patch Changes

- [#12559](https://github.com/langchain-ai/langchainjs/pull/12559) [`3a618ce`](https://github.com/langchain-ai/langchainjs/commit/3a618ce2926e13b34ab049d82c127935bbb245e1) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - `ChatBedrockConverse` now combines streamed chunks in linear time when `invoke()` runs on a model built with `streaming: true`. Responses with many parallel tool calls no longer block the event loop. The returned message is unchanged.

## 1.5.5

### Patch Changes

- [#12535](https://github.com/langchain-ai/langchainjs/pull/12535) [`3c8a5aa`](https://github.com/langchain-ai/langchainjs/commit/3c8a5aaeec44d81c5f8d60ea77aa022eb51f6414) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - fix(aws): keep the message cachePoint after media blocks Bedrock accepts

  `ChatBedrockConverse` now skips the message `cachePoint` only after media blocks Bedrock rejects it after. Claude keeps it after images and PDF documents, and Nova after xlsx, txt and csv documents.

- [#11820](https://github.com/langchain-ai/langchainjs/pull/11820) [`2e5727c`](https://github.com/langchain-ai/langchainjs/commit/2e5727c4c308a316c35b300dcc676201723909d3) Thanks [@byhow](https://github.com/byhow)! - Fix Bedrock Converse type errors by removing obsolete v1 content block checks and distinguishing the AWS credentials `profile` input from the inherited model profile. Runtime behavior is unchanged.

## 1.5.4

### Patch Changes

- [#12507](https://github.com/langchain-ai/langchainjs/pull/12507) [`023ea4f`](https://github.com/langchain-ai/langchainjs/commit/023ea4f79a1be380d38da8dce5a2b121d2a27f94) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - fix(aws): skip the message cachePoint when the last block is a document, image, video or audio block

  `ChatBedrockConverse` no longer appends a `cachePoint` to the last message when that message ends in a media block, which Bedrock rejects with `ValidationException: ... type: Field required`. The system and tools cache points are still added.

## 1.5.3

### Patch Changes

- [#12252](https://github.com/langchain-ai/langchainjs/pull/12252) [`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - Set `finish_reason` (the `stopReason`) and `normalized_finish_reason` in `response_metadata` on `ChatBedrockConverse` `invoke` and streamed results, and emit them on `message-finish`. `malformed_model_output` and `malformed_tool_use` normalize to `error`; unmapped stop reasons to `other`.

## 1.5.2

### Patch Changes

- [#12100](https://github.com/langchain-ai/langchainjs/pull/12100) [`dc74e55`](https://github.com/langchain-ai/langchainjs/commit/dc74e55a6473962dafcc266e18b9f978fd9495cb) Thanks [@hntrl](https://github.com/hntrl)! - Replay signed Bedrock reasoning blocks whose text is empty or missing instead of dropping them, so models that omit the thinking summary (e.g. Claude Sonnet 5, which defaults to `display: "omitted"`) no longer fail with an HTTP 400 on the turn after a tool call. A missing `text` is sent as `""`, and an empty signature counts as unsigned. Whitespace-only text after reasoning is no longer merged into the reasoning block, and a standard reasoning block split into parts is joined before replay.

- [#12052](https://github.com/langchain-ai/langchainjs/pull/12052) [`8635df6`](https://github.com/langchain-ai/langchainjs/commit/8635df6a875e8409b141e41a2507f4680460938b) Thanks [@hntrl](https://github.com/hntrl)! - Fix ChatBedrockConverse retry classification for AWS HTTP errors and content-filter failures while keeping ThrottlingException and ModelNotReadyException retryable. Internally created Bedrock clients now default to `maxAttempts: 1` so SDK retries do not stack with LangChain retries; explicit `clientOptions.maxAttempts` values and injected clients remain unchanged.

- [#11905](https://github.com/langchain-ai/langchainjs/pull/11905) [`e81c689`](https://github.com/langchain-ai/langchainjs/commit/e81c689cce85aa439bdd390b1f674009b23d25d5) Thanks [@mbarinov](https://github.com/mbarinov)! - Preserve reasoning signatures in native Bedrock Converse stream events so streamed messages can be replayed in subsequent requests.

- [#11368](https://github.com/langchain-ai/langchainjs/pull/11368) [`55c4edc`](https://github.com/langchain-ai/langchainjs/commit/55c4edc580f9d8674759977fc6aa7db83daa237d) Thanks [@LizunovSergey](https://github.com/LizunovSergey)! - fix(aws): preserve Bedrock text block indices when streaming

## 1.5.1

### Patch Changes

- [#11463](https://github.com/langchain-ai/langchainjs/pull/11463) [`52d2ba8`](https://github.com/langchain-ai/langchainjs/commit/52d2ba8ea50149f2314df63b79582f8508034a3b) Thanks [@syedsohailhussain1](https://github.com/syedsohailhussain1)! - fix(aws): use this.caller in ChatBedrockConverse to support maxRetries, timeout, and onFailedAttempt

## 1.5.0

### Minor Changes

- [#11986](https://github.com/langchain-ai/langchainjs/pull/11986) [`2caf64d`](https://github.com/langchain-ai/langchainjs/commit/2caf64da3f02730f3cd2aab0c15de6eab41a01da) Thanks [@richardscarrott](https://github.com/richardscarrott)! - feat: stream tool-call args as `tool-call-delta` slices

  Tool-call and server-tool-call args now stream as `tool-call-delta` events, which carry only the new slice of the args, instead of `block-delta` snapshots of the args so far. A large tool call now costs about the same bytes on the wire as the same length of text.

  - This covers the compat bridge (any model that only implements `_streamResponseChunks`), the OpenAI-compatible converter (OpenAI Completions, Groq, Mistral, IBM, OpenRouter, Perplexity, DeepSeek, Fireworks, Together AI and xAI Completions), OpenAI and xAI Responses, Anthropic (client and server tool calls) and Bedrock Converse. Google and Ollama still send one complete snapshot per call.
  - A tool call's `id`, `name` and `index` go on `content-block-start`, which carries no args. An `id` or `name` that arrives later reaches consumers on `content-block-finish`.
  - If you read raw events and their `block-delta` `fields.args` mid-stream, or write agent stream transformers that do, read `tool-call-delta` instead. `await stream`, `.toolCalls` and the assembled message are unchanged.
  - Upgrade your clients first. Older clients mishandle `tool-call-delta`. You need `@langchain/langgraph-sdk` 1.12.6 or later; `@langchain/react`, `@langchain/vue`, `@langchain/svelte` or `@langchain/angular` 1.2.6 or later; and `langchain-core` 1.6.13 or later for Python clients.
  - To hold back, pin `@langchain/core` below 1.3.0. That also keeps you on `@langchain/openai`, `@langchain/anthropic`, `@langchain/aws` and `@langchain/xai` versions that send snapshots.

## 1.4.7

### Patch Changes

- [#11916](https://github.com/langchain-ai/langchainjs/pull/11916) [`73a739c`](https://github.com/langchain-ai/langchainjs/commit/73a739c871fb8191976848482052c1a8b30c68ba) Thanks [@zduric-langchain](https://github.com/zduric-langchain)! - Report Bedrock thinking tokens as `output_token_details.reasoning`

  `ChatBedrockConverse` now accepts `additionalModelResponseFieldPaths` (constructor and call option, matching `additional_model_response_field_paths` in Python) and forwards it to Converse and ConverseStream. When the response includes Anthropic's native usage (`additionalModelResponseFields.usage.output_tokens_details.thinking_tokens`, returned when requesting `["/usage"]`), the count is mapped to `usage_metadata.output_token_details.reasoning` for `invoke()`, `.stream()` and `streamEvents()`. `output_tokens` is unchanged, and nothing changes when the field is absent.

## 1.4.6

### Patch Changes

- [#11641](https://github.com/langchain-ai/langchainjs/pull/11641) [`12626c2`](https://github.com/langchain-ai/langchainjs/commit/12626c25a9acdd72d2c8a68788479440916d38a1) Thanks [@ccurme](https://github.com/ccurme)! - Add `LANGSMITH_GATEWAY` direct routing for Bedrock Converse and Vertex AI chat models.

## 1.4.5

### Patch Changes

- [#11307](https://github.com/langchain-ai/langchainjs/pull/11307) [`e927605`](https://github.com/langchain-ai/langchainjs/commit/e92760538352ba43599b18d94753ba15e7dc363f) Thanks [@taoche](https://github.com/taoche)! - fix(aws): add claude-sonnet-5, claude-opus-5, and claude-haiku-5 to supportedToolChoiceValuesForModel

## 1.4.4

### Patch Changes

- [#11345](https://github.com/langchain-ai/langchainjs/pull/11345) [`8ba1fd9`](https://github.com/langchain-ai/langchainjs/commit/8ba1fd996ff9efe93e5cb75afa946204c00528a4) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - fix(aws): put `lc_error_code` directly on Bedrock Converse stream-idle timeouts, cover the pre-response hang window

  `ChatBedrockConverse`'s stream watchdog previously threw a bare `Error` with `lc_error_code` nested under `cause`, making the timeout undetectable via a plain `error.lc_error_code` check. It now sets `lc_error_code: "MODEL_STREAM_TIMEOUT"` directly on the error, matching the convention used elsewhere in the codebase. The `streamIdleTimeout` watchdog also now covers the window before the initial response is received, not just gaps between stream chunks.

## 1.4.3

### Patch Changes

- [#11200](https://github.com/langchain-ai/langchainjs/pull/11200) [`08e5888`](https://github.com/langchain-ai/langchainjs/commit/08e588865927c3bf0eb2ec418cfb3fba527e14bb) Thanks [@hntrl](https://github.com/hntrl)! - fix(aws): normalize and safely replay Bedrock reasoning blocks

  Emit standard reasoning blocks with preserved signatures, omit incomplete signature-only reasoning during replay, and retain compatibility with legacy and redacted Bedrock reasoning.

## 1.4.2

### Patch Changes

- [#11098](https://github.com/langchain-ai/langchainjs/pull/11098) [`72ffc4b`](https://github.com/langchain-ai/langchainjs/commit/72ffc4bf17dc6dca390546c0e6c9503607198f26) Thanks [@hntrl](https://github.com/hntrl)! - Add a default Bedrock Converse stream idle timeout to prevent stalled response bodies from hanging forever.

## 1.4.1

### Patch Changes

- [#11082](https://github.com/langchain-ai/langchainjs/pull/11082) [`a186aba`](https://github.com/langchain-ai/langchainjs/commit/a186abacb7dc85f8c5f54895f817eb823eec9d84) Thanks [@hntrl](https://github.com/hntrl)! - fix: support Bedrock bearer token auth

## 1.4.0

### Minor Changes

- [#10924](https://github.com/langchain-ai/langchainjs/pull/10924) [`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(aws): add native Bedrock Converse streamEvents events

## 1.3.9

### Patch Changes

- [#10743](https://github.com/langchain-ai/langchainjs/pull/10743) [`6e4337f`](https://github.com/langchain-ai/langchainjs/commit/6e4337fec1a7707c1a1c709a7b6aa0c5efb7b11d) Thanks [@Zelys-DFKH](https://github.com/Zelys-DFKH)! - fix(aws): add claude-haiku-4 to supportedToolChoiceValuesForModel

## 1.3.8

### Patch Changes

- [#10653](https://github.com/langchain-ai/langchainjs/pull/10653) [`e8d72d3`](https://github.com/langchain-ai/langchainjs/commit/e8d72d301d65f5e4e4dca1c237347736680d0ca8) Thanks [@muhammadosama984](https://github.com/muhammadosama984)! - fix(aws): preserve Bedrock tool call identity in callback-streamed chunks

## 1.3.7

### Patch Changes

- [#10811](https://github.com/langchain-ai/langchainjs/pull/10811) [`f307fe1`](https://github.com/langchain-ai/langchainjs/commit/f307fe1090af8f2c55f553c1df2ce5d956be6f63) Thanks [@Genmin](https://github.com/Genmin)! - fix(aws): pass Bedrock Converse cache point TTL through message conversion

- [#10841](https://github.com/langchain-ai/langchainjs/pull/10841) [`27d71c3`](https://github.com/langchain-ai/langchainjs/commit/27d71c39d97ad22e601085c0818c71ddc0b202f2) Thanks [@hntrl](https://github.com/hntrl)! - fix(aws): align Bedrock prompt caching with Python behavior

  Add `cache_control` request handling for `ChatBedrockConverse` so cache points
  are applied at request time, and align Bedrock usage accounting by including
  cache read/write input tokens in `usage_metadata.input_tokens`.

## 1.3.6

### Patch Changes

- [#10839](https://github.com/langchain-ai/langchainjs/pull/10839) [`c0e8113`](https://github.com/langchain-ai/langchainjs/commit/c0e81131855c875526d5799bb8fd6a86147fd8fc) Thanks [@hntrl](https://github.com/hntrl)! - fix(aws): map Bedrock prompt cache usage metadata to input token details

  Include `cacheReadInputTokens` and `cacheWriteInputTokens` from Bedrock Converse
  responses in `usage_metadata.input_token_details` for both invoke and stream
  metadata handling.

## 1.3.5

### Patch Changes

- [#10688](https://github.com/langchain-ai/langchainjs/pull/10688) [`2ff51cf`](https://github.com/langchain-ai/langchainjs/commit/2ff51cf0688e45d5d237b2b435334b5fd987afa9) Thanks [@hntrl](https://github.com/hntrl)! - normalize Bedrock Converse object errors for tracing

## 1.3.4

### Patch Changes

- [#10658](https://github.com/langchain-ai/langchainjs/pull/10658) [`793bc69`](https://github.com/langchain-ai/langchainjs/commit/793bc69a8af8198de9d157c21070871660e6bb13) Thanks [@colifran](https://github.com/colifran)! - feat(aws): impute file name for document content blocks

## 1.3.3

### Patch Changes

- [#10409](https://github.com/langchain-ai/langchainjs/pull/10409) [`e3fb76b`](https://github.com/langchain-ai/langchainjs/commit/e3fb76b2b019c6aa033c960014d248c322c7d645) Thanks [@pawel-twardziak](https://github.com/pawel-twardziak)! - feat(aws): add defaultHeaders to ChatBedrockConverse

## 1.3.2

### Patch Changes

- [#10288](https://github.com/langchain-ai/langchainjs/pull/10288) [`93e6180`](https://github.com/langchain-ai/langchainjs/commit/93e6180be4a252b575ea0ec9d5f9cab2c3dcb637) Thanks [@hntrl](https://github.com/hntrl)! - feat(aws): Add bedrockApiKey, bedrockApiSecret, and bedrockApiSessionToken to ChatBedrockConverse
  - New constructor fields allow passing AWS credentials directly instead of relying solely on the default credential provider chain
  - Falls back to BEDROCK_AWS_ACCESS_KEY_ID, BEDROCK_AWS_SECRET_ACCESS_KEY, and BEDROCK_AWS_SESSION_TOKEN environment variables
  - Explicit `credentials` field still takes highest priority

## 1.3.1

### Patch Changes

- [#10213](https://github.com/langchain-ai/langchainjs/pull/10213) [`e0b661e`](https://github.com/langchain-ai/langchainjs/commit/e0b661e07f3357ca4dff5a7cf061df76c57965c5) Thanks [@colifran](https://github.com/colifran)! - feat(aws): implement standard schema support for structured output

## 1.3.0

### Minor Changes

- [#10150](https://github.com/langchain-ai/langchainjs/pull/10150) [`4fe6aa3`](https://github.com/langchain-ai/langchainjs/commit/4fe6aa31b50556e183a61737f60c8bef31d0e72b) Thanks [@hntrl](https://github.com/hntrl)! - feat(aws): Add video and audio content block support for ChatBedrockConverse input messages
  - Convert standard multimodal video/audio blocks (base64, Uint8Array, data URL, S3 URI) to Bedrock's native format
  - Pass through native Bedrock video/audio blocks unchanged
  - Adds support for all Bedrock video formats (flv, mkv, mov, mp4, mpeg, mpg, three_gp, webm, wmv) and audio formats (aac, flac, m4a, mka, mkv, mp3, mp4, mpeg, mpga, ogg, opus, pcm, wav, webm, x-aac)

### Patch Changes

- [#10106](https://github.com/langchain-ai/langchainjs/pull/10106) [`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc) Thanks [@hntrl](https://github.com/hntrl)! - Add package version metadata to runnable traces. Each package now stamps its version in `this.metadata.versions` at construction time, making version info available in LangSmith trace metadata.

## 1.2.5

### Patch Changes

- [#10108](https://github.com/langchain-ai/langchainjs/pull/10108) [`e7576ee`](https://github.com/langchain-ai/langchainjs/commit/e7576ee9e6408c399c08d271db43f63e622da10f) Thanks [@hntrl](https://github.com/hntrl)! - fix: replace retired Anthropic model IDs with active replacements
  - Update default model in ChatAnthropic from `claude-3-5-sonnet-latest` to `claude-sonnet-4-5-20250929`
  - Regenerate model profiles with latest data from models.dev API
  - Replace retired `claude-3-5-haiku-20241022`, `claude-3-7-sonnet-20250219`, `claude-3-5-sonnet-20240620`, and `claude-3-5-sonnet-20241022` in tests, docstrings, and examples

## 1.2.4

### Patch Changes

- [#10080](https://github.com/langchain-ai/langchainjs/pull/10080) [`b583729`](https://github.com/langchain-ai/langchainjs/commit/b583729e99cf0c035630f6b311c4d069a1980cca) Thanks [@hntrl](https://github.com/hntrl)! - Add string-model constructor overloads for chat models (with supporting tests where applicable).

## 1.2.3

### Patch Changes

- [#9976](https://github.com/langchain-ai/langchainjs/pull/9976) [`c67e8a3`](https://github.com/langchain-ai/langchainjs/commit/c67e8a34412855a28f760ac80468865ad206b0d4) Thanks [@akintunero](https://github.com/akintunero)! - Add `modelParameters` and `dimensions` to `BedrockEmbeddings` request payload.

## 1.2.2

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

## 1.2.1

### Patch Changes

- [#9828](https://github.com/langchain-ai/langchainjs/pull/9828) [`85f16ac`](https://github.com/langchain-ai/langchainjs/commit/85f16ace27e1af568be2e779de966f63f8791602) Thanks [@Oscar-Umana](https://github.com/Oscar-Umana)! - fix: map cache points in ToolMessage outside of tool result content block

## 1.2.0

### Minor Changes

- [#9785](https://github.com/langchain-ai/langchainjs/pull/9785) [`01aae02`](https://github.com/langchain-ai/langchainjs/commit/01aae02d9f7253b1f0aea76e4ac614aff24f2370) Thanks [@tinque](https://github.com/tinque)! - Add support for AWS Bedrock service tiers (Priority, Standard, Flex) to the Converse API, aligned with the Python LangChain implementation.

### Patch Changes

- [#9777](https://github.com/langchain-ai/langchainjs/pull/9777) [`3efe79c`](https://github.com/langchain-ai/langchainjs/commit/3efe79c62ff2ffe0ada562f7eecd85be074b649a) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix(core): properly elevate reasoning tokens

- [#9766](https://github.com/langchain-ai/langchainjs/pull/9766) [`5ef217e`](https://github.com/langchain-ai/langchainjs/commit/5ef217e6dc2039588d345b15210c835ec8e75ae5) Thanks [@hntrl](https://github.com/hntrl)! - target standard content trigger appropriately

## 1.1.1

### Patch Changes

- [#9701](https://github.com/langchain-ai/langchainjs/pull/9701) [`9ac29de`](https://github.com/langchain-ai/langchainjs/commit/9ac29de3d3f70c75933913d94ad9a47c6ce39c1d) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix(langchain-aws): add support for Amazon Nova embedding models

## 1.1.0

### Minor Changes

- [#9129](https://github.com/langchain-ai/langchainjs/pull/9129) [`6f8fa47`](https://github.com/langchain-ai/langchainjs/commit/6f8fa47388fd5c5d2bc8476e29349720d8fe7784) Thanks [@tinque](https://github.com/tinque)! - feat(aws): allow bedrock Application Inference Profile

## 1.0.3

### Patch Changes

- [#9416](https://github.com/langchain-ai/langchainjs/pull/9416) [`0fe9beb`](https://github.com/langchain-ai/langchainjs/commit/0fe9bebee6710f719e47f913eec1ec4f638e4de4) Thanks [@hntrl](https://github.com/hntrl)! - fix 'moduleResultion: "node"' compatibility

## 1.0.2

### Patch Changes

- [#9382](https://github.com/langchain-ai/langchainjs/pull/9382) [`f464366`](https://github.com/langchain-ai/langchainjs/commit/f4643668158a702d086da1defcbfd6ee3f050810) Thanks [@deepansh946](https://github.com/deepansh946)! - fix handling of multiple tool types in convertToConverseTools fn

## 1.0.1

### Patch Changes

- bce4e45: fix(aws): conditional inference config and system message | ChatBedrockConverse

## 1.0.0

This release updates the package for compatibility with LangChain v1.0. See the v1.0 [release notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1) for details on what's new.

## 0.1.15

### Patch Changes

- 4a3f5af: Support passing of Bedrock guardrails parameter (#8471)
