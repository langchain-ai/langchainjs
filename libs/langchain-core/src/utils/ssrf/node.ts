import * as dns from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import {
  addressKind,
  blockReason,
  checkUrl,
  isAllowedHost,
  resolvePolicy,
  resolveSafeUrlOptions,
  type ResolvedPolicy,
  type SafeUrlOptions,
  type SSRFPolicy,
} from "./policy.js";

function blockedAddress(
  hostname: string,
  addresses: dns.LookupAddress[],
  policy: ResolvedPolicy
): string | undefined {
  if (isAllowedHost(hostname, policy)) return undefined;
  if (addresses.length === 0) return `${hostname} did not resolve`;
  for (const { address } of addresses) {
    const reason = blockReason(address, policy);
    if (reason) return `${hostname} resolves to ${reason}`;
  }
  return undefined;
}

/**
 * Create a `fetch` that sends one request (no redirects) and connects only to
 * addresses the policy allows. Every address the hostname resolves to is
 * checked, and the socket connects to one of those same addresses. Pass it as
 * the `fetch` option of `createSafeFetch`, which follows and checks redirects.
 *
 * Request bodies must be a string or `Uint8Array`. Responses aren't compressed:
 * requests ask for `accept-encoding: identity`.
 */
export function createPinnedFetch(
  policy?: SSRFPolicy
): (url: string | URL, init?: RequestInit) => Promise<Response> {
  const resolved = resolvePolicy(policy);
  const lookup: LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      const reason = error
        ? undefined
        : blockedAddress(hostname, addresses, resolved);
      if (error || reason) {
        callback(error ?? new Error(reason), "");
      } else if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    });
  };
  // Dedicated agents, so a pooled socket is always one opened through `lookup`.
  const agents = {
    "http:": new http.Agent({ keepAlive: true }),
    "https:": new https.Agent({ keepAlive: true }),
  };

  return (input, init = {}) => {
    const url = checkUrl(input, resolved);
    const method = init.method?.toUpperCase() ?? "GET";
    const headers = new Headers(init.headers);
    headers.set("accept-encoding", "identity");

    return new Promise((resolve, reject) => {
      const client = url.protocol === "https:" ? https : http;
      const request = client.request(
        url,
        {
          method,
          headers: Object.fromEntries(headers),
          agent: agents[url.protocol as keyof typeof agents],
          lookup,
          signal: init.signal ?? undefined,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status > 599) {
            res.destroy();
            reject(new Error(`Unsupported response status: ${status}`));
            return;
          }
          const responseHeaders = new Headers();
          for (let i = 0; i < res.rawHeaders.length; i += 2) {
            responseHeaders.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
          }
          const hasBody =
            method !== "HEAD" && ![204, 205, 304].includes(status);
          if (!hasBody) res.resume();
          const response = new Response(
            hasBody ? (Readable.toWeb(res) as ReadableStream) : null,
            { status, statusText: res.statusMessage, headers: responseHeaders }
          );
          Object.defineProperty(response, "url", { value: url.href });
          resolve(response);
        }
      );
      request.on("error", reject);
      request.end(init.body as string | Uint8Array | undefined);
    });
  };
}

/**
 * `validateSafeUrl`, plus resolving the hostname and checking every address
 * it resolves to. Use it on a URL that's configured once, like a base URL; it
 * can't stop the name from resolving elsewhere later. To fetch untrusted URLs,
 * use `createSafeFetch` with `createPinnedFetch`.
 *
 * @throws Error if the URL or any address it resolves to is not allowed
 */
export async function validateSafeUrlAsync(
  url: string,
  options?: SafeUrlOptions
): Promise<string> {
  const policy = resolveSafeUrlOptions(options);
  const { hostname } = checkUrl(url, policy);
  if (addressKind(hostname) !== undefined || isAllowedHost(hostname, policy)) {
    return url;
  }
  const addresses = await dns.promises.lookup(hostname, { all: true });
  const reason = blockedAddress(hostname, addresses, policy);
  if (reason) throw new Error(reason);
  return url;
}
