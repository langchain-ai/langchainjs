import {
  addressKind,
  checkUrl,
  isLocalhostName,
  isMetadataHostname,
  resolvePolicy,
  resolveSafeUrlOptions,
  type SafeUrlOptions,
  type SSRFPolicy,
} from "./ssrf/policy.js";

export type { SafeUrlOptions, SSRFPolicy } from "./ssrf/policy.js";

/**
 * Check if an IP address is not publicly routable: private, loopback,
 * link-local, shared, reserved, documentation or multicast.
 */
export function isPrivateIp(ip: string): boolean {
  return addressKind(ip) != null;
}

/**
 * Check if a hostname or IP is a known cloud metadata endpoint.
 */
export function isCloudMetadata(hostname: string, ip?: string): boolean {
  return (
    isMetadataHostname(hostname) ||
    (ip !== undefined && addressKind(ip) === "metadata")
  );
}

/**
 * Check if a hostname or IP is localhost.
 */
export function isLocalhost(hostname: string, ip?: string): boolean {
  return (
    isLocalhostName(hostname) ||
    (ip !== undefined && addressKind(ip) === "localhost")
  );
}

/**
 * Validate that a URL is safe to connect to: its scheme, its hostname, and its
 * address when the host is an IP literal. DNS isn't resolved, so a hostname
 * that resolves to a private address passes; on Node.js, use
 * `validateSafeUrlAsync` from `@langchain/core/utils/ssrf/node` for that.
 *
 * @param url URL to validate
 * @param options Policy, or the `allowPrivate` / `allowHttp` shorthands
 * @returns The validated URL
 * @throws Error if URL is not safe
 */
export function validateSafeUrl(url: string, options?: SafeUrlOptions): string {
  checkUrl(url, resolveSafeUrlOptions(options));
  return url;
}

/**
 * Check if a URL is safe to connect to (non-throwing version of
 * {@link validateSafeUrl}).
 */
export function isSafeUrl(url: string, options?: SafeUrlOptions): boolean {
  try {
    validateSafeUrl(url, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if two URLs have the same origin (scheme, host, port).
 *
 * @param url1 First URL
 * @param url2 Second URL
 * @returns true if both URLs have the same origin, false otherwise
 */
export function isSameOrigin(url1: string, url2: string): boolean {
  try {
    return new URL(url1).origin === new URL(url2).origin;
  } catch {
    return false;
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface SafeFetchOptions {
  /** Which URLs and addresses may be fetched. */
  policy?: SSRFPolicy;
  /**
   * Sends each request. Defaults to the global `fetch`. On Node.js, pass
   * `createPinnedFetch(policy)` from `@langchain/core/utils/ssrf/node` so the
   * addresses a hostname resolves to are checked too.
   */
  fetch?: FetchLike;
  /** Redirects to follow before failing. Defaults to 10. */
  maxRedirects?: number;
}

// Headers kept when a redirect leaves the original origin.
const CROSS_ORIGIN_HEADERS =
  /^(accept|accept-language|content-type|user-agent)$/;

/**
 * Create a `fetch` for URLs that come from model output, message content or
 * user input. Every URL, including every redirect, is checked against the
 * policy before it's requested, and credentials are dropped when a redirect
 * leaves the original origin.
 *
 * Only the URL is checked, not the addresses its hostname resolves to. On
 * Node.js and Bun, pass `createPinnedFetch` from
 * `@langchain/core/utils/ssrf/node` as `fetch` to check those as well.
 * Elsewhere, restrict network egress at the platform.
 *
 * @example
 * ```typescript
 * import { createSafeFetch } from "@langchain/core/utils/ssrf";
 * import { createPinnedFetch } from "@langchain/core/utils/ssrf/node";
 *
 * const policy = { allowedHosts: ["models.internal"] };
 * const safeFetch = createSafeFetch({ policy, fetch: createPinnedFetch(policy) });
 * const res = await safeFetch(urlFromModel);
 * ```
 */
export function createSafeFetch(
  options: SafeFetchOptions = {}
): (url: string | URL, init?: RequestInit) => Promise<Response> {
  const policy = resolvePolicy(options.policy);
  const send: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const maxRedirects = options.maxRedirects ?? 10;

  return async (input, init = {}) => {
    let url = checkUrl(input, policy);
    let method = init.method?.toUpperCase() ?? "GET";
    let body = init.body;
    const headers = new Headers(init.headers);

    for (let redirects = 0; ; redirects += 1) {
      const res = await send(url.href, {
        ...init,
        method,
        body,
        headers,
        redirect: "manual",
      });
      if (res.type === "opaqueredirect") {
        throw new Error(
          `Can't check the redirect from ${url.href} in this runtime`
        );
      }
      const location = res.headers.get("location");
      if (
        res.status < 300 ||
        res.status > 399 ||
        !location ||
        init.redirect === "manual"
      ) {
        return res;
      }
      if (init.redirect === "error") {
        throw new TypeError(`Redirect to ${location} is not allowed`);
      }
      if (redirects === maxRedirects) {
        throw new Error(`Too many redirects (more than ${maxRedirects})`);
      }
      await res.body?.cancel();
      const next = checkUrl(new URL(location, url), policy);
      if (
        (res.status === 303 && method !== "HEAD") ||
        (res.status <= 302 && method === "POST")
      ) {
        method = "GET";
        body = undefined;
        headers.delete("content-type");
      }
      if (next.origin !== url.origin) {
        for (const name of [...headers.keys()]) {
          if (!CROSS_ORIGIN_HEADERS.test(name)) headers.delete(name);
        }
      }
      url = next;
    }
  };
}
