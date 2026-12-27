/* oxlint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { InMemoryStore } from "@langchain/core/stores";
import { SerializedConstructor } from "@langchain/core/load/serializable";
import { load } from "@langchain/core/load";
import { z } from "zod/v3";
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { concat } from "@langchain/core/utils/stream";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { schemaToGeminiParameters } from "../utils/zod_to_gemini_parameters.js";
import { getGeminiAPI } from "../utils/gemini.js";
import { getAnthropicAPI } from "../utils/anthropic.js";
import {
  AnthropicRequest,
  AnthropicStreamContentBlockDeltaEvent,
  AnthropicStreamContentBlockStartEvent,
  AnthropicStreamContentBlockStopEvent,
  GeminiPartFileData,
  GeminiPartInlineData,
  GeminiPartText,
  GeminiRequest,
} from "../types.js";
import {
  BackedBlobStore,
  BlobStore,
  MediaBlob,
  MediaManager,
  ReadThroughBlobStore,
  SimpleWebBlobStore,
} from "../experimental/utils/media_core.js";
import {
  ReadableJsonStream,
  ReadableSseJsonStream,
  ReadableSseStream,
} from "../utils/stream.js";

describe("anthropic formatting", () => {
  test("round-trips streamed tool calls with complete arguments matched by id", async () => {
    const anthropic = getAnthropicAPI();
    let accumulated = new AIMessageChunk({ content: [] });
    const calls = [
      { id: "toolu_sf", city: "SF" },
      { id: "toolu_paris", city: "Paris" },
    ];

    for (const [index, call] of calls.entries()) {
      const events: (
        | AnthropicStreamContentBlockStartEvent
        | AnthropicStreamContentBlockDeltaEvent
        | AnthropicStreamContentBlockStopEvent
      )[] = [
        {
          type: "content_block_start",
          index,
          content_block: {
            type: "tool_use",
            id: call.id,
            name: "lookup_weather",
            input: {},
          },
        },
        ...['{"city":', JSON.stringify(call.city), "}"].map(
          (partial_json): AnthropicStreamContentBlockDeltaEvent => ({
            type: "content_block_delta",
            index,
            delta: { type: "input_json_delta", partial_json },
          })
        ),
        { type: "content_block_stop", index },
      ];
      for (const data of events) {
        const chunk = anthropic.responseToChatGeneration({ data });
        if (chunk) {
          accumulated = accumulated.concat(chunk.message as AIMessageChunk);
        }
      }
    }

    expect(accumulated.tool_calls?.map((call) => call.args)).toEqual([
      { city: "SF" },
      { city: "Paris" },
    ]);
    accumulated.tool_calls?.reverse();
    const request = (await anthropic.formatData(
      [
        new HumanMessage("Check the weather."),
        accumulated,
        ...calls.map(
          (call) => new ToolMessage({ tool_call_id: call.id, content: "Sunny" })
        ),
      ],
      { maxOutputTokens: 256 }
    )) as AnthropicRequest;

    expect(request.messages[1]).toEqual({
      role: "assistant",
      content: calls.map((call) => ({
        type: "tool_use",
        id: call.id,
        name: "lookup_weather",
        input: { city: call.city },
      })),
    });
    expect(request.messages.slice(2)).toEqual(
      calls.map((call) => ({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: call.id,
            content: [{ type: "text", text: "Sunny" }],
          },
        ],
      }))
    );
  });

  test.each([
    { cache_control: { type: "ephemeral" } },
    {
      source_type: "text",
      metadata: { cache_control: { type: "ephemeral" } },
    },
  ])("preserves system cache control: %j", async (cacheFields) => {
    const request = (await getAnthropicAPI().formatData(
      [
        new SystemMessage("First instruction"),
        new SystemMessage({
          content: [
            { type: "text", text: "Cached instruction", ...cacheFields },
            { type: "text", text: "Uncached instruction" },
          ],
        }),
        new HumanMessage("Hi"),
      ],
      { maxOutputTokens: 256 }
    )) as AnthropicRequest;

    expect(request.system).toEqual([
      { type: "text", text: "First instruction" },
      {
        type: "text",
        text: "Cached instruction",
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: "Uncached instruction" },
    ]);
    expect(request.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Hi" }] },
    ]);
  });

  test("keeps uncached system formatting unchanged", async () => {
    const request = (await getAnthropicAPI().formatData(
      [
        new SystemMessage("First instruction"),
        new SystemMessage({
          content: [{ type: "text", text: "Second instruction" }],
        }),
        new HumanMessage("Hi"),
      ],
      { maxOutputTokens: 256 }
    )) as AnthropicRequest;

    expect(request.system).toBe("\nFirst instruction\n\nSecond instruction");
  });

  test("keeps existing tool_use content and does not duplicate when tool_calls are also present", async () => {
    const anthropic = getAnthropicAPI();
    const input = [
      new HumanMessage("Use a tool."),
      new AIMessage({
        content: [
          { type: "text", text: "I will call a tool." },
          {
            type: "tool_use",
            id: "toolu_123",
            name: "lookup_weather",
            input: { city: "SF" },
          } as any,
        ],
        tool_calls: [
          {
            id: "toolu_123",
            name: "lookup_weather",
            args: { city: "SF" },
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        tool_call_id: "toolu_123",
        content: [{ type: "text", text: "72 and sunny" }],
      }),
    ];

    const request = (await anthropic.formatData(input, {
      model: "claude-sonnet-4",
      maxOutputTokens: 256,
    } as any)) as any;

    const assistant = request.messages.find((m: any) => m.role === "assistant");
    const toolUseBlocks = assistant.content.filter(
      (block: any) => block.type === "tool_use"
    );

    expect(toolUseBlocks).toHaveLength(1);
    expect(toolUseBlocks[0]).toMatchObject({
      id: "toolu_123",
      name: "lookup_weather",
      input: { city: "SF" },
    });
  });

  test("formats tool messages as tool_result content", async () => {
    const anthropic = getAnthropicAPI();
    const input = [
      new HumanMessage("Use a tool."),
      new AIMessage({
        content: [
          {
            type: "tool_use",
            id: "toolu_abc",
            name: "lookup_weather",
            input: { city: "Paris" },
          } as any,
        ],
      }),
      new ToolMessage({
        tool_call_id: "toolu_abc",
        content: [{ type: "text", text: "18C" }],
      }),
    ];

    const request = (await anthropic.formatData(input, {
      model: "claude-sonnet-4",
      maxOutputTokens: 256,
    } as any)) as any;

    const userToolResult = request.messages.find(
      (m: any) =>
        m.role === "user" &&
        m.content?.[0]?.type === "tool_result" &&
        m.content?.[0]?.tool_use_id === "toolu_abc"
    );

    expect(userToolResult).toBeDefined();
    expect(userToolResult.content[0].content[0]).toMatchObject({
      type: "text",
      text: "18C",
    });
  });

  test("accumulated streaming chunks produce no empty text blocks on re-format", async () => {
    const anthropic = getAnthropicAPI();

    const streamingEvents = [
      { data: { type: "message_start", message: { content: [] } } },
      {
        data: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
      },
      {
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hello" },
        },
      },
      {
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: " world" },
        },
      },
      { data: { type: "content_block_stop", index: 0 } },
      {
        data: {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 5 },
        },
      },
      { data: { type: "message_stop" } },
    ];

    let accumulated: ChatGenerationChunk | null = null;
    for (const event of streamingEvents) {
      const chunk = anthropic.responseToChatGeneration(event as any);
      if (chunk) {
        accumulated = accumulated ? concat(accumulated, chunk) : chunk;
      }
    }

    expect(accumulated).not.toBeNull();
    const aiMessage = accumulated!.message as AIMessageChunk;
    expect(
      typeof aiMessage.content === "string" || Array.isArray(aiMessage.content)
    ).toBe(true);

    if (Array.isArray(aiMessage.content)) {
      const emptyTextBlocks = aiMessage.content.filter(
        (block: any) => block.type === "text" && block.text === ""
      );
      expect(emptyTextBlocks).toHaveLength(0);
    }

    const request = (await anthropic.formatData(
      [
        new HumanMessage("Hi"),
        new AIMessage({ content: aiMessage.content }),
        new HumanMessage("Follow up"),
      ],
      { model: "claude-sonnet-4", maxOutputTokens: 256 } as any
    )) as any;

    const assistant = request.messages.find((m: any) => m.role === "assistant");
    expect(assistant).toBeDefined();

    const textBlocks = assistant.content.filter(
      (block: any) => block.type === "text"
    );
    for (const block of textBlocks) {
      expect(block.text).toBeTruthy();
    }

    const allText = textBlocks.map((b: any) => b.text).join("");
    expect(allText).toContain("Hello world");
  });

  test("strips internal fields like index from text content blocks on re-format", async () => {
    const anthropic = getAnthropicAPI();
    const input = [
      new HumanMessage("Hi"),
      new AIMessage({
        content: [{ type: "text", text: "Hello world", index: 0 } as any],
      }),
      new HumanMessage("Follow up"),
    ];

    const request = (await anthropic.formatData(input, {
      model: "claude-sonnet-4",
      maxOutputTokens: 256,
    } as any)) as any;

    const assistant = request.messages.find((m: any) => m.role === "assistant");
    expect(assistant.content).toHaveLength(1);
    expect(assistant.content[0]).toEqual({
      type: "text",
      text: "Hello world",
    });
    expect(assistant.content[0]).not.toHaveProperty("index");
  });

  test("streaming round-trip strips index from accumulated content before sending to API", async () => {
    const anthropic = getAnthropicAPI();

    const streamingEvents = [
      { data: { type: "message_start", message: { content: [] } } },
      {
        data: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
      },
      {
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hello" },
        },
      },
      {
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: " world" },
        },
      },
      { data: { type: "content_block_stop", index: 0 } },
      {
        data: {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 5 },
        },
      },
      { data: { type: "message_stop" } },
    ];

    let accumulated: ChatGenerationChunk | null = null;
    for (const event of streamingEvents) {
      const chunk = anthropic.responseToChatGeneration(event as any);
      if (chunk) {
        accumulated = accumulated ? concat(accumulated, chunk) : chunk;
      }
    }

    const aiMessage = accumulated!.message as AIMessageChunk;

    const request = (await anthropic.formatData(
      [
        new HumanMessage("Hi"),
        new AIMessage({ content: aiMessage.content }),
        new HumanMessage("Follow up"),
      ],
      { model: "claude-sonnet-4", maxOutputTokens: 256 } as any
    )) as any;

    const assistant = request.messages.find((m: any) => m.role === "assistant");
    for (const block of assistant.content) {
      expect(block).not.toHaveProperty("index");
      if (block.type === "text") {
        expect(Object.keys(block).sort()).toEqual(["text", "type"]);
      }
    }
  });

  test("filters empty text blocks from AI messages during formatting", async () => {
    const anthropic = getAnthropicAPI();
    const input = [
      new HumanMessage("Hi"),
      new AIMessage({
        content: [
          { type: "text", text: "" },
          { type: "text", text: "Hello world" },
        ],
      }),
      new HumanMessage("Follow up"),
    ];

    const request = (await anthropic.formatData(input, {
      model: "claude-sonnet-4",
      maxOutputTokens: 256,
    } as any)) as any;

    const assistant = request.messages.find((m: any) => m.role === "assistant");
    expect(assistant.content).toHaveLength(1);
    expect(assistant.content[0]).toMatchObject({
      type: "text",
      text: "Hello world",
    });
  });
});

describe("schemaToGeminiParameters", () => {
  test("can convert zod schema to gemini schema", () => {
    const zodSchema = z
      .object({
        operation: z
          .enum(["add", "subtract", "multiply", "divide"])
          .describe("The type of operation to execute"),
        number1: z.number().describe("The first number to operate on."),
        number2: z.number().describe("The second number to operate on."),
        childObject: z.object({}),
      })
      .describe("A simple calculator tool");

    const convertedSchema = schemaToGeminiParameters(zodSchema);

    expect(convertedSchema.type).toBe("object");
    expect(convertedSchema.description).toBe("A simple calculator tool");
    expect((convertedSchema as any).additionalProperties).toBeUndefined();
    expect(convertedSchema.properties).toEqual({
      operation: {
        type: "string",
        enum: ["add", "subtract", "multiply", "divide"],
        description: "The type of operation to execute",
      },
      number1: {
        type: "number",
        description: "The first number to operate on.",
      },
      number2: {
        type: "number",
        description: "The second number to operate on.",
      },
      childObject: {
        type: "object",
        properties: {},
      },
    });
    expect(convertedSchema.required).toEqual([
      "operation",
      "number1",
      "number2",
      "childObject",
    ]);
  });

  test("removes additional properties from arrays", () => {
    const zodSchema = z
      .object({
        people: z
          .object({
            name: z.string().describe("The name of a person"),
          })
          .array()
          .describe("person elements"),
      })
      .describe("A list of people");

    const convertedSchema = schemaToGeminiParameters(zodSchema);
    expect(convertedSchema.type).toBe("object");
    expect(convertedSchema.description).toBe("A list of people");
    expect((convertedSchema as any).additionalProperties).toBeUndefined();

    const peopleSchema = convertedSchema?.properties?.people;
    expect(peopleSchema).not.toBeUndefined();

    if (peopleSchema !== undefined) {
      expect(peopleSchema.type).toBe("array");
      expect((peopleSchema as any).additionalProperties).toBeUndefined();
      expect(peopleSchema.description).toBe("person elements");
    }

    const arrayItemsSchema = peopleSchema?.items;
    expect(arrayItemsSchema).not.toBeUndefined();
    if (arrayItemsSchema !== undefined) {
      expect(arrayItemsSchema.type).toBe("object");
      expect((arrayItemsSchema as any).additionalProperties).toBeUndefined();
    }
  });

  test("should throw error for union types", () => {
    const zodSchema = z.object({
      unionField: z.union([z.string(), z.number()]),
    });

    expect(() => schemaToGeminiParameters(zodSchema)).toThrow(
      "zod_to_gemini_parameters: Gemini cannot handle union types"
    );
  });

  test("converts positive() to minimum constraint", () => {
    const zodSchema = z.object({
      price: z.number().positive().describe("Product price"),
    });

    const convertedSchema = schemaToGeminiParameters(zodSchema);
    expect(convertedSchema.properties?.price?.minimum).toBe(0.01);
    expect(convertedSchema.properties?.price?.exclusiveMinimum).toBeUndefined();
  });
});

describe("media core", () => {
  test("MediaBlob plain", async () => {
    const blob = new Blob(["This is a test"], { type: "text/plain" });
    const mblob = await MediaBlob.fromBlob(blob);
    expect(mblob.dataType).toEqual("text/plain");
    expect(mblob.mimetype).toEqual("text/plain");
    expect(mblob.encoding).toEqual("utf-8");
    expect(await mblob.asString()).toEqual("This is a test");
  });

  test("MediaBlob charset", async () => {
    const blob = new Blob(["This is a test"], {
      type: "text/plain; charset=US-ASCII",
    });
    const mblob = await MediaBlob.fromBlob(blob);
    expect(mblob.dataType).toEqual("text/plain; charset=us-ascii");
    expect(mblob.mimetype).toEqual("text/plain");
    expect(mblob.encoding).toEqual("us-ascii");
    expect(await mblob.asString()).toEqual("This is a test");
  });

  test("MediaBlob fromDataUrl", async () => {
    const blobData = "This is a test";
    const blobMimeType = "text/plain";
    const blobDataType = `${blobMimeType}; charset=US-ASCII`;
    const blob = new Blob([blobData], {
      type: blobDataType,
    });
    const mblob = await MediaBlob.fromBlob(blob);
    const dataUrl = await mblob.asDataUrl();
    const dblob = MediaBlob.fromDataUrl(dataUrl);
    expect(await dblob.asString()).toEqual(blobData);
    expect(dblob.mimetype).toEqual(blobMimeType);
  });

  test("MediaBlob serialize", async () => {
    const blob = new Blob(["This is a test"], { type: "text/plain" });
    const mblob = await MediaBlob.fromBlob(blob);
    const serialized = mblob.toJSON() as SerializedConstructor;
    expect(serialized.kwargs).toHaveProperty("data");
    expect(serialized.kwargs.data.value).toEqual("VGhpcyBpcyBhIHRlc3Q=");
  });

  test("MediaBlob deserialize", async () => {
    const serialized: SerializedConstructor = {
      lc: 1,
      type: "constructor",
      id: [
        "langchain",
        "google_common",
        "experimental",
        "utils",
        "media_core",
        "MediaBlob",
      ],
      kwargs: {
        data: {
          value: "VGhpcyBpcyBhIHRlc3Q=",
          type: "text/plain",
        },
      },
    };
    const mblob: MediaBlob = await load(JSON.stringify(serialized), {
      importMap: {
        google_common__experimental__utils__media_core:
          await import("../experimental/utils/media_core.js"),
      },
    });
    expect(mblob.dataType).toEqual("text/plain");
    expect(await mblob.asString()).toEqual("This is a test");
  });

  test("SimpleWebBlobStore fetch", async () => {
    const webStore = new SimpleWebBlobStore();
    const exampleBlob = await webStore.fetch("http://example.com/");
    expect(exampleBlob?.mimetype).toEqual("text/html");
    expect(exampleBlob?.encoding).toEqual("utf-8");
    expect(exampleBlob?.size).toBeGreaterThan(0);
    expect(exampleBlob?.metadata).toBeDefined();
    expect(exampleBlob?.metadata?.ok).toBeTruthy();
    expect(exampleBlob?.metadata?.status).toEqual(200);
  });

  describe("BackedBlobStore", () => {
    test("simple", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
      });
      const data = new Blob(["This is a test"], { type: "text/plain" });
      const path = "simple://foo";
      const blob = await MediaBlob.fromBlob(data, { path });
      const storedBlob = await store.store(blob);
      expect(storedBlob).toBeDefined();
      const fetchedBlob = await store.fetch(path);
      expect(fetchedBlob).toBeDefined();
    });

    test("missing undefined", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
      });
      const path = "simple://foo";
      const fetchedBlob = await store.fetch(path);
      expect(fetchedBlob).toBeUndefined();
    });

    test("missing emptyBlob defaultConfig", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultFetchOptions: {
          actionIfBlobMissing: "emptyBlob",
        },
      });
      const path = "simple://foo";
      const fetchedBlob = await store.fetch(path);
      expect(fetchedBlob).toBeDefined();
      expect(fetchedBlob?.size).toEqual(0);
      expect(fetchedBlob?.path).toEqual(path);
    });

    test("missing undefined fetch", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultFetchOptions: {
          actionIfBlobMissing: "emptyBlob",
        },
      });
      const path = "simple://foo";
      const fetchedBlob = await store.fetch(path, {
        actionIfBlobMissing: undefined,
      });
      expect(fetchedBlob).toBeUndefined();
    });

    test("invalid undefined", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultStoreOptions: {
          pathPrefix: "example://bar/",
        },
      });
      const path = "simple://foo";
      const data = new Blob(["This is a test"], { type: "text/plain" });
      const blob = await MediaBlob.fromBlob(data, { path });
      const storedBlob = await store.store(blob);
      expect(storedBlob).toBeUndefined();
    });

    test("invalid ignore", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultStoreOptions: {
          actionIfInvalid: "ignore",
          pathPrefix: "example://bar/",
        },
      });
      const path = "simple://foo";
      const data = new Blob(["This is a test"], { type: "text/plain" });
      const blob = await MediaBlob.fromBlob(data, { path });
      const storedBlob = await store.store(blob);
      expect(storedBlob).toBeDefined();
      expect(storedBlob?.path).toEqual(path);
      expect(storedBlob?.metadata).toBeUndefined();
    });

    test("invalid prefixPath", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultStoreOptions: {
          actionIfInvalid: "prefixPath",
          pathPrefix: "example://bar/",
        },
      });
      const path = "simple://foo";
      const data = new Blob(["This is a test"], { type: "text/plain" });
      const blob = await MediaBlob.fromBlob(data, { path });
      const storedBlob = await store.store(blob);
      expect(storedBlob?.path).toEqual("example://bar/foo");
      expect(await storedBlob?.asString()).toEqual("This is a test");
      expect(storedBlob?.metadata?.langchainOldPath).toEqual(path);
    });

    test("invalid prefixUuid", async () => {
      const backingStore = new InMemoryStore<MediaBlob>();
      const store = new BackedBlobStore({
        backingStore,
        defaultStoreOptions: {
          actionIfInvalid: "prefixUuid4",
          pathPrefix: "example://bar/",
        },
      });
      const path = "simple://foo";
      const data = new Blob(["This is a test"], { type: "text/plain" });
      const metadata = {
        alpha: "one",
        bravo: "two",
      };
      const blob = await MediaBlob.fromBlob(data, { path, metadata });
      const storedBlob = await store.store(blob);
      expect(storedBlob?.path).toMatch(
        /example:\/\/bar\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
      );
      expect(storedBlob?.size).toEqual(14);
      expect(await storedBlob?.asString()).toEqual("This is a test");
      expect(storedBlob?.metadata?.alpha).toEqual("one");
      expect(storedBlob?.metadata?.langchainOldPath).toEqual(path);
    });
  });

  describe("MediaManager", () => {
    class MemStore extends InMemoryStore<MediaBlob> {
      get length() {
        return Object.keys(this.store).length;
      }
    }

    let mediaManager: MediaManager;
    let aliasMemory: MemStore;
    let canonicalMemory: MemStore;
    let resolverMemory: MemStore;

    async function store(
      blobStore: BlobStore,
      path: string,
      text: string
    ): Promise<void> {
      const data = new Blob([text], { type: "text/plain" });
      const blob = await MediaBlob.fromBlob(data, { path });
      await blobStore.store(blob);
    }

    beforeEach(async () => {
      aliasMemory = new MemStore();
      const aliasStore = new BackedBlobStore({
        backingStore: aliasMemory,
        defaultFetchOptions: {
          actionIfBlobMissing: undefined,
        },
      });
      canonicalMemory = new MemStore();
      const canonicalStore = new BackedBlobStore({
        backingStore: canonicalMemory,
        defaultStoreOptions: {
          pathPrefix: "canonical://store/",
          actionIfInvalid: "prefixPath",
        },
        defaultFetchOptions: {
          actionIfBlobMissing: undefined,
        },
      });
      resolverMemory = new MemStore();
      const resolver = new BackedBlobStore({
        backingStore: resolverMemory,
        defaultFetchOptions: {
          actionIfBlobMissing: "emptyBlob",
        },
      });
      const mediaStore = new ReadThroughBlobStore({
        baseStore: aliasStore,
        backingStore: canonicalStore,
      });
      mediaManager = new MediaManager({
        store: mediaStore,
        resolvers: [resolver],
      });
      await store(resolver, "resolve://host/foo", "fooing");
      await store(resolver, "resolve://host2/bar/baz", "barbazing");
    });

    test("environment", async () => {
      expect(resolverMemory.length).toEqual(2);
      const fooBlob =
        await mediaManager.resolvers?.[0]?.fetch("resolve://host/foo");
      expect(await fooBlob?.asString()).toEqual("fooing");
    });

    test("simple", async () => {
      const uri = "resolve://host/foo";
      const curi = "canonical://store/host/foo";
      const blob = await mediaManager.getMediaBlob(uri);
      expect(await blob?.asString()).toEqual("fooing");
      expect(blob?.path).toEqual(curi);

      // In the alias store,
      // we should be able to fetch it by the resolve uri, but the
      // path in the blob itself should be the canonical uri
      expect(aliasMemory.length).toEqual(1);
      const mediaStore: ReadThroughBlobStore =
        mediaManager.store as ReadThroughBlobStore;
      const aliasBlob = await mediaStore.baseStore.fetch(uri);
      expect(aliasBlob).toBeDefined();
      expect(aliasBlob?.path).toEqual(curi);
      expect(await aliasBlob?.asString()).toEqual("fooing");

      // For the canonical store,
      // fetching it by the resolve uri should fail
      // but fetching it by the canonical uri should succeed
      expect(canonicalMemory.length).toEqual(1);
      const canonicalBlobU = await mediaStore.backingStore.fetch(uri);
      expect(canonicalBlobU).toBeUndefined();
      const canonicalBlob = await mediaStore.backingStore.fetch(curi);
      expect(canonicalBlob).toBeDefined();
      expect(canonicalBlob?.path).toEqual(curi);
      expect(await canonicalBlob?.asString()).toEqual("fooing");
    });

    test("default resolvers do not fetch web URLs", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("internal"));
      try {
        const manager = new MediaManager({ store: mediaManager.store });
        await expect(
          manager.getMediaBlob("http://127.0.0.1/internal")
        ).rejects.toThrow("Unable to resolve media URI");
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(canonicalMemory.length).toEqual(0);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("default resolvers still resolve data URIs", async () => {
      const manager = new MediaManager({ store: mediaManager.store });
      const blob = await manager.getMediaBlob(
        "data:text/plain;base64,aGVsbG8="
      );
      expect(await blob?.asString()).toEqual("hello");
    });
  });
});

function toUint8Array(data: string): Uint8Array {
  return new TextEncoder().encode(data);
}

describe("streaming", () => {
  test("ReadableJsonStream can handle stream", async () => {
    const data = [
      toUint8Array("["),
      toUint8Array('{"i": 1}'),
      toUint8Array('{"i'),
      toUint8Array('": 2}'),
      toUint8Array("]"),
    ];

    const source = new ReadableStream({
      start(controller) {
        data.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const stream = new ReadableJsonStream(source);
    expect(await stream.nextChunk()).toEqual({ i: 1 });
    expect(await stream.nextChunk()).toEqual({ i: 2 });
    expect(await stream.nextChunk()).toBeNull();
    expect(stream.streamDone).toEqual(true);
  });

  test("ReadableJsonStream can handle multibyte stream", async () => {
    const data = [
      toUint8Array("["),
      toUint8Array('{"i": 1, "msg":"hello👋"}'),
      toUint8Array('{"i": 2,'),
      toUint8Array('"msg":"こん'),
      new Uint8Array([0xe3]), // 1st byte of "に"
      new Uint8Array([0x81, 0xab]), // 2-3rd bytes of "に"
      toUint8Array("ちは"),
      new Uint8Array([0xf0, 0x9f]), // first half bytes of "👋"
      new Uint8Array([0x91, 0x8b]), // second half bytes of "👋"
      toUint8Array('"}'),
      toUint8Array("]"),
    ];

    const source = new ReadableStream({
      start(controller) {
        data.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const stream = new ReadableJsonStream(source);
    expect(await stream.nextChunk()).toEqual({ i: 1, msg: "hello👋" });
    expect(await stream.nextChunk()).toEqual({ i: 2, msg: "こんにちは👋" });
    expect(await stream.nextChunk()).toBeNull();
    expect(stream.streamDone).toEqual(true);
  });

  const eventData: string[] = [
    "event: ping\n",
    'data: {"type": "ping"}\n',
    "\n",
    "event: pong\n",
    'data: {"type": "pong", "value": "ping-pong"}\n',
    "\n",
    "\n",
  ];

  test("SseStream", async () => {
    const source = new ReadableStream({
      start(controller) {
        eventData.forEach((chunk) => controller.enqueue(toUint8Array(chunk)));
        controller.close();
      },
    });

    let chunk;
    const stream = new ReadableSseStream(source);

    chunk = await stream.nextChunk();
    expect(chunk.event).toEqual("ping");
    expect(chunk.data).toEqual('{"type": "ping"}');

    chunk = await stream.nextChunk();
    expect(chunk.event).toEqual("pong");

    chunk = await stream.nextChunk();
    expect(chunk).toBeNull();

    expect(stream.streamDone).toEqual(true);
  });

  test("SseJsonStream", async () => {
    const source = new ReadableStream({
      start(controller) {
        eventData.forEach((chunk) => controller.enqueue(toUint8Array(chunk)));
        controller.close();
      },
    });

    let chunk;
    const stream = new ReadableSseJsonStream(source);

    chunk = await stream.nextChunk();
    expect(chunk.type).toEqual("ping");

    chunk = await stream.nextChunk();
    expect(chunk.type).toEqual("pong");
    expect(chunk.value).toEqual("ping-pong");

    chunk = await stream.nextChunk();
    expect(chunk).toBeNull();

    expect(stream.streamDone).toEqual(true);
  });
});

describe("gemini tool config formatting", () => {
  test.each([
    ["auto", "AUTO"],
    ["any", "ANY"],
    ["none", "NONE"],
  ] as const)("serializes %s mode as %s", async (toolChoice, expectedMode) => {
    const api = getGeminiAPI();
    const request = (await api.formatData([new HumanMessage("Use tools.")], {
      tool_choice: toolChoice,
    })) as GeminiRequest;

    expect(request.toolConfig?.functionCallingConfig?.mode).toBe(expectedMode);
  });

  test("serializes a forced function name as ANY", async () => {
    const api = getGeminiAPI();
    const request = (await api.formatData([new HumanMessage("Use tools.")], {
      tool_choice: "lookup_weather",
    })) as GeminiRequest;

    expect(request.toolConfig?.functionCallingConfig).toEqual({
      mode: "ANY",
      allowedFunctionNames: ["lookup_weather"],
    });
  });
});

describe("gemini image URL handling", () => {
  test("handles image_url with external URL and infers MIME type", async () => {
    const api = getGeminiAPI();
    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: "What is in the picture?",
        },
        {
          type: "image_url",
          image_url: {
            url: "https://example.com/image.jpg",
          },
        },
      ],
    });

    const formatted = (await api.formatData([message], {})) as GeminiRequest;
    const imagePart = formatted.contents?.[0]?.parts?.[1] as GeminiPartFileData;

    expect(imagePart).toBeDefined();
    expect(imagePart).toHaveProperty("fileData");
    expect(imagePart?.fileData.mimeType).toBe("image/jpeg");
    expect(imagePart?.fileData.fileUri).toBe("https://example.com/image.jpg");
  });

  test("handles image_url with png extension", async () => {
    const api = getGeminiAPI();
    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: "What is in the picture?",
        },
        {
          type: "image_url",
          image_url: {
            url: "https://example.com/photo.png?size=large",
          },
        },
      ],
    });

    const formatted = (await api.formatData([message], {})) as GeminiRequest;
    const imagePart = formatted.contents?.[0]?.parts?.[1] as GeminiPartFileData;

    expect(imagePart).toBeDefined();
    expect(imagePart?.fileData.mimeType).toBe("image/png");
    expect(imagePart?.fileData.fileUri).toBe(
      "https://example.com/photo.png?size=large"
    );
  });

  test("handles image_url with data URL", async () => {
    const api = getGeminiAPI();
    const dataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: "What is in the picture?",
        },
        {
          type: "image_url",
          image_url: {
            url: dataUrl,
          },
        },
      ],
    });

    const formatted = (await api.formatData([message], {})) as GeminiRequest;
    const imagePart = formatted.contents?.[0]
      ?.parts?.[1] as GeminiPartInlineData;

    expect(imagePart).toBeDefined();
    expect(imagePart?.inlineData.mimeType).toBe("image/png");
    expect(imagePart?.inlineData.data).toBeDefined();
  });

  test("handles image_url with unknown extension - uses default", async () => {
    const api = getGeminiAPI();
    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: "What is in the picture?",
        },
        {
          type: "image_url",
          image_url: {
            url: "https://example.com/image",
          },
        },
      ],
    });

    const formatted = (await api.formatData([message], {})) as GeminiRequest;
    const imagePart = formatted.contents?.[0]?.parts?.[1] as GeminiPartFileData;

    expect(imagePart).toBeDefined();
    expect(imagePart?.fileData.mimeType).toBe("image/png"); // default fallback
    expect(imagePart?.fileData.fileUri).toBe("https://example.com/image");
  });

  test("handles various image extensions correctly", async () => {
    const api = getGeminiAPI();
    const testCases = [
      { ext: "jpeg", mime: "image/jpeg" },
      { ext: "jpg", mime: "image/jpeg" },
      { ext: "png", mime: "image/png" },
      { ext: "gif", mime: "image/gif" },
      { ext: "webp", mime: "image/webp" },
      { ext: "bmp", mime: "image/bmp" },
      { ext: "svg", mime: "image/svg+xml" },
      { ext: "tiff", mime: "image/tiff" },
      { ext: "tif", mime: "image/tiff" },
    ];

    for (const { ext, mime } of testCases) {
      const message = new HumanMessage({
        content: [
          {
            type: "image_url",
            image_url: {
              url: `https://example.com/image.${ext}`,
            },
          },
        ],
      });

      const formatted = (await api.formatData([message], {})) as GeminiRequest;
      const imagePart = formatted.contents?.[0]
        ?.parts?.[0] as GeminiPartFileData;

      expect(imagePart).toBeDefined();
      expect(imagePart?.fileData.mimeType).toBe(mime);
    }
  });

  test("handles malformed URLs gracefully", async () => {
    const api = getGeminiAPI();
    const message = new HumanMessage({
      content: [
        {
          type: "image_url",
          image_url: {
            url: "not-a-valid-url.jpg",
          },
        },
      ],
    });

    const formatted = (await api.formatData([message], {})) as GeminiRequest;
    const imagePart = formatted.contents?.[0]?.parts?.[0] as GeminiPartFileData;

    expect(imagePart).toBeDefined();
    expect(imagePart?.fileData.mimeType).toBe("image/jpeg");
    expect(imagePart?.fileData.fileUri).toBe("not-a-valid-url.jpg");
  });
});

describe("gemini empty text content handling", () => {
  test("AIMessage with empty string content produces a valid text part", async () => {
    const api = getGeminiAPI();
    const messages = [
      new HumanMessage("Hello"),
      new AIMessage(""),
      new HumanMessage("What is up?"),
    ];

    const formatted = (await api.formatData(messages, {})) as GeminiRequest;

    // The AIMessage("") should produce a model content entry with a text part
    const modelContent = formatted.contents?.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();
    expect(modelContent?.parts.length).toBeGreaterThanOrEqual(1);

    const textPart = modelContent?.parts[0] as GeminiPartText;
    expect(textPart).toBeDefined();
    expect(textPart).toHaveProperty("text");
    expect(textPart.text).toBe("");
  });

  test("AIMessage with empty string in complex content produces a valid text part", async () => {
    const api = getGeminiAPI();
    const messages = [
      new HumanMessage("Hello"),
      new AIMessage({
        content: [{ type: "text", text: "" }],
      }),
      new HumanMessage("Follow up"),
    ];

    const formatted = (await api.formatData(messages, {})) as GeminiRequest;

    const modelContent = formatted.contents?.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();
    expect(modelContent?.parts.length).toBeGreaterThanOrEqual(1);

    const textPart = modelContent?.parts[0] as GeminiPartText;
    expect(textPart).toHaveProperty("text");
    expect(textPart.text).toBe("");
  });

  test("AIMessage with empty content and tool calls does not add empty text part", async () => {
    const api = getGeminiAPI();
    const messages = [
      new HumanMessage("Search for LangChain"),
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "call_1", name: "search", args: { query: "LangChain" } },
        ],
      }),
    ];

    const formatted = (await api.formatData(messages, {})) as GeminiRequest;

    const modelContent = formatted.contents?.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();
    expect(modelContent?.parts.length).toBe(1);
    expect(modelContent?.parts[0]).toHaveProperty("functionCall");
  });

  test("AIMessage with non-empty text content still works correctly", async () => {
    const api = getGeminiAPI();
    const messages = [
      new HumanMessage("Hello"),
      new AIMessage("I am doing well"),
      new HumanMessage("Great"),
    ];

    const formatted = (await api.formatData(messages, {})) as GeminiRequest;

    const modelContent = formatted.contents?.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();

    const textPart = modelContent?.parts[0] as GeminiPartText;
    expect(textPart.text).toBe("I am doing well");
  });
});

describe("gemini functionResponse names for tool results", () => {
  const parallelCalls = [
    { id: "call_a", name: "get_weather", args: { city: "Paris" } },
    { id: "call_b", name: "get_time", args: { tz: "CET" } },
  ];

  async function functionResponses(
    messages: (AIMessage | HumanMessage | ToolMessage)[]
  ): Promise<{ name: string; content: unknown }[]> {
    const api = getGeminiAPI();
    const formatted = (await api.formatData(messages, {})) as GeminiRequest;
    return (formatted.contents ?? [])
      .flatMap((content) => content.parts)
      .flatMap((part) =>
        "functionResponse" in part
          ? [
              {
                name: part.functionResponse.name,
                content: (part.functionResponse.response as any).content,
              },
            ]
          : []
      );
  }

  test("parallel results without a name are labelled by their tool_call_id", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather and time in Paris?"),
      new AIMessage({ content: "", tool_calls: parallelCalls }),
      new ToolMessage({ tool_call_id: "call_a", content: "18C" }),
      new ToolMessage({ tool_call_id: "call_b", content: "10:00" }),
    ]);

    expect(responses).toEqual([
      { name: "get_weather", content: "18C" },
      { name: "get_time", content: "10:00" },
    ]);
  });

  test("parallel results keep the name set on each ToolMessage", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather and time in Paris?"),
      new AIMessage({ content: "", tool_calls: parallelCalls }),
      new ToolMessage({
        tool_call_id: "call_a",
        name: "get_weather",
        content: "18C",
      }),
      new ToolMessage({
        tool_call_id: "call_b",
        name: "get_time",
        content: "10:00",
      }),
    ]);

    expect(responses).toEqual([
      { name: "get_weather", content: "18C" },
      { name: "get_time", content: "10:00" },
    ]);
  });

  test("results returned in a different order than the calls are matched by tool_call_id", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather and time in Paris?"),
      new AIMessage({ content: "", tool_calls: parallelCalls }),
      new ToolMessage({
        tool_call_id: "call_b",
        name: "get_time",
        content: "10:00",
      }),
      new ToolMessage({
        tool_call_id: "call_a",
        name: "get_weather",
        content: "18C",
      }),
    ]);

    expect(responses).toEqual([
      { name: "get_time", content: "10:00" },
      { name: "get_weather", content: "18C" },
    ]);
  });

  test("results returned in a different order are matched when the ToolMessages have no name", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather and time in Paris?"),
      new AIMessage({ content: "", tool_calls: parallelCalls }),
      new ToolMessage({ tool_call_id: "call_b", content: "10:00" }),
      new ToolMessage({ tool_call_id: "call_a", content: "18C" }),
    ]);

    expect(responses).toEqual([
      { name: "get_time", content: "10:00" },
      { name: "get_weather", content: "18C" },
    ]);
  });

  test("the name on the ToolMessage takes precedence over the tool call name", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather?"),
      new AIMessage({ content: "", tool_calls: [parallelCalls[0]] }),
      new ToolMessage({
        tool_call_id: "call_a",
        name: "weather_lookup",
        content: "18C",
      }),
    ]);

    expect(responses).toEqual([{ name: "weather_lookup", content: "18C" }]);
  });

  test("a single tool call is labelled the same with or without a ToolMessage name", async () => {
    const withoutName = await functionResponses([
      new HumanMessage("weather?"),
      new AIMessage({ content: "", tool_calls: [parallelCalls[0]] }),
      new ToolMessage({ tool_call_id: "call_a", content: "18C" }),
    ]);
    const withName = await functionResponses([
      new HumanMessage("weather?"),
      new AIMessage({ content: "", tool_calls: [parallelCalls[0]] }),
      new ToolMessage({
        tool_call_id: "call_a",
        name: "get_weather",
        content: "18C",
      }),
    ]);

    expect(withoutName).toEqual([{ name: "get_weather", content: "18C" }]);
    expect(withName).toEqual([{ name: "get_weather", content: "18C" }]);
  });

  test("the nearest preceding AIMessage is used to look up the tool_call_id", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather?"),
      new AIMessage({
        content: "",
        tool_calls: [{ id: "call_1", name: "get_weather", args: {} }],
      }),
      new ToolMessage({ tool_call_id: "call_1", content: "18C" }),
      new HumanMessage("and the time?"),
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "call_1", name: "get_time", args: {} },
          { id: "call_2", name: "get_date", args: {} },
        ],
      }),
      new ToolMessage({ tool_call_id: "call_2", content: "2026-01-01" }),
      new ToolMessage({ tool_call_id: "call_1", content: "10:00" }),
    ]);

    expect(responses).toEqual([
      { name: "get_weather", content: "18C" },
      { name: "get_date", content: "2026-01-01" },
      { name: "get_time", content: "10:00" },
    ]);
  });

  test("a tool_call_id that matches no tool call keeps the previous behavior", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather?"),
      new AIMessage({ content: "", tool_calls: [parallelCalls[0]] }),
      new ToolMessage({ tool_call_id: "unknown_id", content: "18C" }),
    ]);

    expect(responses).toEqual([{ name: "get_weather", content: "18C" }]);
  });

  test("falls back to the tool_call_id when there is no name and no AIMessage", async () => {
    const responses = await functionResponses([
      new HumanMessage("weather?"),
      new ToolMessage({ tool_call_id: "call_a", content: "18C" }),
    ]);

    expect(responses).toEqual([{ name: "call_a", content: "18C" }]);
  });
});
