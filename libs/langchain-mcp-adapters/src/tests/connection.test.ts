import { describe, test, expect, beforeEach, vi, type Mock } from "vitest";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  Client as SDKClient,
  SSEClientTransport,
  StreamableHTTPClientTransport,
  type NotificationMethod,
  type NotificationTypeMap,
} from "@modelcontextprotocol/client";
import type { ResolvedConnection, ServerMessageSource } from "../types.js";
import { ConnectionManager, type Client } from "../connection.js";

vi.mock(
  "@modelcontextprotocol/client",
  () => import("./__mocks__/@modelcontextprotocol/client.js")
);
vi.mock(
  "@modelcontextprotocol/client/stdio",
  () => import("./__mocks__/@modelcontextprotocol/client/stdio.js")
);

describe("ConnectionManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createClient", () => {
    test.each(["http", "stdio"] as const)(
      "isolates notification options for %s clients",
      async (transport) => {
        const observed: ResolvedConnection[] = [];

        const mutateOptions = (source: ServerMessageSource) => {
          const options = source.options;
          observed.push(options);
          expect(options.outputHandling).toEqual({ text: "content" });

          if (typeof options.outputHandling === "object")
            options.outputHandling.text = "artifact";

          if ("command" in options) {
            expect(options.args).toEqual(["server.js"]);
            expect(options.env).toEqual({ MODE: "test" });
            expect(options.restart).toEqual({ enabled: false });
            options.args.push("changed");
            options.env!.MODE = "changed";
            options.restart!.enabled = true;
          } else {
            expect(options.url).toBe("https://example.com/mcp");
            expect(options.headers).toEqual({ "X-Test": "original" });
            expect(options.reconnect).toEqual({ enabled: false });
            options.url = "https://example.com/changed";
            options.headers!["X-Test"] = "changed";
            options.reconnect!.enabled = true;
          }
        };

        const onMessage = vi.fn((_message, source: ServerMessageSource) =>
          mutateOptions(source)
        );

        const manager = new ConnectionManager();

        const options: ResolvedConnection =
          transport === "http"
            ? {
                mode: "legacy",
                transport: "http",
                url: "https://example.com/mcp",
                automaticSSEFallback: false,
                headers: { "X-Test": "original" },
                reconnect: { enabled: false },
                outputHandling: { text: "content" },
                onMessage,
                onResourcesListChanged: mutateOptions,
              }
            : {
                mode: "legacy",
                transport: "stdio",
                command: "node",
                args: ["server.js"],
                stderr: "inherit",
                env: { MODE: "test" },
                restart: { enabled: false },
                outputHandling: { text: "content" },
                onMessage,
                onResourcesListChanged: mutateOptions,
              };

        if ("command" in options)
          await manager.createClient("stdio", "test", options);
        else await manager.createClient("http", "test", options);

        const registerNotification: <M extends NotificationMethod>(
          method: M,
          handler: (
            notification: NotificationTypeMap[M]
          ) => void | Promise<void>
        ) => void = SDKClient.prototype.setNotificationHandler;

        const message = vi
          .mocked(registerNotification<"notifications/message">)
          .mock.calls.find(
            ([method]) => method === "notifications/message"
          )?.[1];

        const changed = vi
          .mocked(registerNotification<"notifications/resources/list_changed">)
          .mock.calls.find(
            ([method]) => method === "notifications/resources/list_changed"
          )?.[1];

        if (!message || !changed) {
          throw new Error("Expected registered notification handlers");
        }

        const params = {
          level: "info",
          data: "test",
          _meta: { extension: true },
        } satisfies Parameters<typeof message>[0]["params"];

        try {
          await message({ method: "notifications/message", params });
          await message({ method: "notifications/message", params });
          await changed({ method: "notifications/resources/list_changed" });
          expect(onMessage.mock.calls[0][0]).toBe(params);
          expect(options.outputHandling).toEqual({ text: "content" });
          expect(observed).toHaveLength(3);
          expect(observed[0]).not.toBe(options);
          expect(observed[0]).not.toBe(observed[1]);
        } finally {
          await manager.delete();
        }
      }
    );

    test("creates stdio client and connects", async () => {
      const mgr = new ConnectionManager();

      const client = await mgr.createClient("stdio", "stdio-server", {
        mode: "legacy",
        transport: "stdio",
        command: "python",
        args: ["./script.py"],
        stderr: "inherit",
      });

      expect(client).toBeDefined();
      expect(StdioClientTransport).toHaveBeenCalledWith(
        expect.objectContaining({ command: "python", args: ["./script.py"] })
      );
      expect(SDKClient).toHaveBeenCalled();
    });

    test("creates stdio client with cwd option passed correctly", async () => {
      const mgr = new ConnectionManager();

      const client = await mgr.createClient("stdio", "stdio-server", {
        mode: "legacy",
        transport: "stdio",
        command: "node",
        args: ["./server.js"],
        stderr: "inherit",
        cwd: "/custom/working/directory",
      });

      expect(client).toBeDefined();
      expect(StdioClientTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          command: "node",
          args: ["./server.js"],
          cwd: "/custom/working/directory",
        })
      );
    });

    test("creates HTTP client and maps reconnect options", async () => {
      const mgr = new ConnectionManager();

      await mgr.createClient("http", "http-server", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        reconnect: { enabled: true, maxAttempts: 5, delayMs: 250 },
      });

      expect(StreamableHTTPClientTransport).toHaveBeenCalled();
      const [url, options] = (StreamableHTTPClientTransport as Mock).mock
        .calls[0];
      expect(url).toEqual(new URL("http://localhost:8000/mcp"));
      expect(options).toEqual(
        expect.objectContaining({
          reconnectionOptions: expect.objectContaining({
            initialReconnectionDelay: 250,
            maxReconnectionDelay: 250,
            maxRetries: 5,
          }),
        })
      );
    });

    test("creates SSE client with headers and auth provider", async () => {
      const mgr = new ConnectionManager();
      const headers = { Authorization: "Bearer token", "X-Test": "1" };
      // minimal authProvider mock
      const tokens = vi.fn().mockResolvedValue({ access_token: "abc" });
      const authProvider = { tokens } as never;

      await mgr.createClient("sse", "sse-server", {
        mode: "legacy",
        transport: "sse",
        url: "http://localhost:8000/sse",
        automaticSSEFallback: true,
        headers,
        authProvider,
      });

      expect(SSEClientTransport).toHaveBeenCalled();
      const sseCall = (SSEClientTransport as Mock).mock.calls[0];
      expect(sseCall[0]).toEqual(new URL("http://localhost:8000/sse"));
      expect(sseCall[1]).toEqual(
        expect.objectContaining({
          requestInit: { headers },
          authProvider,
        })
      );

      // SDK 2 owns authorization and stream creation. The adapter must pass
      // both inputs through without reinstating the SDK 1 custom-fetch shim.
      expect(sseCall[1]).not.toHaveProperty("eventSourceInit");
      expect(tokens).not.toHaveBeenCalled();
    });
  });

  describe("get / has / getAllClients", () => {
    test("manages multiple distinct connections keyed by headers/auth", async () => {
      const mgr = new ConnectionManager();

      const c1 = await mgr.createClient("http", "svc", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        headers: { A: "1" },
      });
      const c2 = await mgr.createClient("http", "svc", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        headers: { A: "2" },
      });

      expect(c1).not.toBe(c2);
      expect(mgr.getAllClients().length).toBe(2);
      expect(mgr.has({ serverName: "svc", headers: { A: "1" } })).toBe(true);
      expect(mgr.has({ serverName: "svc", headers: { A: "2" } })).toBe(true);
      expect(mgr.has({ serverName: "svc", headers: { A: "3" } })).toBe(false);

      expect(mgr.get({ serverName: "svc", headers: { A: "1" } })).toBeDefined();
      expect(mgr.get("svc")).toBeUndefined(); // default identity never selects an override
    });

    test("getTransport returns the underlying transport", async () => {
      const mgr = new ConnectionManager();
      const config = {
        command: "node",
        args: ["-e", "console.log('ok')"],
        stderr: "inherit" as const,
      };
      await mgr.createClient("stdio", "s", {
        ...config,
        mode: "legacy",
        transport: "stdio",
      });

      const t1 = mgr.getTransport({ serverName: "s" });
      expect(t1).toBeDefined();
      // @ts-expect-error testing mock
      expect((t1 as StdioClientTransport).config).toEqual(config);
    });
  });

  describe("delete", () => {
    test("deletes specific connection and all connections", async () => {
      const mgr = new ConnectionManager();
      await mgr.createClient("http", "svc", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        headers: { A: "1" },
      });
      await mgr.createClient("sse", "svc", {
        mode: "legacy",
        transport: "sse",
        url: "http://localhost:8000/sse",
        automaticSSEFallback: true,
      });

      expect(mgr.getAllClients().length).toBe(2);

      await mgr.delete({ serverName: "svc", headers: { A: "1" } });
      expect(mgr.getAllClients().length).toBe(1);

      await mgr.delete();
      expect(mgr.getAllClients().length).toBe(0);
    });
  });

  describe("fork", () => {
    test("forks HTTP client with new headers and creates a new connection", async () => {
      const mgr = new ConnectionManager();
      const base = await mgr.createClient("http", "svc", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        headers: { A: "1", "X-Keep": "base" },
      });

      const forked = await (base as Client).fork({ A: "2" });
      expect(forked).not.toBe(base);
      expect(StreamableHTTPClientTransport).toHaveBeenCalledTimes(2);
      expect(mgr.getAllClients().length).toBe(2);

      const [baseCall, forkedCall] = (StreamableHTTPClientTransport as Mock)
        .mock.calls;

      // the forked transport overrides the header it was handed and keeps the
      // rest of the base headers; header names normalise to lower case
      expect(forkedCall[0]).toEqual(new URL("http://localhost:8000/mcp"));
      expect(forkedCall[1].requestInit.headers).toEqual({
        a: "2",
        "x-keep": "base",
      });

      // the original connection keeps its own headers and stays reachable
      expect(baseCall[1].requestInit.headers).toEqual({
        A: "1",
        "X-Keep": "base",
      });
      expect(
        mgr.get({ serverName: "svc", headers: { A: "1", "X-Keep": "base" } })
      ).toBe(base);
      expect(
        mgr.get({ serverName: "svc", headers: { A: "2", "X-Keep": "base" } })
      ).toBe(forked);
    });

    test("forking with equivalent headers reuses the existing connection", async () => {
      const mgr = new ConnectionManager();
      const base = await mgr.createClient("http", "svc", {
        mode: "legacy",
        transport: "http",
        url: "http://localhost:8000/mcp",
        automaticSSEFallback: true,
        headers: { A: "1" },
      });

      // header names are case-insensitive, so this resolves to the same identity
      expect(await (base as Client).fork({ a: "1" })).toBe(base);

      expect(StreamableHTTPClientTransport).toHaveBeenCalledTimes(1);
      expect(mgr.getAllClients().length).toBe(1);
    });

    test("forking stdio client is not supported", async () => {
      const mgr = new ConnectionManager();
      const stdio = await mgr.createClient("stdio", "svc", {
        mode: "legacy",
        transport: "stdio",
        command: "python",
        args: ["./script.py"],
        stderr: "inherit",
      });

      expect(() => (stdio as Client).fork({ A: "2" })).toThrow(
        /Forking stdio transport is not supported/
      );
    });

    test("forwards fetch to HTTP and SSE transports and isolates distinct fetch functions", async () => {
      const fetchA = vi.fn<typeof fetch>();
      const fetchB = vi.fn<typeof fetch>();
      const mgr = new ConnectionManager();

      const httpClientA = await mgr.createClient("http", "svc", {
        mode: "auto",
        transport: "http",
        url: "http://localhost:8000/mcp",
        headers: { Authorization: "Bearer tok" },
        elicitation: true,
        fetch: fetchA,
      });

      const httpClientB = await mgr.createClient("http", "svc", {
        mode: "auto",
        transport: "http",
        url: "http://localhost:8000/mcp",
        headers: { Authorization: "Bearer tok" },
        elicitation: true,
        fetch: fetchB,
      });

      expect(httpClientB).not.toBe(httpClientA);
      expect(mgr.get({ serverName: "svc", headers: { Authorization: "Bearer tok" }, fetch: fetchA })).toBe(httpClientA);
      expect(mgr.get({ serverName: "svc", headers: { Authorization: "Bearer tok" }, fetch: fetchB })).toBe(httpClientB);
      expect(StreamableHTTPClientTransport).toHaveBeenNthCalledWith(
        1,
        new URL("http://localhost:8000/mcp"),
        expect.objectContaining({ fetch: fetchA })
      );
      expect(StreamableHTTPClientTransport).toHaveBeenNthCalledWith(
        2,
        new URL("http://localhost:8000/mcp"),
        expect.objectContaining({ fetch: fetchB })
      );

      // Forking preserves the connection's fetch function.
      await httpClientA.fork({ "X-Tenant": "t1" });
      expect(StreamableHTTPClientTransport).toHaveBeenNthCalledWith(
        3,
        new URL("http://localhost:8000/mcp"),
        expect.objectContaining({ fetch: fetchA })
      );

      await mgr.createClient("sse", "legacy-sse", {
        mode: "legacy",
        transport: "sse",
        url: "http://localhost:8000/sse",
        automaticSSEFallback: false,
        fetch: fetchA,
      });
      expect(SSEClientTransport).toHaveBeenCalledWith(
        new URL("http://localhost:8000/sse"),
        expect.objectContaining({ fetch: fetchA })
      );
    });

    test("forwards maxBufferSize to stdio transport when set and omits it when unset", async () => {
      const mgr = new ConnectionManager();

      await mgr.createClient("stdio", "bounded", {
        mode: "auto",
        transport: "stdio",
        command: "node",
        args: ["server.js"],
        stderr: "inherit",
        elicitation: true,
        maxBufferSize: 1024 * 1024,
      });
      expect(StdioClientTransport).toHaveBeenLastCalledWith({
        command: "node",
        args: ["server.js"],
        env: undefined,
        stderr: "inherit",
        cwd: undefined,
        maxBufferSize: 1024 * 1024,
      });

      await mgr.createClient("stdio", "default-buffer", {
        mode: "auto",
        transport: "stdio",
        command: "node",
        args: ["server.js"],
        stderr: "inherit",
        elicitation: true,
      });
      expect(StdioClientTransport).toHaveBeenLastCalledWith({
        command: "node",
        args: ["server.js"],
        env: undefined,
        stderr: "inherit",
        cwd: undefined,
      });
    });
  });
});
