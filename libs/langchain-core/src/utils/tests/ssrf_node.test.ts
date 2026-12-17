import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createGuardedFetch,
  guardedFetch,
  GuardedFetchErrorCode,
  isGuardedFetchError,
} from "../ssrf/node.js";

async function errorCode(promise: Promise<unknown>): Promise<unknown> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  return isGuardedFetchError(error) ? error.code : error;
}

describe("utils/ssrf/node", () => {
  let server: Server;
  let origin: string;
  let requests = 0;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      requests += 1;
      res.end("ok");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("should not send a request to a loopback server", async () => {
    expect(await errorCode(guardedFetch(`${origin}/`))).toBe(
      GuardedFetchErrorCode.HOSTNAME_UNSAFE
    );
    expect(requests).toBe(0);
  });

  test("should reach an origin the developer trusts", async () => {
    const fetch = createGuardedFetch({ trustedOrigins: [origin] });
    try {
      const response = await fetch(`${origin}/`);
      expect(await response.text()).toBe("ok");
    } finally {
      await fetch.close();
    }
  });
});
