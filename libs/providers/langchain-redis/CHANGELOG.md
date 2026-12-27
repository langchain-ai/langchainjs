# @langchain/redis

## 1.2.0

### Minor Changes

- [#11821](https://github.com/langchain-ai/langchainjs/pull/11821) [`4caf2ca`](https://github.com/langchain-ai/langchainjs/commit/4caf2ca44b995fbc81a615f6644a577480e50442) Thanks [@byhow](https://github.com/byhow)! - Upgrade `@langchain/redis` from node-redis 4 to 6 and fix the client, schema, and search option types. If you pass in your own client, create it with node-redis 6 using the default RESP3 protocol.

## 1.1.3

### Patch Changes

- [#10872](https://github.com/langchain-ai/langchainjs/pull/10872) [`a640079`](https://github.com/langchain-ai/langchainjs/commit/a64007997a4940f51bba3c1c83dae89d1ccfb692) Thanks [@hntrl](https://github.com/hntrl)! - chore(deps): remove redundant @types/uuid declarations

  Remove `@types/uuid` from package manifests that rely on `@langchain/core/utils/uuid` or do not require uuid type stubs directly, and refresh the lockfile entries accordingly.

## 1.1.2

### Patch Changes

- [#10776](https://github.com/langchain-ai/langchainjs/pull/10776) [`20a9abe`](https://github.com/langchain-ai/langchainjs/commit/20a9abea23ffacf4ae8dc9a7aeec217143bbdeb6) Thanks [@hntrl](https://github.com/hntrl)! - fix(deps): remediate uuid vulnerability by removing direct uuid usage

## 1.1.1

### Patch Changes

- [#10701](https://github.com/langchain-ai/langchainjs/pull/10701) [`880e396`](https://github.com/langchain-ai/langchainjs/commit/880e3969ea643a2147777a4d5e8bd606a697edf7) Thanks [@hntrl](https://github.com/hntrl)! - fix(redis): improve RediSearch query escaping and filter validation
  - add shared query escaping and field validation helpers for Redis filter builders
  - apply escaping and type validation to `buildCustomQuery` tag/text/numeric paths
  - add regression tests covering escaped values, wildcard handling, and invalid filter inputs

## 1.1.0

### Minor Changes

- [#9240](https://github.com/langchain-ai/langchainjs/pull/9240) [`6c3cafe`](https://github.com/langchain-ai/langchainjs/commit/6c3cafe981f7e0aac2abd8938f8d3c8c7f1f26c6) Thanks [@tishun](https://github.com/tishun)! - feat(redis): add FluentRedisVectorStore with advanced pre-filtering for document metadata
  - Added `FluentRedisVectorStore` class with type-safe fluent filtering API
  - Added filter expression classes: `Tag`, `Num`, `Text`, `Geo`, `Timestamp`, `Custom`
  - Added `MetadataFieldSchema` array-based schema definition with automatic inference
  - Supports complex filter combinations with AND/OR logic and nesting
  - Existing `RedisVectorStore` preserved for backwards compatibility

## 1.0.1

### Patch Changes

- [#9416](https://github.com/langchain-ai/langchainjs/pull/9416) [`0fe9beb`](https://github.com/langchain-ai/langchainjs/commit/0fe9bebee6710f719e47f913eec1ec4f638e4de4) Thanks [@hntrl](https://github.com/hntrl)! - fix 'moduleResultion: "node"' compatibility

## 1.0.0

This release updates the package for compatibility with LangChain v1.0. See the v1.0 [release notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1) for details on what's new.

## 0.1.4

### Patch Changes

- 86d05ab: add supprt for custom schemas in vectorstore

## 0.1.3

### Patch Changes

- fd4691f: use `keyEncoder` instead of insecure cache key getter

## 0.1.2

### Patch Changes

- 3d235f9: support document deletion by ID in RedisVectorStore
