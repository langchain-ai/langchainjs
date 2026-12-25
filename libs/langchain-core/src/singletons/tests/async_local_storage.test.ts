import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, vi } from "vitest";
import { v4 } from "../../utils/uuid/index.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { AsyncLocalStorageProviderSingleton } from "../index.js";
import {
  setContextVariable,
  getContextVariable,
} from "../async_local_storage/context.js";
import { RunnableLambda } from "../../runnables/base.js";
import { FakeListChatModel } from "../../utils/testing/index.js";
import { getCallbackManagerForConfig } from "../../runnables/config.js";
import { BaseCallbackHandler } from "../../callbacks/base.js";
import { LangChainTracer } from "../../tracers/tracer_langchain.js";
import { AsyncGeneratorWithSetup } from "../../utils/stream.js";
import { tool } from "../../tools/index.js";

class FakeCallbackHandler extends BaseCallbackHandler {
  name = `fake-${v4()}`;
}

test("Config should be automatically populated after setting global async local storage", async () => {
  const inner = RunnableLambda.from((_, config) => config);
  const outer = RunnableLambda.from(async (input) => {
    const res = await inner.invoke(input);
    return res;
  });
  const res1 = await outer.invoke(
    { hi: true },
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["tester"],
    }
  );
  expect(res1?.tags).toEqual([]);
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
    new AsyncLocalStorage()
  );
  const res2 = await outer.invoke(
    { hi: true },
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["tester"],
    }
  );
  expect(res2?.tags).toEqual(["tester"]);

  const stream = await outer.stream(
    { hi2: true },
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["stream_tester"],
    }
  );
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  expect(chunks.length).toEqual(1);
  expect(chunks[0]).toEqual(
    expect.objectContaining({
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["stream_tester"],
    })
  );

  const outer2 = RunnableLambda.from(async () => inner);
  const res3 = await outer2.invoke(
    {},
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["test_recursive"],
    }
  );
  expect(res3?.tags).toEqual(["test_recursive"]);
  const stream2 = await outer2.stream(
    {},
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["stream_test_recursive"],
    }
  );
  const chunks2 = [];
  for await (const chunk of stream2) {
    chunks2.push(chunk);
  }
  expect(chunks2.length).toEqual(1);
  expect(chunks2[0]).toEqual(
    expect.objectContaining({
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["stream_test_recursive"],
    })
  );

  const inner2 = RunnableLambda.from((_, config) => config).withConfig({
    runName: "inner_test_run",
  });
  const outer3 = RunnableLambda.from(async (input) => {
    const res = await inner2.invoke(input);
    return res;
  });

  const res4 = await outer3.invoke(
    { hi: true },
    {
      configurable: {
        sampleKey: "sampleValue",
      },
      tags: ["tester_with_config"],
    }
  );
  expect(res4?.tags).toEqual(["tester_with_config"]);

  const chatModel = new FakeListChatModel({ responses: ["test"] });
  const outer4 = RunnableLambda.from(async () => {
    const res = await chatModel.invoke("hey");
    return res;
  });

  const eventStream = await outer4.streamEvents(
    { hi: true },
    { version: "v1" }
  );
  const events = [];
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(
    events.filter((event) => event.event === "on_llm_start").length
  ).toEqual(1);
});

test("Runnable streamEvents method with streaming nested in a RunnableLambda", async () => {
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
    new AsyncLocalStorage()
  );
  const chat = new FakeListChatModel({
    responses: ["Hello"],
  });
  const outerRunId = v4();
  const innerRunId = v4();
  const innerRunId2 = v4();
  const dummyHandler = new FakeCallbackHandler();
  const myFunc = async (input: string) => {
    const outerCallbackManager = await getCallbackManagerForConfig(
      AsyncLocalStorageProviderSingleton.getRunnableConfig()
    );
    expect(outerCallbackManager?.getParentRunId()).toEqual(outerRunId);

    const nestedLambdaWithOverriddenCallbacks = RunnableLambda.from(
      async (_: string, config) => {
        expect(
          config?.callbacks?.handlers.filter(
            // oxlint-disable-next-line @typescript-eslint/no-explicit-any
            (handler: any) => handler.name !== "langchain_tracer"
          )
        ).toEqual([]);
      }
    );
    await nestedLambdaWithOverriddenCallbacks.invoke(input, {
      runId: innerRunId,
      callbacks: [],
    });

    const nestedLambdaWithoutOverriddenCallbacks = RunnableLambda.from(
      async (_: string, config) => {
        const innerCallbackManager = await getCallbackManagerForConfig(
          AsyncLocalStorageProviderSingleton.getRunnableConfig()
        );
        expect(innerCallbackManager?.getParentRunId()).toEqual(innerRunId2);
        expect(config?.callbacks?.handlers).toContain(dummyHandler);
      }
    );
    await nestedLambdaWithoutOverriddenCallbacks.invoke(input, {
      runId: innerRunId2,
    });

    for await (const _ of await chat.stream(input)) {
      // no-op
    }
  };

  const myNestedLambda = RunnableLambda.from(myFunc);

  const events = [];
  for await (const event of myNestedLambda.streamEvents("hello", {
    version: "v1",
    runId: outerRunId,
    callbacks: [dummyHandler],
  })) {
    events.push(event);
  }
  const chatModelStreamEvent = events.find((event) => {
    return event.event === "on_llm_stream";
  });
  expect(chatModelStreamEvent).toBeDefined();
});

test("runWithConfig releases lc:child_config when async run settles even if Keep-Alive sockets pin the ALS store", async () => {
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
    new AsyncLocalStorage()
  );

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { Connection: "keep-alive" });
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });

  let capturedStoreDuringRun: Record<PropertyKey, unknown> | undefined;

  try {
    const runIsolatedRequest = async () => {
      let heavySessionState: { buffer: string } | undefined = {
        buffer: "x".repeat(64 * 1024),
      };
      const weakState = new WeakRef(heavySessionState);

      const runnable = RunnableLambda.from(async () => {
        capturedStoreDuringRun =
          AsyncLocalStorageProviderSingleton.getInstance().getStore();
        expect(
          AsyncLocalStorageProviderSingleton.getRunnableConfig()?.configurable
            ?.sessionState
        ).toBeDefined();

        await new Promise<string>((resolve, reject) => {
          const req = http.get(
            `http://127.0.0.1:${port}/`,
            { agent: keepAliveAgent },
            (res) => {
              let body = "";
              res.setEncoding("utf8");
              res.on("data", (chunk) => {
                body += chunk;
              });
              res.on("end", () => {
                // Ambient config is still available throughout async I/O inside the run
                expect(
                  AsyncLocalStorageProviderSingleton.getRunnableConfig()
                    ?.configurable?.sessionState
                ).toBeDefined();
                resolve(body);
              });
            }
          );
          req.on("error", reject);
        });
        return "done";
      });

      const config = {
        configurable: { sessionState: heavySessionState },
      };
      heavySessionState = undefined;

      await runnable.invoke("ping", config);
      return weakState;
    };

    const weakState = await runIsolatedRequest();

    // Give Node.js a tick to return the Keep-Alive socket to `freeSockets`
    await new Promise((r) => setTimeout(r, 20));
    expect(Object.keys(keepAliveAgent.freeSockets).length).toBeGreaterThan(0);

    // The ALS RunTree object captured by the pooled Keep-Alive socket no longer retains `lc:child_config`
    expect(capturedStoreDuringRun).toBeDefined();
    const extra = capturedStoreDuringRun?.extra as
      | Record<PropertyKey, unknown>
      | undefined;
    expect(extra?.[Symbol.for("lc:child_config")]).toBeUndefined();

    const gcFn = (globalThis as { gc?: () => void }).gc;
    if (typeof gcFn === "function") {
      gcFn();
      await new Promise((r) => setTimeout(r, 20));
      gcFn();
      expect(weakState.deref()).toBeUndefined();
    }
  } finally {
    keepAliveAgent.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("runWithConfig preserves nested config, setContextVariable, traceable(), streaming first-chunk, and unstructured async tools", async () => {
  const { traceable } = await import("langsmith/traceable");
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
    new AsyncLocalStorage()
  );

  // 1. Nested RunnableLambda (normal + throwing) restores outer config and cleans up on exit
  const tracedHelper = traceable(
    async (val: string) => {
      await new Promise((r) => setTimeout(r, 5));
      return `${val}-traced`;
    },
    { name: "helper", tracingEnabled: false }
  );

  let storeAfterContextVar: Record<PropertyKey, unknown> | undefined;

  const asyncUnstructuredTool = tool(
    async (input: string) => {
      await new Promise((r) => setTimeout(r, 10));
      const ambientTags =
        AsyncLocalStorageProviderSingleton.getRunnableConfig()?.tags;
      return `${input}:${(ambientTags ?? []).join(",")}`;
    },
    {
      name: "async_echo",
      description: "Echo input with ambient tags after async delay",
    }
  );

  const failingInner = RunnableLambda.from(async () => {
    await new Promise((r) => setTimeout(r, 5));
    throw new Error("inner-boom");
  });

  const outer = RunnableLambda.from(async (input: string) => {
    setContextVariable("requestId", "req-42");
    storeAfterContextVar =
      AsyncLocalStorageProviderSingleton.getInstance().getStore();
    expect(getContextVariable("requestId")).toBe("req-42");

    await expect(
      failingInner.invoke("x", { tags: ["failing-tag"] })
    ).rejects.toThrow("inner-boom");

    // Outer ambient config and context variable remain intact after inner failure
    expect(
      AsyncLocalStorageProviderSingleton.getRunnableConfig()?.tags
    ).toEqual(["outer-tag"]);
    expect(getContextVariable("requestId")).toBe("req-42");

    const toolOut = await asyncUnstructuredTool.invoke(input);
    return tracedHelper(toolOut);
  });

  const out = await outer.invoke("hello", { tags: ["outer-tag"] });
  expect(out).toBe("hello:outer-tag-traced");

  // Store swapped in via setContextVariable (`enterWith`) also had `lc:child_config` and child promises cleaned up
  expect(
    (storeAfterContextVar?.extra as Record<PropertyKey, unknown> | undefined)?.[
      Symbol.for("lc:child_config")
    ]
  ).toBeUndefined();
  expect(
    storeAfterContextVar?.[Symbol.for("lc:child_run_end_promises")]
  ).toBeUndefined();

  // 2. AsyncGeneratorWithSetup first chunk with LangChainTracer retains ambient config until first chunk resolves, then cleans up
  const mockClient = {
    createRun: vi.fn().mockResolvedValue(undefined),
    updateRun: vi.fn().mockResolvedValue(undefined),
  };
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  const tracer = new LangChainTracer({ client: mockClient as any });
  const parentCbManager = await getCallbackManagerForConfig({
    callbacks: [tracer],
  });
  const parentRunManager = await parentCbManager?.handleChainStart(
    { lc: 1, type: "not_implemented", id: ["test"] },
    { input: "go" }
  );
  const childCallbacks = parentRunManager?.getChild();

  let firstChunkAmbientMeta: Record<string, unknown> | undefined;
  let firstChunkStore: Record<PropertyKey, unknown> | undefined;

  const stream = new AsyncGeneratorWithSetup({
    generator: (async function* () {
      await new Promise((r) => setTimeout(r, 15));
      firstChunkStore =
        AsyncLocalStorageProviderSingleton.getInstance().getStore();
      firstChunkAmbientMeta =
        AsyncLocalStorageProviderSingleton.getRunnableConfig()?.metadata;
      yield "chunk-1";
      await new Promise((r) => setTimeout(r, 10));
      yield "chunk-2";
    })(),
    config: {
      callbacks: childCallbacks,
      metadata: { streamKey: "stream-val" },
    },
  });
  await stream.setup;

  const collected: string[] = [];
  for await (const chunk of stream) {
    collected.push(chunk);
  }

  expect(collected).toEqual(["chunk-1", "chunk-2"]);
  expect(firstChunkAmbientMeta).toMatchObject({ streamKey: "stream-val" });
  expect(
    (firstChunkStore?.extra as Record<PropertyKey, unknown> | undefined)?.[
      Symbol.for("lc:child_config")
    ]
  ).toBeUndefined();
});
