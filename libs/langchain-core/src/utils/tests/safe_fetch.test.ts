import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createSafeFetch } from "../ssrf.js";
import { createPinnedFetch, validateSafeUrlAsync } from "../ssrf/node.js";

const dnsAnswers = vi.hoisted(() => ({ current: [] as string[] }));

vi.mock("node:dns", async (importOriginal) => {
  const dns = await importOriginal<typeof import("node:dns")>();
  const answers = () =>
    dnsAnswers.current.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
  return {
    ...dns,
    lookup: (_host: string, _options: unknown, callback: Function) =>
      callback(null, answers()),
    promises: { ...dns.promises, lookup: async () => answers() },
  };
});

let server: http.Server;
let port: number;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://placeholder");
    const redirects: Record<string, string> = {
      "/redirect/local": "/elsewhere",
      "/redirect/other-host": `http://b.example.com:${port}/echo`,
    };
    if (redirects[url.pathname]) {
      res.writeHead(302, { location: redirects[url.pathname] });
      res.end();
      return;
    }
    if (url.pathname === "/odd-status") {
      res.writeHead(999);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          method: req.method,
          headers: req.headers,
          body: Buffer.concat(chunks).toString(),
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

function redirect(status: number, location: string) {
  return new Response(null, { status, headers: { location } });
}

describe("createSafeFetch", () => {
  test("checks the URL before sending", async () => {
    const fetch = vi.fn();
    const safeFetch = createSafeFetch({ fetch });
    await expect(safeFetch("http://127.0.0.1/")).rejects.toThrow(/localhost/);
    await expect(safeFetch("http://169.254.169.254/")).rejects.toThrow(
      /metadata/
    );
    await expect(safeFetch("file:///etc/passwd")).rejects.toThrow(/scheme/);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("checks every redirect and drops credentials across origins", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(redirect(302, "https://other.example.com/next"))
      .mockResolvedValueOnce(redirect(302, "http://10.0.0.1/admin"));
    await expect(
      createSafeFetch({ fetch })("https://example.com/", {
        headers: { authorization: "Bearer secret", accept: "text/html" },
      })
    ).rejects.toThrow(/private IP/);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe("https://other.example.com/next");
    expect(init.redirect).toBe("manual");
    expect(init.headers.has("authorization")).toBe(false);
    expect(init.headers.get("accept")).toBe("text/html");
  });

  test("keeps headers on same-origin redirects and switches 303 to GET", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(redirect(303, "/done"))
      .mockResolvedValueOnce(new Response("ok"));
    const res = await createSafeFetch({ fetch })("https://example.com/", {
      method: "POST",
      body: "data",
      headers: { authorization: "Bearer secret", "content-type": "text/plain" },
    });
    expect(await res.text()).toBe("ok");
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe("https://example.com/done");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.headers.get("authorization")).toBe("Bearer secret");
    expect(init.headers.has("content-type")).toBe(false);
  });

  test("stops after maxRedirects", async () => {
    const fetch = vi.fn(async () => redirect(302, "/again"));
    await expect(
      createSafeFetch({ fetch, maxRedirects: 2 })("https://example.com/")
    ).rejects.toThrow(/Too many redirects/);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test("rejects a redirect with redirect: error", async () => {
    const fetch = vi.fn(async () => redirect(302, "/next"));
    await expect(
      createSafeFetch({ fetch })("https://example.com/", { redirect: "error" })
    ).rejects.toThrow(TypeError);
  });

  test("returns the redirect with redirect: manual", async () => {
    const fetch = vi.fn(async () => redirect(302, "http://10.0.0.1/"));
    const res = await createSafeFetch({ fetch })("https://example.com/", {
      redirect: "manual",
    });
    expect(res.status).toBe(302);
  });

  test("fails on a redirect the runtime hides", async () => {
    const opaque = new Response(null, { status: 200 });
    Object.defineProperty(opaque, "type", { value: "opaqueredirect" });
    const safeFetch = createSafeFetch({ fetch: async () => opaque });
    await expect(safeFetch("https://example.com/")).rejects.toThrow(/redirect/);
  });
});

describe("createPinnedFetch", () => {
  const local = { blockLocalhost: false };

  test("blocks a hostname that resolves to a blocked address", async () => {
    dnsAnswers.current = ["93.184.216.34", "10.0.0.5"];
    await expect(
      createPinnedFetch()(`http://internal.example.com:${port}/`)
    ).rejects.toThrow(/resolves to private IP: 10\.0\.0\.5/);
  });

  test("connects to the checked address and keeps the Host header", async () => {
    dnsAnswers.current = ["127.0.0.1"];
    const res = await createPinnedFetch(local)(
      `http://a.example.com:${port}/`,
      {
        method: "POST",
        body: "hello",
      }
    );
    const echoed = await res.json();
    expect(res.url).toBe(`http://a.example.com:${port}/`);
    expect(echoed.method).toBe("POST");
    expect(echoed.body).toBe("hello");
    expect(echoed.headers.host).toBe(`a.example.com:${port}`);
    expect(echoed.headers["accept-encoding"]).toBe("identity");
  });

  test("skips the address check for allowedHosts", async () => {
    dnsAnswers.current = ["127.0.0.1"];
    const res = await createPinnedFetch({ allowedHosts: ["models.internal"] })(
      `http://models.internal:${port}/`
    );
    expect(res.status).toBe(200);
    await res.body?.cancel();
  });

  test("returns redirects without following them", async () => {
    dnsAnswers.current = ["127.0.0.1"];
    const res = await createPinnedFetch(local)(
      `http://a.example.com:${port}/redirect/local`
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/elsewhere");
  });

  test("rejects a status Response can't represent", async () => {
    dnsAnswers.current = ["127.0.0.1"];
    await expect(
      createPinnedFetch(local)(`http://a.example.com:${port}/odd-status`)
    ).rejects.toThrow(/status: 999/);
  });

  test("works as the fetch for createSafeFetch", async () => {
    dnsAnswers.current = ["127.0.0.1"];
    const safeFetch = createSafeFetch({
      policy: local,
      fetch: createPinnedFetch(local),
    });
    const res = await safeFetch(
      `http://a.example.com:${port}/redirect/other-host`,
      {
        headers: { authorization: "Bearer secret" },
      }
    );
    const echoed = await res.json();
    expect(echoed.headers.host).toBe(`b.example.com:${port}`);
    expect(echoed.headers.authorization).toBeUndefined();
  });
});

describe("validateSafeUrlAsync", () => {
  test("rejects a hostname that resolves to a private address", async () => {
    dnsAnswers.current = ["192.168.1.10"];
    await expect(
      validateSafeUrlAsync("https://internal.example.com")
    ).rejects.toThrow(/private IP/);
  });

  test("accepts a hostname that resolves to a public address", async () => {
    dnsAnswers.current = ["93.184.216.34"];
    await expect(validateSafeUrlAsync("https://example.com/x")).resolves.toBe(
      "https://example.com/x"
    );
  });

  test("skips resolution for allowedHosts", async () => {
    dnsAnswers.current = ["10.0.0.5"];
    await expect(
      validateSafeUrlAsync("https://models.internal", {
        allowedHosts: ["models.internal"],
      })
    ).resolves.toBe("https://models.internal");
  });
});
