/**
 * Server-side SSRF protection for Node.js, from
 * [guarded-fetch](https://github.com/vercel-labs/guarded-fetch).
 *
 * The checks in `@langchain/core/utils/ssrf` only read how a URL is written.
 * These also resolve the hostname, reject private, loopback, link-local and
 * cloud metadata addresses, and pin the connection to the address that was
 * checked, so a public name that points at an internal host is blocked too.
 * `guardedFetch` re-checks every redirect hop.
 *
 * Requires Node.js 20.19 or later and the optional peer dependency
 * `guarded-fetch`.
 *
 * Defaults differ from `validateSafeUrl`: `http:` is allowed unless
 * `httpsOnly` is set, there is no option to allow private addresses, and
 * `trustedOrigins` skips every check for the listed origins, cloud metadata
 * included.
 *
 * @example
 * ```typescript
 * import { guardedFetch } from "@langchain/core/utils/ssrf/node";
 *
 * const response = await guardedFetch(userSuppliedUrl, { httpsOnly: true });
 * ```
 *
 * @module
 */
export {
  assertUrlIsSafeToFetch,
  createGuardedFetch,
  guardedFetch,
  guardedFetchJson,
  guardedFetchText,
  GuardedFetchError,
  GuardedFetchErrorCode,
  isGuardedFetchError,
  type AssertUrlSafeOptions,
  type CreateGuardedFetchOptions,
  type GuardedFetch,
  type GuardedFetchBodyOptions,
  type GuardedFetchOptions,
} from "guarded-fetch";
