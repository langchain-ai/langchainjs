import { test, expect, expectTypeOf, vi } from "vitest";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import { zodToJsonSchema } from "../../utils/zod-to-json-schema/index.js";
import { FakeChatModel, FakeListChatModel } from "../../utils/testing/index.js";
import { HumanMessage } from "../../messages/human.js";
import { getBufferString } from "../../messages/utils.js";
import { AIMessage, AIMessageChunk } from "../../messages/ai.js";
import type { BaseMessage } from "../../messages/base.js";
import { RunCollectorCallbackHandler } from "../../tracers/run_collector.js";
import { BaseCallbackHandler } from "../../callbacks/base.js";
import { ChatGenerationChunk } from "../../outputs.js";
import type { LLMResult, ChatResult } from "../../outputs.js";
import { BaseChatModel } from "../chat_models.js";
import type { CallbackManagerForLLMRun } from "../../callbacks/manager.js";
import { StandardJSONSchemaV1, StandardSchemaV1 } from "@standard-schema/spec";
import { LangChainTracer } from "../../tracers/tracer_langchain.js";
import { awaitAllCallbacks } from "../../callbacks/promises.js";
import type { ChatModelStream } from "../stream.js";
import type { IterableReadableStream } from "../../utils/stream.js";
import type { StreamEvent } from "../../tracers/event_stream.js";
import type { LangSmithTracingClientInterface } from "langsmith";
import { ModelAbortError } from "../../errors/index.js";
import { InMemoryCache } from "../../caches/index.js";
import { RunnableLambda } from "../../runnables/base.js";

test("Test ChatModel accepts array shorthand for messages", async () => {
  const model = new FakeChatModel({});
  const response = await model.invoke([["human", "Hello there!"]]);
  expect(response.content).toEqual("Hello there!");
});

test("Test ChatModel accepts object shorthand for messages", async () => {
  const model = new FakeChatModel({});
  const response = await model.invoke([
    {
      type: "human",
      content: "Hello there!",
      additional_kwargs: {},
      example: true,
    },
  ]);
  expect(response.content).toEqual("Hello there!");
});

test("ChatModel streamEvents preserves chat and runnable overloads", () => {
  const model = new FakeChatModel({});
  const version: "v1" | "v2" = Math.random() > 0.5 ? "v1" : "v2";

  expectTypeOf(
    model.streamEvents("Hello there!")
  ).toEqualTypeOf<ChatModelStream>();
  expectTypeOf(
    model.streamEvents("Hello there!", {})
  ).toEqualTypeOf<ChatModelStream>();
  expectTypeOf(
    model.streamEvents("Hello there!", { version: "v1" })
  ).toMatchTypeOf<IterableReadableStream<StreamEvent>>();
  expectTypeOf(
    model.streamEvents("Hello there!", { version: "v2" })
  ).toMatchTypeOf<IterableReadableStream<StreamEvent>>();
  expectTypeOf(
    model.streamEvents("Hello there!", {
      version: "v2",
      encoding: "text/event-stream",
    })
  ).toMatchTypeOf<IterableReadableStream<Uint8Array>>();
  expectTypeOf(model.streamEvents("Hello there!", { version })).toMatchTypeOf<
    IterableReadableStream<StreamEvent>
  >();
  expectTypeOf(
    model.streamEvents("Hello there!", {
      version,
      encoding: "text/event-stream",
    })
  ).toMatchTypeOf<IterableReadableStream<Uint8Array>>();
});

test("Test ChatModel accepts object with role for messages", async () => {
  const model = new FakeChatModel({});
  const response = await model.invoke([
    {
      role: "human",
      content: "Hello there!!",
      example: true,
    },
  ]);
  expect(response.content).toEqual("Hello there!!");
});

test("Test ChatModel accepts several messages as objects with role", async () => {
  const model = new FakeChatModel({});
  const response = await model.invoke([
    {
      role: "system",
      content: "You are an assistant.",
    },
    {
      role: "human",
      content: [{ type: "text", text: "What is the weather in SF?" }],
      example: true,
    },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "call_123",
          function: {
            name: "get_weather",
            arguments: JSON.stringify({ location: "sf" }),
          },
          type: "function",
        },
      ],
    },
    {
      role: "tool",
      content: "Pretty nice right now!",
      tool_call_id: "call_123",
    },
  ]);
  expect(response.content).toEqual(
    [
      "You are an assistant.",
      JSON.stringify(
        [{ type: "text", text: "What is the weather in SF?" }],
        null,
        2
      ),
      "",
      "Pretty nice right now!",
    ].join("\n")
  );
});

test("Test ChatModel uses callbacks", async () => {
  const model = new FakeChatModel({});
  let acc = "";
  const response = await model.invoke("Hello there!", {
    callbacks: [
      {
        handleLLMNewToken: (token: string) => {
          acc += token;
        },
      },
    ],
  });
  expect(response.content).toEqual(acc);
});

test("Test ChatModel uses callbacks with a cache", async () => {
  const model = new FakeChatModel({
    cache: true,
  });
  let acc = "";
  const response = await model.invoke("Hello there!");
  const response2 = await model.invoke("Hello there!", {
    callbacks: [
      {
        handleLLMNewToken: (token: string) => {
          acc += token;
        },
      },
    ],
  });
  // If callbacks are backgrounded
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(response.content).toEqual(response2.content);
  expect(response2.content).toEqual(acc);
});

test("Test ChatModel legacy params withStructuredOutput", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput({
    includeRaw: false,
    schema: z.object({
      test: z.boolean(),
      nested: z.object({
        somethingelse: z.string(),
      }),
    }),
  });
  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

// test("Test ChatModel legacy params includeRaw withStructuredOutput", async () => {
//   const model = new FakeListChatModel({
//     responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
//   }).withStructuredOutput({
//     includeRaw: true,
//     schema: z.object({
//       test: z.boolean(),
//       nested: z.object({
//         somethingelse: z.string(),
//       }),
//     }),
//   });
//   const response = await model.invoke("Hello there!");
//   // @ts-expect-error legacy
//   console.log(response.nested);
//   console.log(response.parsed.nested);
// });

test("Test ChatModel withStructuredOutput with supplied type arg", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput<{ forcedArg: number }>({
    includeRaw: false,
    schema: z.object({
      test: z.boolean(),
      nested: z.object({
        somethingelse: z.string(),
      }),
    }),
  });
  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

test("Test ChatModel withStructuredOutput new syntax", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput<{ forcedArg: number }>(
    z.object({
      test: z.boolean(),
      nested: z.object({
        somethingelse: z.string(),
      }),
    })
  );
  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

test("Test ChatModel withStructuredOutput new syntax and JSON schema", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput(
    zodToJsonSchema(
      z.object({
        test: z.boolean(),
        nested: z.object({
          somethingelse: z.string(),
        }),
      })
    )
  );
  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

test("Test ChatModel withStructuredOutput new syntax and includeRaw", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput(
    z.object({
      test: z.boolean(),
      nested: z.object({
        somethingelse: z.string(),
      }),
    }),
    { includeRaw: true }
  );
  const response = await model.invoke("Hello there!");
  expect(response).toBeDefined();
});

test("Test ChatModel withStructuredOutput new syntax using zod v4", async () => {
  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput(
    z4.object({
      test: z4.boolean(),
      nested: z4.object({
        somethingelse: z4.string(),
      }),
    })
  );
  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

test("Test ChatModel can cache complex messages", async () => {
  const model = new FakeChatModel({
    cache: true,
  });
  if (!model.cache) {
    throw new Error("Cache not enabled");
  }

  const contentToCache = [
    {
      type: "text",
      text: "Hello there!",
    },
  ];
  const humanMessage = new HumanMessage({
    content: contentToCache,
  });

  const prompt = getBufferString([humanMessage]);
  // getBufferString now uses the `text` property which extracts only text content
  // from content blocks, producing compact output to avoid token inflation
  expect(prompt).toBe("Human: Hello there!");

  const llmKey = model._getSerializedCacheKeyParametersForCall({});

  // Invoke model to trigger cache update
  await model.invoke([humanMessage]);

  const value = await model.cache.lookup(prompt, llmKey);
  expect(value).toBeDefined();
  if (!value) return;

  // FakeChatModel returns m.text for text content (extracts text from blocks)
  // This is consistent with using the text property for compact representation
  expect(value[0].text).toEqual("Hello there!");

  expect("message" in value[0]).toBeTruthy();
  if (!("message" in value[0])) return;
  const cachedMsg = value[0].message as AIMessage;
  expect(cachedMsg.content).toEqual("Hello there!");
});

test("Test ChatModel with cache does not start multiple chat model runs", async () => {
  const model = new FakeChatModel({
    cache: true,
  });
  if (!model.cache) {
    throw new Error("Cache not enabled");
  }

  const contentToCache = [
    {
      type: "text",
      text: "Hello there again!",
    },
  ];
  const humanMessage = new HumanMessage({
    content: contentToCache,
  });

  const prompt = getBufferString([humanMessage]);
  const llmKey = model._getSerializedCacheKeyParametersForCall({});

  const value = await model.cache.lookup(prompt, llmKey);
  expect(value).toBeNull();

  const runCollector = new RunCollectorCallbackHandler();

  // Invoke model to trigger cache update
  const eventStream = model.streamEvents([humanMessage], {
    version: "v2",
    callbacks: [runCollector],
  });

  expect(await model.cache.lookup(prompt, llmKey)).toBeDefined();

  const events = [];
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events.length).toEqual(2);
  expect(events[0].event).toEqual("on_chat_model_start");
  expect(events[1].event).toEqual("on_chat_model_end");
  expect(runCollector.tracedRuns[0].extra?.cached).not.toBe(true);

  const eventStream2 = model.streamEvents([humanMessage], {
    version: "v2",
    callbacks: [runCollector],
  });

  const events2 = [];
  for await (const event of eventStream2) {
    events2.push(event);
  }
  expect(events2.length).toEqual(2);
  expect(events2[0].event).toEqual("on_chat_model_start");
  expect(events2[1].event).toEqual("on_chat_model_end");
  expect(runCollector.tracedRuns[1].extra?.cached).toBe(true);
});

test("Test ChatModel can emit a custom event", async () => {
  const model = new FakeListChatModel({
    responses: ["hi"],
    emitCustomEvent: true,
  });
  let customEvent;
  const response = await model.invoke([["human", "Hello there!"]], {
    callbacks: [
      {
        handleCustomEvent(_, data) {
          customEvent = data;
        },
      },
    ],
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(response.content).toEqual("hi");
  expect(customEvent).toBeDefined();
});

test("Test ChatModel can stream back a custom event", async () => {
  const model = new FakeListChatModel({
    responses: ["hi"],
    emitCustomEvent: true,
  });
  let customEvent;
  const eventStream = await model.streamEvents([["human", "Hello there!"]], {
    version: "v2",
  });
  for await (const event of eventStream) {
    if (event.event === "on_custom_event") {
      customEvent = event;
    }
  }
  expect(customEvent).toBeDefined();
});

test(`Test ChatModel should not serialize a passed "cache" parameter`, async () => {
  const model = new FakeListChatModel({
    responses: ["hi"],
    emitCustomEvent: true,
    cache: true,
  });
  expect(JSON.stringify(model)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","fake-list","FakeListChatModel"],"kwargs":{"responses":["hi"],"emit_custom_event":true}}`
  );
});

test("Test ChatModel withStructuredOutput with Standard Schema", async () => {
  const mockStandardSchema: StandardSchemaV1 & StandardJSONSchemaV1 = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) => ({
        value: value as Record<string, unknown>,
      }),
      jsonSchema: {
        input: () => ({
          type: "object",
          properties: {
            test: { type: "boolean" },
            nested: {
              type: "object",
              properties: {
                somethingelse: { type: "string" },
              },
            },
          },
          required: ["test", "nested"],
        }),
        output: () => ({
          type: "object",
          properties: {
            test: { type: "boolean" },
            nested: {
              type: "object",
              properties: {
                somethingelse: { type: "string" },
              },
            },
          },
          required: ["test", "nested"],
        }),
      },
    },
  };

  const model = new FakeListChatModel({
    responses: [`{ "test": true, "nested": { "somethingelse": "somevalue" } }`],
  }).withStructuredOutput(mockStandardSchema);

  const response = await model.invoke("Hello there!");
  expect(response).toEqual({
    test: true,
    nested: { somethingelse: "somevalue" },
  });
});

test("Test ChatModel passes invocationParams to tracer inheritable metadata", async () => {
  // Create a custom chat model that returns specific invocation params
  class ChatModelWithInvocationParams extends FakeChatModel {
    invocationParams() {
      return {
        temperature: 0.7,
        max_tokens: 100,
        model: "test-model",
      };
    }
  }

  const createRunMock = vi.fn().mockResolvedValue(undefined);
  const updateRunMock = vi.fn().mockResolvedValue(undefined);
  const mockClient = {
    createRun: createRunMock,
    updateRun: updateRunMock,
  } as LangSmithTracingClientInterface;
  const tracer = new LangChainTracer({ client: mockClient });

  const model = new ChatModelWithInvocationParams({});
  await model.invoke("Hello there!", { callbacks: [tracer] });
  await awaitAllCallbacks();

  expect(createRunMock).toHaveBeenCalled();
  const postedRun = createRunMock.mock.calls[0]?.[0];
  // Verify invocation params are passed to tracer metadata
  expect(postedRun.extra?.metadata?.temperature).toBe(0.7);
  expect(postedRun.extra?.metadata?.max_tokens).toBe(100);
  expect(postedRun.extra?.metadata?.model).toBe("test-model");
});

test("Test ChatModel streaming does not include invocationParams in token events", async () => {
  // Create a custom streaming chat model that returns specific invocation params
  class StreamingChatModelWithInvocationParams extends FakeListChatModel {
    invocationParams() {
      return {
        temperature: 0.8,
        max_tokens: 50,
        model: "streaming-test-model",
      };
    }
  }

  const createRunMock = vi.fn().mockResolvedValue(undefined);
  const updateRunMock = vi.fn().mockResolvedValue(undefined);
  const mockClient = {
    createRun: createRunMock,
    updateRun: updateRunMock,
  } as LangSmithTracingClientInterface;
  const tracer = new LangChainTracer({ client: mockClient });

  const model = new StreamingChatModelWithInvocationParams({
    responses: ["Hello world!"],
  });

  // Use streamEvents to capture all events
  const eventStream = model.streamEvents("Hello there!", {
    version: "v2",
    callbacks: [tracer],
  });
  const events = [];
  for await (const event of eventStream) {
    events.push(event);
  }
  await awaitAllCallbacks();

  // Verify invocation params are passed to tracer metadata at run start
  // This is the key assertion - tracerInheritableMetadata goes to the tracer
  expect(createRunMock).toHaveBeenCalled();
  const postedRun = createRunMock.mock.calls[0]?.[0];
  expect(postedRun.extra?.metadata?.temperature).toBe(0.8);
  expect(postedRun.extra?.metadata?.max_tokens).toBe(50);
  expect(postedRun.extra?.metadata?.model).toBe("streaming-test-model");

  // Verify that streamEvents metadata does NOT contain invocation params
  // This is because tracerInheritableMetadata is only passed to tracers,
  // not to the EventStreamCallbackHandler which generates streamEvents
  const startEvent = events.find((e) => e.event === "on_chat_model_start");
  expect(startEvent).toBeDefined();
  expect(startEvent?.metadata?.temperature).toBeUndefined();
  expect(startEvent?.metadata?.max_tokens).toBeUndefined();
  expect(startEvent?.metadata?.model).toBeUndefined();

  // Verify that stream events also don't have invocation params in metadata
  const streamEventsList = events.filter(
    (e) => e.event === "on_chat_model_stream"
  );
  expect(streamEventsList.length).toBeGreaterThan(0);
  for (const streamEvent of streamEventsList) {
    // Metadata should NOT contain invocation params (not passed to EventStreamCallbackHandler)
    expect(streamEvent.metadata?.temperature).toBeUndefined();
    expect(streamEvent.metadata?.max_tokens).toBeUndefined();
    expect(streamEvent.metadata?.model).toBeUndefined();
    // And the chunk data itself should also NOT contain invocation params
    const chunkStr = JSON.stringify(streamEvent.data?.chunk ?? {});
    expect(chunkStr).not.toContain('"temperature":0.8');
    expect(chunkStr).not.toContain('"max_tokens":50');
    expect(chunkStr).not.toContain('"model":"streaming-test-model"');
  }
});

test("Test ChatModel applies v1 outputVersion after implicit streaming aggregation", async () => {
  class PreferStreamingCallbackHandler extends BaseCallbackHandler {
    name = "prefer-streaming";

    lc_prefer_streaming = true;

    handleLLMNewToken() {}
  }

  const model = new FakeListChatModel({
    responses: ["Hello world!"],
  });

  const response = await model.invoke("Hello there!", {
    outputVersion: "v1",
    callbacks: [new PreferStreamingCallbackHandler()],
  });

  expect(response.response_metadata.output_version).toBe("v1");
  expect(response.content).toEqual([
    {
      type: "text",
      text: "Hello world!",
    },
  ]);
});

class DeltaUsageChatModel extends BaseChatModel {
  _llmType() {
    return "delta-usage-fake";
  }

  async _generate(
    _messages: BaseMessage[],
    _options: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun
  ): Promise<ChatResult> {
    throw new Error("DeltaUsageChatModel only supports streaming");
  }

  async *_streamResponseChunks(): AsyncGenerator<ChatGenerationChunk> {
    const deltas = [
      {
        content: "Hello",
        usage: { input_tokens: 10, output_tokens: 1, total_tokens: 11 },
      },
      {
        content: " world",
        usage: { input_tokens: 0, output_tokens: 4, total_tokens: 4 },
      },
      {
        content: "!",
        usage: { input_tokens: 0, output_tokens: 7, total_tokens: 7 },
      },
    ];
    for (const d of deltas) {
      yield new ChatGenerationChunk({
        text: d.content,
        message: new AIMessageChunk({
          content: d.content,
          usage_metadata: d.usage,
        }),
      });
    }
  }
}

test("Test ChatModel .stream() builds llmOutput.tokenUsage from accumulated usage, not the last chunk's delta", async () => {
  const model = new DeltaUsageChatModel({});
  let callbackResult: LLMResult | undefined;

  const stream = await model.stream("hi", {
    callbacks: [
      {
        handleLLMEnd: async (output: LLMResult) => {
          callbackResult = output;
        },
      },
    ],
  });

  let full: AIMessageChunk | undefined;
  for await (const chunk of stream) {
    full = full ? full.concat(chunk) : chunk;
  }

  expect(full?.usage_metadata).toMatchObject({
    input_tokens: 10,
    output_tokens: 12,
    total_tokens: 22,
  });
  expect(callbackResult?.llmOutput?.tokenUsage).toEqual({
    promptTokens: 10,
    completionTokens: 12,
    totalTokens: 22,
  });
});

test("Test ChatModel .invoke() with a streaming-preferring callback builds llmOutput.tokenUsage from accumulated usage", async () => {
  class PreferStreamingCallbackHandler extends BaseCallbackHandler {
    name = "prefer-streaming";

    lc_prefer_streaming = true;

    handleLLMNewToken() {}
  }

  const model = new DeltaUsageChatModel({});
  let callbackResult: LLMResult | undefined;

  await model.invoke("hi", {
    callbacks: [
      new PreferStreamingCallbackHandler(),
      {
        handleLLMEnd: async (output: LLMResult) => {
          callbackResult = output;
        },
      },
    ],
  });

  expect(callbackResult?.llmOutput?.tokenUsage).toEqual({
    promptTokens: 10,
    completionTokens: 12,
    totalTokens: 22,
  });
});

/** Replays prepared chunks, as a provider streams them. */
class ReplayChatModel extends BaseChatModel {
  constructor(
    private readonly chunks: ChatGenerationChunk[],
    private readonly afterChunk?: (index: number) => void
  ) {
    super({});
  }

  _llmType() {
    return "replay-fake";
  }

  async _generate(): Promise<ChatResult> {
    throw new Error("ReplayChatModel only supports streaming");
  }

  async *_streamResponseChunks(): AsyncGenerator<ChatGenerationChunk> {
    for (const [index, chunk] of this.chunks.entries()) {
      yield chunk;
      this.afterChunk?.(index);
    }
  }
}

class PreferStreamingHandler extends BaseCallbackHandler {
  name = "prefer-streaming";

  lc_prefer_streaming = true;

  handleLLMNewToken() {}
}

/**
 * Text, then three parallel tool calls shaped as the OpenAI Responses API
 * streams them (the call, then its arguments in two deltas), then usage.
 */
function parallelToolCallChunks(): ChatGenerationChunk[] {
  const chunks = [
    new ChatGenerationChunk({
      text: "Checking",
      message: new AIMessageChunk({
        id: "msg_1",
        content: [{ type: "text", text: "Checking", index: 0 }],
        response_metadata: { model_provider: "openai" },
      }),
    }),
  ];
  for (let index = 1; index <= 3; index++) {
    const callId = `call_${index}`;
    chunks.push(
      new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: [],
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              name: "lookup",
              args: "",
              id: callId,
              index,
            },
          ],
          additional_kwargs: {
            __openai_function_call_ids__: { [callId]: `fc_${index}` },
          },
          response_metadata: { model_provider: "openai" },
        }),
      }),
      new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: [],
          tool_call_chunks: [
            { type: "tool_call_chunk", args: '{"ticket":', index },
          ],
        }),
      }),
      new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: [],
          tool_call_chunks: [
            { type: "tool_call_chunk", args: `${index}}`, index },
          ],
        }),
      })
    );
  }
  chunks.push(
    new ChatGenerationChunk({
      text: " done",
      generationInfo: { finished: true },
      message: new AIMessageChunk({
        content: [{ type: "text", text: " done", index: 0 }],
        usage_metadata: { input_tokens: 5, output_tokens: 9, total_tokens: 14 },
      }),
    })
  );
  return chunks;
}

/** String content, with whole tool calls on later chunks. */
function textAndToolCallChunks(): ChatGenerationChunk[] {
  return [
    new ChatGenerationChunk({
      text: "Hel",
      message: new AIMessageChunk({ id: "msg_2", content: "Hel" }),
    }),
    new ChatGenerationChunk({
      text: "lo",
      message: new AIMessageChunk({
        content: "lo",
        tool_calls: [{ id: "a", name: "x", args: { q: 1 }, type: "tool_call" }],
      }),
    }),
    new ChatGenerationChunk({
      text: "!",
      message: new AIMessageChunk({
        content: "!",
        tool_calls: [{ id: "b", name: "y", args: { q: 2 }, type: "tool_call" }],
      }),
    }),
  ];
}

function foldWithConcat(chunks: ChatGenerationChunk[]): ChatGenerationChunk {
  return chunks.reduce((aggregate, chunk) => aggregate.concat(chunk));
}

function aggregatedFields(message: BaseMessage) {
  const ai = message as AIMessageChunk;
  return {
    content: ai.content,
    additional_kwargs: ai.additional_kwargs,
    response_metadata: ai.response_metadata,
    id: ai.id,
    tool_call_chunks: ai.tool_call_chunks,
    tool_calls: ai.tool_calls,
    invalid_tool_calls: ai.invalid_tool_calls,
    usage_metadata: ai.usage_metadata,
  };
}

const streamedFixtures = [
  ["parallel tool call chunks", parallelToolCallChunks],
  ["string content and whole tool calls", textAndToolCallChunks],
] as const;

test.each(streamedFixtures)(
  "Test ChatModel .invoke() on a stream of %s aggregates it as concat does",
  async (_name, fixture) => {
    const chunks = fixture();
    const message = await new ReplayChatModel(chunks).invoke("hi", {
      callbacks: [new PreferStreamingHandler()],
    });

    expect(aggregatedFields(message)).toEqual(
      aggregatedFields(foldWithConcat(chunks).message)
    );
  }
);

test.each(streamedFixtures)(
  "Test ChatModel .stream() on a stream of %s reports the aggregate concat builds",
  async (_name, fixture) => {
    const chunks = fixture();
    let output: LLMResult | undefined;
    const stream = await new ReplayChatModel(chunks).stream("hi", {
      callbacks: [
        {
          handleLLMEnd: async (result) => {
            output = result;
          },
        },
      ],
    });
    for await (const _chunk of stream) {
      // Drain the stream.
    }

    const generation = output?.generations[0][0] as ChatGenerationChunk;
    expect(generation.text).toBe(foldWithConcat(chunks).text);
    expect(aggregatedFields(generation.message)).toEqual(
      aggregatedFields(foldWithConcat(chunks).message)
    );
  }
);

test("Test ChatModel .invoke() parses parallel tool calls streamed in chunks", async () => {
  const message = await new ReplayChatModel(parallelToolCallChunks()).invoke(
    "hi",
    { callbacks: [new PreferStreamingHandler()] }
  );

  expect(message.tool_calls).toEqual([
    { type: "tool_call", id: "call_1", name: "lookup", args: { ticket: 1 } },
    { type: "tool_call", id: "call_2", name: "lookup", args: { ticket: 2 } },
    { type: "tool_call", id: "call_3", name: "lookup", args: { ticket: 3 } },
  ]);
  expect(message.additional_kwargs.__openai_function_call_ids__).toEqual({
    call_1: "fc_1",
    call_2: "fc_2",
    call_3: "fc_3",
  });
  expect(message.content).toEqual([
    { type: "text", text: "Checking done", index: 0 },
  ]);
});

test("Test ChatModel .invoke() leaves the streamed chunks as they were", async () => {
  const chunks = parallelToolCallChunks();
  const before = chunks.map((chunk) =>
    structuredClone({
      content: chunk.message.content,
      additional_kwargs: chunk.message.additional_kwargs,
      tool_call_chunks: (chunk.message as AIMessageChunk).tool_call_chunks,
    })
  );

  await new ReplayChatModel(chunks).invoke("hi", {
    callbacks: [new PreferStreamingHandler()],
  });

  expect(
    chunks.map((chunk) => ({
      content: chunk.message.content,
      additional_kwargs: chunk.message.additional_kwargs,
      tool_call_chunks: (chunk.message as AIMessageChunk).tool_call_chunks,
    }))
  ).toEqual(before);
});

test("Test ChatModel .invoke() aborted mid-stream reports the chunks so far as partial output", async () => {
  const chunks = parallelToolCallChunks();
  const controller = new AbortController();
  const model = new ReplayChatModel(chunks, (index) => {
    if (index === 4) controller.abort();
  });

  const error = await model
    .invoke("hi", {
      signal: controller.signal,
      callbacks: [new PreferStreamingHandler()],
    })
    .catch((err: unknown) => err);

  expect(error).toBeInstanceOf(ModelAbortError);
  expect(aggregatedFields((error as ModelAbortError).partialOutput!)).toEqual(
    aggregatedFields(foldWithConcat(chunks.slice(0, 5)).message)
  );
});

test("Test ChatModel .stream() reports a failed chunk merge to handleLLMError", async () => {
  const chunks = [
    new ChatGenerationChunk({
      text: "a",
      message: new AIMessageChunk({
        content: "a",
        additional_kwargs: { extra: "text" },
      }),
    }),
    new ChatGenerationChunk({
      text: "b",
      message: new AIMessageChunk({
        content: "b",
        additional_kwargs: { extra: 1 },
      }),
    }),
  ];
  const errors: unknown[] = [];
  const stream = await new ReplayChatModel(chunks).stream("hi", {
    callbacks: [
      {
        handleLLMError: async (err) => {
          errors.push(err);
        },
      },
    ],
  });

  await expect(async () => {
    for await (const _chunk of stream) {
      // Drain the stream.
    }
  }).rejects.toThrow("already exists in the message chunk");
  expect(errors).toHaveLength(1);
});

test("Test ChatModel cache ignores runtime-only call options like signal and timeout", async () => {
  const model = new FakeListChatModel({
    responses: ["answer-1", "answer-2", "answer-3"],
    cache: new InMemoryCache(),
  });

  const direct = await model.invoke("same prompt");
  const withSignal = await model.invoke("same prompt", {
    signal: new AbortController().signal,
  });
  const withTimeout = await model.invoke("same prompt", {
    timeout: 10_000,
  });
  const withSignalAndTimeout = await model.invoke("same prompt", {
    signal: new AbortController().signal,
    timeout: 10_000,
  });
  const withMaxRetries = await model.invoke("same prompt", {
    maxRetries: 0,
  });
  const withTracingOptions = await model.invoke("same prompt", {
    tags: ["test-tag"],
    metadata: { trace: true },
    runName: "custom-run",
    runId: "00000000-0000-0000-0000-000000000001",
  });

  expect(direct.content).toBe("answer-1");
  expect(withSignal.content).toBe("answer-1");
  expect(withTimeout.content).toBe("answer-1");
  expect(withSignalAndTimeout.content).toBe("answer-1");
  expect(withMaxRetries.content).toBe("answer-1");
  expect(withTracingOptions.content).toBe("answer-1");
});

test("Test ChatModel cache hits when populated with signal/timeout and read without", async () => {
  const modelWithSignalFirst = new FakeListChatModel({
    responses: ["answer-1", "answer-2"],
    cache: new InMemoryCache(),
  });
  const first = await modelWithSignalFirst.invoke("same prompt", {
    signal: new AbortController().signal,
  });
  const second = await modelWithSignalFirst.invoke("same prompt");
  expect(first.content).toBe("answer-1");
  expect(second.content).toBe("answer-1");

  const modelWithTimeoutFirst = new FakeListChatModel({
    responses: ["answer-1", "answer-2"],
    cache: new InMemoryCache(),
  });
  const chain = RunnableLambda.from((input: string) => input).pipe(
    modelWithTimeoutFirst
  );
  const chained = await chain.invoke("same prompt", { timeout: 10_000 });
  const direct = await modelWithTimeoutFirst.invoke("same prompt");
  expect(chained.content).toBe("answer-1");
  expect(direct.content).toBe("answer-1");
});

test("Test ChatModel cache key excludes runtime options while keeping model params and forwarding signal", async () => {
  let receivedSignal: AbortSignal | undefined;
  let calls = 0;

  class SignalRecordingChatModel extends BaseChatModel {
    _llmType() {
      return "signal-recording";
    }

    async _generate(
      _messages: BaseMessage[],
      options: this["ParsedCallOptions"]
    ): Promise<ChatResult> {
      calls += 1;
      receivedSignal = options.signal;
      const text = options.stop?.length
        ? `stopped:${options.stop.join(",")}:${calls}`
        : `call:${calls}`;
      return {
        generations: [{ text, message: new AIMessage(text) }],
      };
    }
  }

  const model = new SignalRecordingChatModel({
    cache: new InMemoryCache(),
  });

  const controller = new AbortController();
  const baseKey = model._getSerializedCacheKeyParametersForCall({});
  const keyWithRuntimeOptions = model._getSerializedCacheKeyParametersForCall({
    signal: controller.signal,
    timeout: 5_000,
    promptIndex: 2,
    maxRetries: 1,
    callbacks: [],
    tags: ["a"],
    metadata: { k: "v" },
    runName: "run",
    runId: "id",
    recursionLimit: 10,
    maxConcurrency: 2,
    configurable: { foo: "bar" },
  });
  const keyWithStop = model._getSerializedCacheKeyParametersForCall({
    stop: ["END"],
  });

  expect(keyWithRuntimeOptions).toBe(baseKey);
  expect(keyWithStop).not.toBe(baseKey);

  // First call with signal misses cache and forwards signal to _generate
  const res1 = await model.invoke("hello", { signal: controller.signal });
  expect(res1.content).toBe("call:1");
  expect(receivedSignal).toBe(controller.signal);
  expect(calls).toBe(1);

  // Second call without signal hits cache
  const res2 = await model.invoke("hello");
  expect(res2.content).toBe("call:1");
  expect(calls).toBe(1);

  // Call with different model parameter (stop) misses cache
  const res3 = await model.invoke("hello", { stop: ["END"] });
  expect(res3.content).toBe("stopped:END:2");
  expect(calls).toBe(2);
});
