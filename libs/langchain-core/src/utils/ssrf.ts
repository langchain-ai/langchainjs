const IPV4_EMBEDDING_RANGES = ["::ffff:0:0/96", "::/96", "64:ff9b::/96"];

// Private IP ranges (RFC 1918, loopback, link-local, etc.)
const PRIVATE_IP_RANGES = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "0.0.0.0/8",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
  "ff00::/8",
  ...IPV4_EMBEDDING_RANGES,
  "2002::/16",
  "2001::/32",
  "64:ff9b:1::/48",
];

// Cloud metadata IPs
const CLOUD_METADATA_IPS = [
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
];

// Cloud metadata hostnames (case-insensitive)
const CLOUD_METADATA_HOSTNAMES = [
  "metadata.google.internal",
  "metadata",
  "instance-data",
];

// Localhost variations
const LOCALHOST_NAMES = ["localhost", "localhost.localdomain"];

/**
 * IPv4 regex: four octets 0-255
 */
const IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/**
 * Check if a string is a valid IPv4 address.
 */
function isIPv4(ip: string): boolean {
  return IPV4_REGEX.test(ip);
}

/**
 * Parse an IPv4 or IPv6 address into numeric groups.
 */
function parseIp(ip: string): number[] | null {
  if (isIPv4(ip)) {
    return ip.split(".").map(Number);
  }
  return (
    expandIpv6(ip)
      ?.split(":")
      .map((group) => parseInt(group, 16)) ?? null
  );
}

/**
 * Expand compressed IPv6 address to full form.
 */
function expandIpv6(ip: string): string | null {
  // Basic structural validation
  if (!ip || typeof ip !== "string") return null;

  // Must contain at least one colon
  if (!ip.includes(":")) return null;

  let normalized = ip;
  if (ip.includes(".")) {
    const tailStart = ip.lastIndexOf(":") + 1;
    const ipv4 = ip.slice(tailStart);
    if (!isIPv4(ipv4)) return null;

    const [a, b, c, d] = ipv4.split(".").map(Number);
    normalized = `${ip.slice(0, tailStart)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  if (!/^[0-9a-fA-F:]+$/.test(normalized)) return null;

  // Handle :: compression
  if (normalized.includes("::")) {
    const parts = normalized.split("::");
    if (parts.length > 2) return null; // Multiple :: is invalid

    const [left, right] = parts;
    const leftParts = left ? left.split(":") : [];
    const rightParts = right ? right.split(":") : [];
    const missing = 8 - (leftParts.length + rightParts.length);

    if (missing <= 0 || leftParts.includes("") || rightParts.includes("")) {
      return null;
    }

    const zeros = Array(missing).fill("0");
    normalized = [...leftParts, ...zeros, ...rightParts].join(":");
  }

  const parts = normalized.split(":");
  if (parts.length !== 8) return null;

  // Validate each part is a valid hex group (1-4 chars)
  for (const part of parts) {
    if (part.length === 0 || part.length > 4) return null;
    if (!/^[0-9a-fA-F]+$/.test(part)) return null;
  }

  return parts.map((p) => p.padStart(4, "0").toLowerCase()).join(":");
}

/**
 * Parse CIDR notation (e.g., "192.168.0.0/24") into network address and prefix length.
 */
function parseCidr(cidr: string): { addr: number[]; prefixLen: number } | null {
  const [addrStr, prefixStr] = cidr.split("/");
  const addr = parseIp(addrStr);
  const prefixLen = Number(prefixStr);
  if (
    !addr ||
    !prefixStr ||
    !Number.isInteger(prefixLen) ||
    prefixLen < 0 ||
    prefixLen > (addr.length === 4 ? 32 : 128)
  ) {
    return null;
  }

  return { addr, prefixLen };
}

function isIpInCidr(ip: number[], cidr: string): boolean {
  const network = parseCidr(cidr);
  if (!network || ip.length !== network.addr.length) return false;

  const groupSize = ip.length === 4 ? 8 : 16;
  const { addr, prefixLen } = network;
  for (let i = 0; i < Math.ceil(prefixLen / groupSize); i++) {
    const shift = Math.max(groupSize - (prefixLen - i * groupSize), 0);
    if (ip[i] >>> shift !== addr[i] >>> shift) return false;
  }
  return true;
}

function embeddedIpv4(ip: number[]): number[] | undefined {
  if (!IPV4_EMBEDDING_RANGES.some((range) => isIpInCidr(ip, range))) {
    return undefined;
  }
  const high = ip[6];
  const low = ip[7];
  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff];
}

function isPrivateAddress(ip: number[]): boolean {
  return PRIVATE_IP_RANGES.some((range) => isIpInCidr(ip, range));
}

/**
 * Check if an IP address is private (RFC 1918, loopback, link-local, etc.)
 */
export function isPrivateIp(ip: string): boolean {
  const address = parseIp(ip);
  return address !== null && isPrivateAddress(address);
}

function matchesHostname(hostname: string, names: string[]): boolean {
  return names.some(
    (name) => hostname === name || hostname.endsWith(`.${name}`)
  );
}

/**
 * Check if a hostname or IP is a known cloud metadata endpoint.
 */
export function isCloudMetadata(hostname: string, ip?: string): boolean {
  return (
    (ip !== undefined && CLOUD_METADATA_IPS.includes(ip)) ||
    matchesHostname(hostname.toLowerCase(), CLOUD_METADATA_HOSTNAMES)
  );
}

function isLoopbackIp(ip: string): boolean {
  return ip === "::1" || ip === "0.0.0.0" || ip.startsWith("127.");
}

/**
 * Check if a hostname or IP is localhost.
 */
export function isLocalhost(hostname: string, ip?: string): boolean {
  return (
    (ip !== undefined && isLoopbackIp(ip)) ||
    matchesHostname(hostname.toLowerCase(), LOCALHOST_NAMES)
  );
}

/**
 * Validate that a URL is safe to connect to.
 * Performs static validation checks against hostnames and direct IP addresses.
 * Does not perform DNS resolution.
 *
 * @param url URL to validate
 * @param options.allowPrivate Allow private IPs (default: false)
 * @param options.allowHttp Allow http:// scheme (default: false)
 * @returns The validated URL
 * @throws Error if URL is not safe
 */
export function validateSafeUrl(
  url: string,
  options?: { allowPrivate?: boolean; allowHttp?: boolean }
): string {
  const allowPrivate = options?.allowPrivate ?? false;
  const allowHttp = options?.allowHttp ?? false;

  try {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`Invalid URL: ${url}`);
    }

    const hostname = parsedUrl.hostname
      .replace(/^\[(.*)\]$/, "$1")
      .replace(/\.$/, "")
      .toLowerCase();
    if (!hostname) {
      throw new Error("URL missing hostname.");
    }

    // Check if it's a cloud metadata endpoint (always blocked)
    if (matchesHostname(hostname, CLOUD_METADATA_HOSTNAMES)) {
      throw new Error(`URL points to cloud metadata endpoint: ${hostname}`);
    }

    if (!allowPrivate && matchesHostname(hostname, LOCALHOST_NAMES)) {
      throw new Error(`URL points to localhost: ${hostname}`);
    }

    // Check scheme (after localhost checks to give better error messages)
    const scheme = parsedUrl.protocol;
    if (scheme !== "http:" && scheme !== "https:") {
      throw new Error(
        `Invalid URL scheme: ${scheme}. Only http and https are allowed.`
      );
    }

    if (scheme === "http:" && !allowHttp) {
      throw new Error(
        "HTTP scheme not allowed. Use HTTPS or set allowHttp: true."
      );
    }

    const address = parseIp(hostname);
    if (address) {
      const embedded = embeddedIpv4(address);
      const ip = embedded?.join(".") ?? hostname;

      if (CLOUD_METADATA_IPS.includes(ip)) {
        throw new Error(
          `URL resolves to cloud metadata IP: ${ip} (${hostname})`
        );
      }

      if (!allowPrivate) {
        if (isLoopbackIp(hostname) || isLoopbackIp(ip)) {
          throw new Error(`URL points to localhost: ${hostname}`);
        }
        if (
          (embedded && isPrivateAddress(embedded)) ||
          isPrivateAddress(address)
        ) {
          throw new Error(
            `URL resolves to private IP: ${hostname}. Set allowPrivate: true to allow.`
          );
        }
      }
    }

    return url;
  } catch (error) {
    if (error && typeof error === "object" && "message" in error) {
      throw error;
    }
    throw new Error(`URL validation failed: ${error}`);
  }
}

/**
 * Check if a URL is safe to connect to (non-throwing version).
 *
 * @param url URL to check
 * @param options.allowPrivate Allow private IPs (default: false)
 * @param options.allowHttp Allow http:// scheme (default: false)
 * @returns true if URL is safe, false otherwise
 */
export function isSafeUrl(
  url: string,
  options?: { allowPrivate?: boolean; allowHttp?: boolean }
): boolean {
  try {
    validateSafeUrl(url, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if two URLs have the same origin (scheme, host, port).
 * Uses semantic URL parsing to prevent SSRF bypasses via URL variations.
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
