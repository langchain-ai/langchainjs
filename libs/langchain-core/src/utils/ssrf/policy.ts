/**
 * Which URLs and addresses may be fetched. Cloud metadata endpoints are
 * always blocked.
 */
export interface SSRFPolicy {
  /** URL schemes that may be fetched, without the colon. Defaults to `["http", "https"]`. */
  allowedSchemes?: string[];
  /** Block private, shared, reserved, documentation and multicast addresses. Defaults to `true`. */
  blockPrivateIps?: boolean;
  /** Block loopback addresses and localhost names. Defaults to `true`. */
  blockLocalhost?: boolean;
  /** Block Kubernetes service names (`*.svc.cluster.local`). Defaults to `true`. */
  blockK8sInternal?: boolean;
  /** Hostnames that skip the address checks, e.g. a model server on the local network. */
  allowedHosts?: string[];
}

/** {@link SSRFPolicy}, plus the `allowPrivate` / `allowHttp` shorthands of `validateSafeUrl`. */
export type SafeUrlOptions = SSRFPolicy & {
  /** Allow private and localhost addresses (default: false). */
  allowPrivate?: boolean;
  /** Allow the http:// scheme (default: false). */
  allowHttp?: boolean;
};

export type ResolvedPolicy = Required<SSRFPolicy>;

export function resolvePolicy(policy: SSRFPolicy = {}): ResolvedPolicy {
  return {
    allowedSchemes: policy.allowedSchemes ?? ["http", "https"],
    blockPrivateIps: policy.blockPrivateIps ?? true,
    blockLocalhost: policy.blockLocalhost ?? true,
    blockK8sInternal: policy.blockK8sInternal ?? true,
    allowedHosts: (policy.allowedHosts ?? []).map((h) => h.toLowerCase()),
  };
}

/** The policy for `validateSafeUrl`: https only and private addresses blocked unless allowed. */
export function resolveSafeUrlOptions(
  options: SafeUrlOptions = {}
): ResolvedPolicy {
  const { allowPrivate, allowHttp, ...policy } = options;
  return resolvePolicy({
    ...policy,
    allowedSchemes:
      policy.allowedSchemes ?? (allowHttp ? ["http", "https"] : ["https"]),
    blockPrivateIps: policy.blockPrivateIps ?? !allowPrivate,
    blockLocalhost: policy.blockLocalhost ?? !allowPrivate,
  });
}

type AddressKind = "metadata" | "localhost" | "private";

const METADATA_HOSTNAMES = [
  "metadata.google.internal",
  "metadata.amazonaws.com",
  "metadata",
  "instance-data",
];
const LOCALHOST_NAMES = [
  "localhost",
  "localhost.localdomain",
  "host.docker.internal",
];

const MAPPED_IPV4 = 0xffff00000000n;
const LOW_32_BITS = 0xffffffffn;

/** An IPv4 or IPv6 address as a 128-bit number, with IPv4 mapped into IPv6. */
function toBigInt(ip: string): bigint | undefined {
  const address = ip.replace(/^\[(.*)\]$/, "$1");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) {
    const octets = address.split(".").map(Number);
    if (octets.some((o) => o > 255)) return undefined;
    return MAPPED_IPV4 | octets.reduce((n, o) => (n << 8n) | BigInt(o), 0n);
  }
  if (!address.includes(":")) return undefined;
  let canonical: string;
  try {
    // URL turns every IPv6 spelling (dotted tails, zero runs) into compressed hex.
    canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return undefined;
  }
  const [head, tail] = canonical
    .split("::")
    .map((h) => (h ? h.split(":") : []));
  const groups = tail
    ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail]
    : head;
  return groups.reduce((n, g) => (n << 16n) | BigInt(`0x${g}`), 0n);
}

function cidr(range: string) {
  const [address, bits] = range.split("/");
  const prefix = Number(bits) + (address.includes(":") ? 0 : 96);
  return { base: toBigInt(address) as bigint, shift: BigInt(128 - prefix) };
}

function within(n: bigint, range: ReturnType<typeof cidr>): boolean {
  return n >> range.shift === range.base >> range.shift;
}

const NAT64 = cidr("64:ff9b::/96");
const SIX_TO_FOUR = cidr("2002::/16");
const TEREDO = cidr("2001::/32");

// First match wins, so metadata comes before the wider ranges that contain it.
const RANGES: [ReturnType<typeof cidr>, AddressKind][] = (
  [
    ["169.254.0.0/16", "metadata"],
    ["100.100.100.200/32", "metadata"],
    ["fd00:ec2::254/128", "metadata"],
    ["fd00:ec2::23/128", "metadata"],
    ["fe80::a9fe:a9fe/128", "metadata"],
    ["127.0.0.0/8", "localhost"],
    ["0.0.0.0/8", "localhost"],
    ["::/128", "localhost"],
    ["::1/128", "localhost"],
    ["10.0.0.0/8", "private"],
    ["172.16.0.0/12", "private"],
    ["192.168.0.0/16", "private"],
    ["100.64.0.0/10", "private"],
    ["192.0.0.0/24", "private"],
    ["192.0.2.0/24", "private"],
    ["198.18.0.0/15", "private"],
    ["198.51.100.0/24", "private"],
    ["203.0.113.0/24", "private"],
    ["224.0.0.0/4", "private"],
    ["240.0.0.0/4", "private"],
    ["::/96", "private"],
    ["64:ff9b:1::/48", "private"],
    ["2001:db8::/32", "private"],
    ["fc00::/7", "private"],
    ["fe80::/10", "private"],
    ["fec0::/10", "private"],
    ["ff00::/8", "private"],
  ] as const
).map(([range, kind]) => [cidr(range), kind]);

/**
 * What kind of non-public address `ip` is: `null` if it's public, `undefined`
 * if it isn't an IP address. IPv4 inside NAT64, 6to4 and Teredo addresses is
 * judged as IPv4.
 */
export function addressKind(ip: string): AddressKind | null | undefined {
  let n = toBigInt(ip);
  if (n === undefined) return undefined;
  if (within(n, NAT64)) n = MAPPED_IPV4 | (n & LOW_32_BITS);
  else if (within(n, SIX_TO_FOUR)) n = MAPPED_IPV4 | ((n >> 80n) & LOW_32_BITS);
  else if (within(n, TEREDO)) n = MAPPED_IPV4 | (~n & LOW_32_BITS);
  return RANGES.find(([range]) => within(n as bigint, range))?.[1] ?? null;
}

/** Why the policy refuses to connect to `ip`, or `undefined` if it may. */
export function blockReason(
  ip: string,
  policy: ResolvedPolicy
): string | undefined {
  const kind = addressKind(ip);
  if (kind === undefined) return `not an IP address: ${ip}`;
  if (kind === "metadata") return `cloud metadata IP: ${ip}`;
  if (kind === "localhost" && policy.blockLocalhost) return `localhost: ${ip}`;
  if (kind === "private" && policy.blockPrivateIps) return `private IP: ${ip}`;
  return undefined;
}

function bareHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "");
}

export function isMetadataHostname(hostname: string): boolean {
  return METADATA_HOSTNAMES.includes(bareHostname(hostname));
}

export function isLocalhostName(hostname: string): boolean {
  const host = bareHostname(hostname);
  return LOCALHOST_NAMES.includes(host) || host.endsWith(".localhost");
}

export function isAllowedHost(
  hostname: string,
  policy: ResolvedPolicy
): boolean {
  return policy.allowedHosts.includes(bareHostname(hostname));
}

/**
 * Check a URL's scheme and hostname, and its address when the host is an IP
 * literal. DNS isn't resolved.
 *
 * @throws Error if the policy refuses the URL.
 */
export function checkUrl(url: string | URL, policy: ResolvedPolicy): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  const scheme = parsed.protocol.slice(0, -1);
  if (!policy.allowedSchemes.includes(scheme)) {
    if (scheme === "http" && policy.allowedSchemes.includes("https")) {
      throw new Error(
        "HTTP scheme not allowed. Use HTTPS or set allowHttp: true."
      );
    }
    throw new Error(
      `URL scheme not allowed: ${scheme}. Allowed: ${policy.allowedSchemes.join(", ")}.`
    );
  }
  const host = parsed.hostname;
  if (!host) throw new Error("URL missing hostname.");
  if (isMetadataHostname(host)) {
    throw new Error(`URL points to cloud metadata endpoint: ${host}`);
  }
  const kind = addressKind(host);
  if (isAllowedHost(host, policy)) {
    if (kind === "metadata")
      throw new Error(`URL points to cloud metadata IP: ${host}`);
    return parsed;
  }
  if (kind !== undefined) {
    const reason = blockReason(host, policy);
    if (reason) throw new Error(`URL points to ${reason}`);
    return parsed;
  }
  if (policy.blockLocalhost && isLocalhostName(host)) {
    throw new Error(`URL points to localhost: ${host}`);
  }
  if (
    policy.blockK8sInternal &&
    bareHostname(host).endsWith(".svc.cluster.local")
  ) {
    throw new Error(`URL points to a Kubernetes service: ${host}`);
  }
  return parsed;
}
