# @langchain/openrouter

## 0.4.31

### Patch Changes

- Updated dependencies [[`7638b17`](https://github.com/langchain-ai/langchainjs/commit/7638b17c5a99d49aa1201205b5161ab7e8f97493)]:
  - @langchain/openai@1.9.1

## 0.4.30

### Patch Changes

- Updated dependencies [[`99f5f78`](https://github.com/langchain-ai/langchainjs/commit/99f5f78d8c59356c999351d0b6240bb393f68797), [`ffaf841`](https://github.com/langchain-ai/langchainjs/commit/ffaf841518a6591600f56d3777cbf8e0cf80f108), [`b160027`](https://github.com/langchain-ai/langchainjs/commit/b160027263a58297a735bb37f74d8a8a18784500)]:
  - @langchain/openai@1.9.0

## 0.4.29

### Patch Changes

- [#11808](https://github.com/langchain-ai/langchainjs/pull/11808) [`82f6e60`](https://github.com/langchain-ai/langchainjs/commit/82f6e60c4e638d4e20fbd55804de9e84a87dc329) Thanks [@byhow](https://github.com/byhow)! - Remove dead code from the `streamEvents` path

  - `_streamChatModelEvents` read `options.streamUsage`, which no call-options
    type declares. The read was also dead: the constructor always sets
    `this.streamUsage` to a boolean (default `true`), so the per-call value was
    never consulted. It now reads `this.streamUsage` alone.
  - The stream converter copied `delta.reasoning` into `delta.reasoning_content`,
    a field OpenRouter does not send in responses. The core converter already
    reads `reasoning_content ?? reasoning`, so the copy changed nothing and is
    removed.

  No behaviour change.

- Updated dependencies [[`50e9468`](https://github.com/langchain-ai/langchainjs/commit/50e9468a68b46e0f0f88a36db8c9f399d3a13845), [`38ee96f`](https://github.com/langchain-ai/langchainjs/commit/38ee96fcab1dc1931169f445944291cf80aaf66a), [`53fbc61`](https://github.com/langchain-ai/langchainjs/commit/53fbc61e8c0fc20e459d028c8fa0b3de7e4a07b8)]:
  - @langchain/openai@1.8.8

## 0.4.28

### Patch Changes

- [#12480](https://github.com/langchain-ai/langchainjs/pull/12480) [`1a3e61b`](https://github.com/langchain-ai/langchainjs/commit/1a3e61b183d247cf30d17adc7f39a2d7bbd53cfd) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - chore(openrouter): refresh model profiles from models.dev

  Removes profiles for 128 retired models that models.dev no longer lists. Their `profile` is now empty, so features that need profile data, such as fractional limits in `summarizationMiddleware`, no longer work with them.

- Updated dependencies [[`8dc483d`](https://github.com/langchain-ai/langchainjs/commit/8dc483d2769eadbfed855232e844d959649b9fae), [`2a61272`](https://github.com/langchain-ai/langchainjs/commit/2a61272004476b21dfb7e087db58dc60b6b7db6c)]:
  - @langchain/openai@1.8.7

## 0.4.27

### Patch Changes

- Updated dependencies [[`12d3930`](https://github.com/langchain-ai/langchainjs/commit/12d39305d21b745abdd28ece9931cc628e6edc15), [`aa51f22`](https://github.com/langchain-ai/langchainjs/commit/aa51f2288592a27fc604a8af245a4ba97fa8f1c6)]:
  - @langchain/openai@1.8.6

## 0.4.26

### Patch Changes

- [#12252](https://github.com/langchain-ai/langchainjs/pull/12252) [`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - Set `normalized_finish_reason` in `response_metadata` on `invoke` and streamed results (`error` normalizes to `error`); unmapped values normalize to `other`.
- Updated dependencies [[`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095)]:
  - @langchain/openai@1.8.5

## 0.4.25

### Patch Changes

- Updated dependencies [[`9920d4b`](https://github.com/langchain-ai/langchainjs/commit/9920d4b33dee5bc0cfb33d859246edf8973c86eb)]:
  - @langchain/openai@1.8.4

## 0.4.24

### Patch Changes

- Updated dependencies [[`e92e44d`](https://github.com/langchain-ai/langchainjs/commit/e92e44d738a394a6b7325978858b3c35d7a7c88a)]:
  - @langchain/openai@1.8.3

## 0.4.23

### Patch Changes

- Updated dependencies [[`a7c960f`](https://github.com/langchain-ai/langchainjs/commit/a7c960fd1a1fa3d32717965311168667980e77a3)]:
  - @langchain/openai@1.8.2

## 0.4.22

### Patch Changes

- Updated dependencies [[`0c268f5`](https://github.com/langchain-ai/langchainjs/commit/0c268f53cadcddf6884162ed608333224c05868d), [`8103487`](https://github.com/langchain-ai/langchainjs/commit/8103487c55784c5befd84c1bc803546f720f806e)]:
  - @langchain/openai@1.8.1

## 0.4.21

### Patch Changes

- Updated dependencies [[`b5135cc`](https://github.com/langchain-ai/langchainjs/commit/b5135cc189adbf313f4e92c1527f96a40a546977)]:
  - @langchain/openai@1.8.0

## 0.4.20

### Patch Changes

- Updated dependencies [[`95b191b`](https://github.com/langchain-ai/langchainjs/commit/95b191b1928ee8f4e20e51aa821f5c5fd4b8b3da)]:
  - @langchain/openai@1.7.1

## 0.4.19

### Patch Changes

- Updated dependencies [[`2caf64d`](https://github.com/langchain-ai/langchainjs/commit/2caf64da3f02730f3cd2aab0c15de6eab41a01da)]:
  - @langchain/openai@1.7.0

## 0.4.18

### Patch Changes

- Updated dependencies [[`d71c542`](https://github.com/langchain-ai/langchainjs/commit/d71c542fb1d9cd1ceb310a4759591c024cf0d57d)]:
  - @langchain/openai@1.6.3

## 0.4.17

### Patch Changes

- Updated dependencies [[`4109812`](https://github.com/langchain-ai/langchainjs/commit/41098120e01596743a588c149230a3580729c289), [`4109812`](https://github.com/langchain-ai/langchainjs/commit/41098120e01596743a588c149230a3580729c289)]:
  - @langchain/openai@1.6.2

## 0.4.16

### Patch Changes

- Updated dependencies [[`bbed273`](https://github.com/langchain-ai/langchainjs/commit/bbed27359a9b355ff9fab478c6b2fe7bf2eb1a4a)]:
  - @langchain/openai@1.6.1

## 0.4.15

### Patch Changes

- Updated dependencies [[`663b9a2`](https://github.com/langchain-ai/langchainjs/commit/663b9a2076c5b274435c77524ad7730450b34f34), [`5d509ad`](https://github.com/langchain-ai/langchainjs/commit/5d509ad4b8a5ed9dd4b83020b4c103ac8a69859c)]:
  - @langchain/openai@1.6.0

## 0.4.14

### Patch Changes

- Updated dependencies [[`fb13e5d`](https://github.com/langchain-ai/langchainjs/commit/fb13e5d9b3f4da853973c4ac0be199dada20f94d), [`a9ada85`](https://github.com/langchain-ai/langchainjs/commit/a9ada857f22c4b746801e7723ffaa4c4d59db771), [`8ea9a0b`](https://github.com/langchain-ai/langchainjs/commit/8ea9a0b02a04fa59a6386a3f54c72c96b65546be)]:
  - @langchain/openai@1.5.14

## 0.4.13

### Patch Changes

- Updated dependencies [[`ffebdc2`](https://github.com/langchain-ai/langchainjs/commit/ffebdc2f00f3290d19f85e5afd6a297920ae584c)]:
  - @langchain/openai@1.5.13

## 0.4.12

### Patch Changes

- Updated dependencies [[`6bd3a18`](https://github.com/langchain-ai/langchainjs/commit/6bd3a182a4dc558f3a5d3c87da69f17d9a35f934), [`7d6e1b0`](https://github.com/langchain-ai/langchainjs/commit/7d6e1b098723690bd1b98bc36ed18c75fa5a85ed), [`80c5c93`](https://github.com/langchain-ai/langchainjs/commit/80c5c934d7768c842598c808b2c13a0a1b03e96a)]:
  - @langchain/openai@1.5.12

## 0.4.12-rc.0

### Patch Changes

- Updated dependencies [[`80c5c93`](https://github.com/langchain-ai/langchainjs/commit/80c5c934d7768c842598c808b2c13a0a1b03e96a)]:
  - @langchain/openai@1.5.12-rc.0

## 0.4.11

### Patch Changes

- Updated dependencies [[`53dbfc2`](https://github.com/langchain-ai/langchainjs/commit/53dbfc2fa033250fe7b711d7c3c8f6e7bfea9216)]:
  - @langchain/openai@1.5.11

## 0.4.10

### Patch Changes

- Updated dependencies [[`c26c87e`](https://github.com/langchain-ai/langchainjs/commit/c26c87e41bccd01111e170c32ba1e5eec94ba3a6)]:
  - @langchain/openai@1.5.10

## 0.4.9

### Patch Changes

- Updated dependencies [[`5c9fdf2`](https://github.com/langchain-ai/langchainjs/commit/5c9fdf2f0339deb92db84eaa838cf35c7dcdb027), [`fe8eec1`](https://github.com/langchain-ai/langchainjs/commit/fe8eec1915cc5580b8e7a2f3d4f68fe5e577d641), [`5c9fdf2`](https://github.com/langchain-ai/langchainjs/commit/5c9fdf2f0339deb92db84eaa838cf35c7dcdb027)]:
  - @langchain/openai@1.5.9

## 0.4.8

### Patch Changes

- Updated dependencies [[`3b0e4c4`](https://github.com/langchain-ai/langchainjs/commit/3b0e4c48a31811031a460c4d95519a7c1163dc41)]:
  - @langchain/openai@1.5.8

## 0.4.7

### Patch Changes

- Updated dependencies [[`3fe4c43`](https://github.com/langchain-ai/langchainjs/commit/3fe4c43ce3399ebf2391ed612d78fedcd3ea5ec6)]:
  - @langchain/openai@1.5.7

## 0.4.6

### Patch Changes

- Updated dependencies [[`e654022`](https://github.com/langchain-ai/langchainjs/commit/e654022e291b8dae54504ac2d1a3232332406723)]:
  - @langchain/openai@1.5.6

## 0.4.5

### Patch Changes

- Updated dependencies [[`a9f123a`](https://github.com/langchain-ai/langchainjs/commit/a9f123a49c1c50fd32d54fe4cb15963d21252d5d), [`09e7f6d`](https://github.com/langchain-ai/langchainjs/commit/09e7f6d3408323fee5e19fc9af277114b1e8c89d)]:
  - @langchain/openai@1.5.5

## 0.4.4

### Patch Changes

- Updated dependencies [[`988ca7d`](https://github.com/langchain-ai/langchainjs/commit/988ca7dc9f1debd48278c6e888553e11c7845ca3)]:
  - @langchain/openai@1.5.4

## 0.4.3

### Patch Changes

- Updated dependencies [[`3205b35`](https://github.com/langchain-ai/langchainjs/commit/3205b35ac83037a2fff2998f16a66b5126b306f8)]:
  - @langchain/openai@1.5.3

## 0.4.2

### Patch Changes

- [#10674](https://github.com/langchain-ai/langchainjs/pull/10674) [`f017708`](https://github.com/langchain-ai/langchainjs/commit/f01770895c06621b469a6c6b5244747f6efdfbf7) Thanks [@christian-bromann](https://github.com/christian-bromann)! - fix: classify provider 429s before retrying

- Updated dependencies [[`05936ab`](https://github.com/langchain-ai/langchainjs/commit/05936ab45ce1bbb04b955c3ebdd03dc1451b655c), [`798cb70`](https://github.com/langchain-ai/langchainjs/commit/798cb705222f43759e94d02a790ebb706ef2f099), [`80c790b`](https://github.com/langchain-ai/langchainjs/commit/80c790b593ad19668f1101f84f06c175db114909)]:
  - @langchain/openai@1.5.2

## 0.4.1

### Patch Changes

- Updated dependencies [[`80b43ec`](https://github.com/langchain-ai/langchainjs/commit/80b43ecffe0701c3c375c407fb601cb452f708ef)]:
  - @langchain/openai@1.5.1

## 0.4.0

### Minor Changes

- [#10924](https://github.com/langchain-ai/langchainjs/pull/10924) [`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(openrouter): add native streamEvents event conversion

### Patch Changes

- Updated dependencies [[`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1)]:
  - @langchain/openai@1.5.0

## 0.3.0

### Minor Changes

- [#10666](https://github.com/langchain-ai/langchainjs/pull/10666) [`2bb55b0`](https://github.com/langchain-ai/langchainjs/commit/2bb55b053f49f89e81e3252a7af08e86d71ddd95) Thanks [@hnustwjj](https://github.com/hnustwjj)! - feat(openrouter): surface reasoning content as v1 standard content blocks

  `convertOpenRouterResponseToBaseMessage` and
  `convertOpenRouterDeltaToBaseMessageChunk` now copy OpenRouter's
  `reasoning` (flat string) and `reasoning_details` (structured array) fields
  onto `additional_kwargs.reasoning_content` / `additional_kwargs.reasoning_details`.
  A new `ChatOpenRouterTranslator` is registered in `@langchain/core` under
  the `"openrouter"` provider key so `AIMessage.contentBlocks` emits standard
  `{type: "reasoning"}` blocks alongside text and tool calls.

  Previously, reasoning text returned by reasoning-capable models routed
  through OpenRouter (DeepSeek R1, Minimax M2, Claude extended thinking,
  o-series, etc.) was silently dropped: only the `reasoning_tokens` count
  was preserved via `usage_metadata`. Consumers using standard content blocks
  (including the frontend agent UI patterns shown in the docs) could not
  display the model's chain of thought.

### Patch Changes

- [#10832](https://github.com/langchain-ai/langchainjs/pull/10832) [`1b24369`](https://github.com/langchain-ai/langchainjs/commit/1b24369a970ad6f56f1f428027f48601f87e62eb) Thanks [@info-arnav](https://github.com/info-arnav)! - fix(core, openrouter): make CJS default re-exports callable

- Updated dependencies [[`3999fab`](https://github.com/langchain-ai/langchainjs/commit/3999fab55870c6eea22d6d90c08aa472f9b2fac3), [`fce9ab4`](https://github.com/langchain-ai/langchainjs/commit/fce9ab418901323618fdfaaa9fc350fa1c0d50e0)]:
  - @langchain/openai@1.4.7

## 0.2.5

### Patch Changes

- Updated dependencies [[`229a7ad`](https://github.com/langchain-ai/langchainjs/commit/229a7ad67b9a7ebd8df3ca451e0b8195bea0190e), [`36fb0ef`](https://github.com/langchain-ai/langchainjs/commit/36fb0ef1dc76c096dcfa0c777e10c9f9365a5240)]:
  - @langchain/openai@1.4.6

## 0.2.4

### Patch Changes

- [#10812](https://github.com/langchain-ai/langchainjs/pull/10812) [`67ba9f8`](https://github.com/langchain-ai/langchainjs/commit/67ba9f8217e31da6b4d513f91fc6d83109b8b706) Thanks [@open-swe](https://github.com/apps/open-swe)! - feat(openrouter): add `sessionId` and `trace` request fields

## 0.2.3

### Patch Changes

- Updated dependencies [[`dc20c0e`](https://github.com/langchain-ai/langchainjs/commit/dc20c0ecaad125d7e916813419548c068996d3c2), [`20a9abe`](https://github.com/langchain-ai/langchainjs/commit/20a9abea23ffacf4ae8dc9a7aeec217143bbdeb6)]:
  - @langchain/openai@1.4.5

## 0.2.2

### Patch Changes

- Updated dependencies [[`2301260`](https://github.com/langchain-ai/langchainjs/commit/2301260ae90ead5c5f725c8dae1487b6722607e2)]:
  - @langchain/openai@1.4.4

## 0.2.1

### Patch Changes

- Updated dependencies [[`6b8ef6c`](https://github.com/langchain-ai/langchainjs/commit/6b8ef6c95e061af47af206926598c983d878f72a)]:
  - @langchain/openai@1.4.3

## 0.2.0

### Minor Changes

- [#10559](https://github.com/langchain-ai/langchainjs/pull/10559) [`17aedaa`](https://github.com/langchain-ai/langchainjs/commit/17aedaabfca680a9f8bb8f858395ee1ee4f152a1) Thanks [@mdrxy](https://github.com/mdrxy)! - Add `appCategories` field for OpenRouter marketplace attribution (`X-OpenRouter-Categories` header) and update default `siteUrl`/`siteName` values. Attribution headers are now only sent when set.

### Patch Changes

- Updated dependencies [[`d6bf4fc`](https://github.com/langchain-ai/langchainjs/commit/d6bf4fc91b2c2eb931bf3bc7606b1817632bc8c1)]:
  - @langchain/openai@1.4.2

## 0.1.10

### Patch Changes

- Updated dependencies [[`9270c48`](https://github.com/langchain-ai/langchainjs/commit/9270c48d7a95db6e7e2570a7e681c94479a673d0)]:
  - @langchain/openai@1.4.1

## 0.1.9

### Patch Changes

- Updated dependencies [[`5552999`](https://github.com/langchain-ai/langchainjs/commit/555299917c90322e25d7671bad2e20c9b104bad6)]:
  - @langchain/openai@1.4.0

## 0.1.8

### Patch Changes

- Updated dependencies [[`478652c`](https://github.com/langchain-ai/langchainjs/commit/478652c01cdae0703415febd250b6c2656b36410), [`52e501b`](https://github.com/langchain-ai/langchainjs/commit/52e501b44ee54ace1889ec9149a3617c4409db51)]:
  - @langchain/openai@1.3.1

## 0.1.7

### Patch Changes

- Updated dependencies [[`af9bbd3`](https://github.com/langchain-ai/langchainjs/commit/af9bbd3f48d96de8963f492ebbf75ca0762f7e57)]:
  - @langchain/openai@1.3.0

## 0.1.6

### Patch Changes

- Updated dependencies [[`aacbe87`](https://github.com/langchain-ai/langchainjs/commit/aacbe872014a6e089c188336520d91dcac2f0287)]:
  - @langchain/openai@1.2.13

## 0.1.5

### Patch Changes

- [#10215](https://github.com/langchain-ai/langchainjs/pull/10215) [`a68d354`](https://github.com/langchain-ai/langchainjs/commit/a68d354bc3557e990241d2cbfe36bfb9dcb11d14) Thanks [@colifran](https://github.com/colifran)! - feat(openrouter): implement standard schema support for structured output

- Updated dependencies [[`3682a8d`](https://github.com/langchain-ai/langchainjs/commit/3682a8d4e0ed0855a5283f26bcfd1c0415dde075)]:
  - @langchain/openai@1.2.12

## 0.1.4

### Patch Changes

- [#10106](https://github.com/langchain-ai/langchainjs/pull/10106) [`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc) Thanks [@hntrl](https://github.com/hntrl)! - Add package version metadata to runnable traces. Each package now stamps its version in `this.metadata.versions` at construction time, making version info available in LangSmith trace metadata.

- [#10156](https://github.com/langchain-ai/langchainjs/pull/10156) [`511d39d`](https://github.com/langchain-ai/langchainjs/commit/511d39d18846cdde2ae94678f5c1cf0ad3477079) Thanks [@kanweiwei](https://github.com/kanweiwei)! - fix(openrouter): pass stream chunks to handleLLMNewToken callback

- [#10106](https://github.com/langchain-ai/langchainjs/pull/10106) [`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc) Thanks [@hntrl](https://github.com/hntrl)! - Add string model constructor overload for ChatOpenRouter, e.g. `new ChatOpenRouter("openai/gpt-4o-mini", { apiKey: "..." })`.

- Updated dependencies [[`9f30267`](https://github.com/langchain-ai/langchainjs/commit/9f30267e95a2a42fac71f1d3674b84c5a190dbbc), [`f298a9b`](https://github.com/langchain-ai/langchainjs/commit/f298a9bdedff7bc2b0eb7f6b5e6b52fd3042a7b7)]:
  - @langchain/openai@1.2.11

## 0.1.3

### Patch Changes

- Updated dependencies [[`62ba83e`](https://github.com/langchain-ai/langchainjs/commit/62ba83edd5206c86d8da8d1b608a2493ee4f3da8)]:
  - @langchain/openai@1.2.10

## 0.1.2

### Patch Changes

- [#10109](https://github.com/langchain-ai/langchainjs/pull/10109) [`630890a`](https://github.com/langchain-ai/langchainjs/commit/630890a1f5b4a85054b2d0cfab41e8780da5e91e) Thanks [@hntrl](https://github.com/hntrl)! - feat(openrouter): default OpenRouter attribution headers

  `ChatOpenRouter` now sends `HTTP-Referer` and `X-Title` headers by default for OpenRouter app attribution. `siteUrl` defaults to `"https://docs.langchain.com/oss"` and `siteName` defaults to `"langchain"`. Users can still override both values.

## 0.1.1

### Patch Changes

- Updated dependencies [[`b583729`](https://github.com/langchain-ai/langchainjs/commit/b583729e99cf0c035630f6b311c4d069a1980cca)]:
  - @langchain/openai@1.2.9
