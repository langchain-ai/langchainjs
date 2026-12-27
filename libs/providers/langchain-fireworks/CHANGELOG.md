# @langchain/fireworks

## 0.2.31

### Patch Changes

- Updated dependencies [[`7638b17`](https://github.com/langchain-ai/langchainjs/commit/7638b17c5a99d49aa1201205b5161ab7e8f97493)]:
  - @langchain/openai@1.9.1

## 0.2.30

### Patch Changes

- Updated dependencies [[`99f5f78`](https://github.com/langchain-ai/langchainjs/commit/99f5f78d8c59356c999351d0b6240bb393f68797), [`ffaf841`](https://github.com/langchain-ai/langchainjs/commit/ffaf841518a6591600f56d3777cbf8e0cf80f108), [`b160027`](https://github.com/langchain-ai/langchainjs/commit/b160027263a58297a735bb37f74d8a8a18784500)]:
  - @langchain/openai@1.9.0

## 0.2.29

### Patch Changes

- [#12496](https://github.com/langchain-ai/langchainjs/pull/12496) [`304b245`](https://github.com/langchain-ai/langchainjs/commit/304b2453d972ed5e290639e3c2ec012fa7916f14) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - feat(fireworks): require a finish signal by default

  `ChatFireworks` now throws a retryable `IncompleteStreamError` when a stream ends without a finish reason, instead of returning the partial reply as complete. Set `requireFinishSignal: false` to turn it off.

- [#11693](https://github.com/langchain-ai/langchainjs/pull/11693) [`53fbc61`](https://github.com/langchain-ai/langchainjs/commit/53fbc61e8c0fc20e459d028c8fa0b3de7e4a07b8) Thanks [@byhow](https://github.com/byhow)! - Restore the `configuration` option on the input types

  `configuration` moved from `OpenAIChatInput` to `BaseChatOpenAIFields` in
  `@langchain/openai`, so these packages' input interfaces lost the field while
  their constructors still read `fields.configuration`. It is now picked up from
  the constructor or interface that owns it.

  OpenAI completion methods now accept streaming-or-non-streaming request unions
  while preserving their specific return types for callers that know the mode.

  `ChatTogetherAI.lc_aliases` is now typed `Record<string, string>`, matching
  the `@langchain/openai` class it overrides.

- Updated dependencies [[`50e9468`](https://github.com/langchain-ai/langchainjs/commit/50e9468a68b46e0f0f88a36db8c9f399d3a13845), [`38ee96f`](https://github.com/langchain-ai/langchainjs/commit/38ee96fcab1dc1931169f445944291cf80aaf66a), [`53fbc61`](https://github.com/langchain-ai/langchainjs/commit/53fbc61e8c0fc20e459d028c8fa0b3de7e4a07b8)]:
  - @langchain/openai@1.8.8

## 0.2.28

### Patch Changes

- Updated dependencies [[`8dc483d`](https://github.com/langchain-ai/langchainjs/commit/8dc483d2769eadbfed855232e844d959649b9fae), [`2a61272`](https://github.com/langchain-ai/langchainjs/commit/2a61272004476b21dfb7e087db58dc60b6b7db6c)]:
  - @langchain/openai@1.8.7

## 0.2.27

### Patch Changes

- Updated dependencies [[`12d3930`](https://github.com/langchain-ai/langchainjs/commit/12d39305d21b745abdd28ece9931cc628e6edc15), [`aa51f22`](https://github.com/langchain-ai/langchainjs/commit/aa51f2288592a27fc604a8af245a4ba97fa8f1c6)]:
  - @langchain/openai@1.8.6

## 0.2.26

### Patch Changes

- Updated dependencies [[`bbf8a1a`](https://github.com/langchain-ai/langchainjs/commit/bbf8a1af2c668223fd7ac570f0f5b3a4318e3095)]:
  - @langchain/openai@1.8.5

## 0.2.25

### Patch Changes

- Updated dependencies [[`9920d4b`](https://github.com/langchain-ai/langchainjs/commit/9920d4b33dee5bc0cfb33d859246edf8973c86eb)]:
  - @langchain/openai@1.8.4

## 0.2.24

### Patch Changes

- Updated dependencies [[`e92e44d`](https://github.com/langchain-ai/langchainjs/commit/e92e44d738a394a6b7325978858b3c35d7a7c88a)]:
  - @langchain/openai@1.8.3

## 0.2.23

### Patch Changes

- Updated dependencies [[`a7c960f`](https://github.com/langchain-ai/langchainjs/commit/a7c960fd1a1fa3d32717965311168667980e77a3)]:
  - @langchain/openai@1.8.2

## 0.2.22

### Patch Changes

- Updated dependencies [[`0c268f5`](https://github.com/langchain-ai/langchainjs/commit/0c268f53cadcddf6884162ed608333224c05868d), [`8103487`](https://github.com/langchain-ai/langchainjs/commit/8103487c55784c5befd84c1bc803546f720f806e)]:
  - @langchain/openai@1.8.1

## 0.2.21

### Patch Changes

- Updated dependencies [[`b5135cc`](https://github.com/langchain-ai/langchainjs/commit/b5135cc189adbf313f4e92c1527f96a40a546977)]:
  - @langchain/openai@1.8.0

## 0.2.20

### Patch Changes

- Updated dependencies [[`95b191b`](https://github.com/langchain-ai/langchainjs/commit/95b191b1928ee8f4e20e51aa821f5c5fd4b8b3da)]:
  - @langchain/openai@1.7.1

## 0.2.19

### Patch Changes

- Updated dependencies [[`2caf64d`](https://github.com/langchain-ai/langchainjs/commit/2caf64da3f02730f3cd2aab0c15de6eab41a01da)]:
  - @langchain/openai@1.7.0

## 0.2.18

### Patch Changes

- Updated dependencies [[`d71c542`](https://github.com/langchain-ai/langchainjs/commit/d71c542fb1d9cd1ceb310a4759591c024cf0d57d)]:
  - @langchain/openai@1.6.3

## 0.2.17

### Patch Changes

- Updated dependencies [[`4109812`](https://github.com/langchain-ai/langchainjs/commit/41098120e01596743a588c149230a3580729c289), [`4109812`](https://github.com/langchain-ai/langchainjs/commit/41098120e01596743a588c149230a3580729c289)]:
  - @langchain/openai@1.6.2

## 0.2.16

### Patch Changes

- Updated dependencies [[`bbed273`](https://github.com/langchain-ai/langchainjs/commit/bbed27359a9b355ff9fab478c6b2fe7bf2eb1a4a)]:
  - @langchain/openai@1.6.1

## 0.2.15

### Patch Changes

- Updated dependencies [[`663b9a2`](https://github.com/langchain-ai/langchainjs/commit/663b9a2076c5b274435c77524ad7730450b34f34), [`5d509ad`](https://github.com/langchain-ai/langchainjs/commit/5d509ad4b8a5ed9dd4b83020b4c103ac8a69859c)]:
  - @langchain/openai@1.6.0

## 0.2.14

### Patch Changes

- Updated dependencies [[`fb13e5d`](https://github.com/langchain-ai/langchainjs/commit/fb13e5d9b3f4da853973c4ac0be199dada20f94d), [`a9ada85`](https://github.com/langchain-ai/langchainjs/commit/a9ada857f22c4b746801e7723ffaa4c4d59db771), [`8ea9a0b`](https://github.com/langchain-ai/langchainjs/commit/8ea9a0b02a04fa59a6386a3f54c72c96b65546be)]:
  - @langchain/openai@1.5.14

## 0.2.13

### Patch Changes

- Updated dependencies [[`ffebdc2`](https://github.com/langchain-ai/langchainjs/commit/ffebdc2f00f3290d19f85e5afd6a297920ae584c)]:
  - @langchain/openai@1.5.13

## 0.2.12

### Patch Changes

- Updated dependencies [[`6bd3a18`](https://github.com/langchain-ai/langchainjs/commit/6bd3a182a4dc558f3a5d3c87da69f17d9a35f934), [`7d6e1b0`](https://github.com/langchain-ai/langchainjs/commit/7d6e1b098723690bd1b98bc36ed18c75fa5a85ed), [`80c5c93`](https://github.com/langchain-ai/langchainjs/commit/80c5c934d7768c842598c808b2c13a0a1b03e96a)]:
  - @langchain/openai@1.5.12

## 0.2.12-rc.0

### Patch Changes

- Updated dependencies [[`80c5c93`](https://github.com/langchain-ai/langchainjs/commit/80c5c934d7768c842598c808b2c13a0a1b03e96a)]:
  - @langchain/openai@1.5.12-rc.0

## 0.2.11

### Patch Changes

- Updated dependencies [[`53dbfc2`](https://github.com/langchain-ai/langchainjs/commit/53dbfc2fa033250fe7b711d7c3c8f6e7bfea9216)]:
  - @langchain/openai@1.5.11

## 0.2.10

### Patch Changes

- Updated dependencies [[`c26c87e`](https://github.com/langchain-ai/langchainjs/commit/c26c87e41bccd01111e170c32ba1e5eec94ba3a6)]:
  - @langchain/openai@1.5.10

## 0.2.9

### Patch Changes

- Updated dependencies [[`5c9fdf2`](https://github.com/langchain-ai/langchainjs/commit/5c9fdf2f0339deb92db84eaa838cf35c7dcdb027), [`fe8eec1`](https://github.com/langchain-ai/langchainjs/commit/fe8eec1915cc5580b8e7a2f3d4f68fe5e577d641), [`5c9fdf2`](https://github.com/langchain-ai/langchainjs/commit/5c9fdf2f0339deb92db84eaa838cf35c7dcdb027)]:
  - @langchain/openai@1.5.9

## 0.2.8

### Patch Changes

- [#11342](https://github.com/langchain-ai/langchainjs/pull/11342) [`3b0e4c4`](https://github.com/langchain-ai/langchainjs/commit/3b0e4c48a31811031a460c4d95519a7c1163dc41) Thanks [@thushanth-bengre-langchain](https://github.com/thushanth-bengre-langchain)! - fix(fireworks): stop retrying deterministic embeddings failures

  `FireworksEmbeddings` threw errors with the HTTP status buried in the message text, so nothing downstream could act on it and a bad API key was retried to exhaustion on every embed call. The status is now available on the error, and failures are marked retryable or not using `stampRetryable` from `@langchain/core`. Error messages are unchanged.

  `ChatFireworks` and `Fireworks` already inherit marking from `@langchain/openai`.

  Also forwards a per-call `maxRetries` to the retry loop, so a surrounding retry loop such as `modelRetryMiddleware` can take over instead of the two multiplying against each other.

  The `@langchain/core` peer range moves from `^1.0.0` to `workspace:^`, since this release depends on `stampRetryable`.

- Updated dependencies [[`3b0e4c4`](https://github.com/langchain-ai/langchainjs/commit/3b0e4c48a31811031a460c4d95519a7c1163dc41)]:
  - @langchain/openai@1.5.8

## 0.2.7

### Patch Changes

- Updated dependencies [[`3fe4c43`](https://github.com/langchain-ai/langchainjs/commit/3fe4c43ce3399ebf2391ed612d78fedcd3ea5ec6)]:
  - @langchain/openai@1.5.7

## 0.2.6

### Patch Changes

- [#11305](https://github.com/langchain-ai/langchainjs/pull/11305) [`e654022`](https://github.com/langchain-ai/langchainjs/commit/e654022e291b8dae54504ac2d1a3232332406723) Thanks [@jacoblee93](https://github.com/jacoblee93)! - Add LangSmith Gateway environment configuration to OpenAI, Anthropic, and Fireworks chat models.

- Updated dependencies [[`e654022`](https://github.com/langchain-ai/langchainjs/commit/e654022e291b8dae54504ac2d1a3232332406723)]:
  - @langchain/openai@1.5.6

## 0.2.5

### Patch Changes

- Updated dependencies [[`a9f123a`](https://github.com/langchain-ai/langchainjs/commit/a9f123a49c1c50fd32d54fe4cb15963d21252d5d), [`09e7f6d`](https://github.com/langchain-ai/langchainjs/commit/09e7f6d3408323fee5e19fc9af277114b1e8c89d)]:
  - @langchain/openai@1.5.5

## 0.2.4

### Patch Changes

- Updated dependencies [[`988ca7d`](https://github.com/langchain-ai/langchainjs/commit/988ca7dc9f1debd48278c6e888553e11c7845ca3)]:
  - @langchain/openai@1.5.4

## 0.2.3

### Patch Changes

- Updated dependencies [[`3205b35`](https://github.com/langchain-ai/langchainjs/commit/3205b35ac83037a2fff2998f16a66b5126b306f8)]:
  - @langchain/openai@1.5.3

## 0.2.2

### Patch Changes

- Updated dependencies [[`05936ab`](https://github.com/langchain-ai/langchainjs/commit/05936ab45ce1bbb04b955c3ebdd03dc1451b655c), [`798cb70`](https://github.com/langchain-ai/langchainjs/commit/798cb705222f43759e94d02a790ebb706ef2f099), [`80c790b`](https://github.com/langchain-ai/langchainjs/commit/80c790b593ad19668f1101f84f06c175db114909)]:
  - @langchain/openai@1.5.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`80b43ec`](https://github.com/langchain-ai/langchainjs/commit/80b43ecffe0701c3c375c407fb601cb452f708ef)]:
  - @langchain/openai@1.5.1

## 0.2.0

### Minor Changes

- [#10924](https://github.com/langchain-ai/langchainjs/pull/10924) [`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(fireworks): enable native OpenAI-compatible streamEvents events

### Patch Changes

- Updated dependencies [[`2e28115`](https://github.com/langchain-ai/langchainjs/commit/2e2811509d75af94f57cedcc3842f178f4c020d1)]:
  - @langchain/openai@1.5.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`3999fab`](https://github.com/langchain-ai/langchainjs/commit/3999fab55870c6eea22d6d90c08aa472f9b2fac3), [`fce9ab4`](https://github.com/langchain-ai/langchainjs/commit/fce9ab418901323618fdfaaa9fc350fa1c0d50e0)]:
  - @langchain/openai@1.4.7

## 0.1.4

### Patch Changes

- Updated dependencies [[`229a7ad`](https://github.com/langchain-ai/langchainjs/commit/229a7ad67b9a7ebd8df3ca451e0b8195bea0190e), [`36fb0ef`](https://github.com/langchain-ai/langchainjs/commit/36fb0ef1dc76c096dcfa0c777e10c9f9365a5240)]:
  - @langchain/openai@1.4.6

## 0.1.3

### Patch Changes

- Updated dependencies [[`dc20c0e`](https://github.com/langchain-ai/langchainjs/commit/dc20c0ecaad125d7e916813419548c068996d3c2), [`20a9abe`](https://github.com/langchain-ai/langchainjs/commit/20a9abea23ffacf4ae8dc9a7aeec217143bbdeb6)]:
  - @langchain/openai@1.4.5

## 0.1.2

### Patch Changes

- Updated dependencies [[`2301260`](https://github.com/langchain-ai/langchainjs/commit/2301260ae90ead5c5f725c8dae1487b6722607e2)]:
  - @langchain/openai@1.4.4

## 0.1.1

### Patch Changes

- Updated dependencies [[`6b8ef6c`](https://github.com/langchain-ai/langchainjs/commit/6b8ef6c95e061af47af206926598c983d878f72a)]:
  - @langchain/openai@1.4.3

## 0.1.0

### Minor Changes

- [#10594](https://github.com/langchain-ai/langchainjs/pull/10594) [`884c2d3`](https://github.com/langchain-ai/langchainjs/commit/884c2d3d1b2c49225d73ddec2235ad174db36f86) Thanks [@christian-bromann](https://github.com/christian-bromann)! - feat(fireworks): extract standalone provider package

### Patch Changes

- Updated dependencies [[`d6bf4fc`](https://github.com/langchain-ai/langchainjs/commit/d6bf4fc91b2c2eb931bf3bc7606b1817632bc8c1)]:
  - @langchain/openai@1.4.2

## 1.0.0

Initial release of the standalone Fireworks provider package for LangChain.js.
