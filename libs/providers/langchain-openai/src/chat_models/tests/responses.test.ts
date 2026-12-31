import { ContextOverflowError } from "@langchain/core/errors";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { describe, it, expect, vi } from "vitest";
import { ChatOpenAIResponses } from "../responses.js";

class TraceableChatOpenAIResponses extends ChatOpenAIResponses {
  traceParams(options: Parameters<ChatOpenAIResponses["invocationParams"]>[0]) {
    return this._getInvocationParamsForTracing(options);
  }

  traceOptions(
    options: Parameters<ChatOpenAIResponses["invocationParams"]>[0]
  ) {
    const params = this._getInvocationParamsForTracing(options);
    return this._getCallOptionsForTracing(options ?? {}, params);
  }
}

describe("forced function tool choice", () => {
  const tools = [
    {
      type: "function" as const,
      function: {
        name: "lookup",
        parameters: { type: "object", properties: {} },
      },
    },
  ];

  it.each([
    ["Responses", { type: "function" as const, name: "lookup" }],
    [
      "Chat Completions",
      { type: "function" as const, function: { name: "lookup" } },
    ],
    ["bare tool name", "lookup"],
  ])("serializes the %s format", (_format, tool_choice) => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });

    expect(model.invocationParams({ tools, tool_choice }).tool_choice).toEqual({
      type: "function",
      name: "lookup",
    });
  });

  it("preserves a nested name when the top-level name is not a string", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });
    const tool_choice = {
      type: "function" as const,
      name: 123,
      function: { name: "lookup" },
    };

    expect(model.invocationParams({ tools, tool_choice }).tool_choice).toEqual({
      type: "function",
      name: "lookup",
    });
  });

  it.each([
    ["missing name", { type: "function" }],
    ["non-string name", { type: "function", name: 123 }],
    ["null name", { type: "function", name: null }],
    ["empty name", { type: "function", name: "" }],
    [
      "empty native name with a nested name",
      { type: "function", name: "", function: { name: "lookup" } },
    ],
    ["null nested function", { type: "function", function: null }],
    ["missing nested name", { type: "function", function: {} }],
    ["empty nested name", { type: "function", function: { name: "" } }],
  ])("rejects a function choice with %s", (_description, tool_choice) => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });

    expect(() =>
      model.invocationParams({
        tools,
        tool_choice: tool_choice as unknown as NonNullable<
          Parameters<ChatOpenAIResponses["invocationParams"]>[0]
        >["tool_choice"],
      })
    ).toThrow("Invalid tool_choice: function name must be a non-empty string.");
  });

  it("preserves built-in tool choices", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });
    const tool_choice = { type: "web_search_preview" as const };

    expect(model.invocationParams({ tools, tool_choice }).tool_choice).toBe(
      tool_choice
    );
  });

  it("leaves an absent tool choice undefined", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });

    expect(model.invocationParams({ tools }).tool_choice).toBeUndefined();
  });
});

describe("MCP credential tracing", () => {
  it("redacts MCP credentials without changing request params", () => {
    const model = new TraceableChatOpenAIResponses({ model: "gpt-4o" });
    const functionTool = {
      type: "function" as const,
      function: {
        name: "lookup",
        parameters: { type: "object", properties: {} },
      },
    };
    const options = {
      temperature: 0.3,
      tools: [
        functionTool,
        {
          type: "mcp" as const,
          server_label: "private-server",
          server_url: "https://example.com/mcp",
          headers: { Authorization: "Bearer header-secret" },
          authorization: "Bearer authorization-secret",
        },
      ],
    };

    const requestParams = model.invocationParams(options);
    const traceParams = model.traceParams(options);
    const traceOptions = model.traceOptions(options);

    expect(requestParams.tools?.[1]).toMatchObject({
      headers: { Authorization: "Bearer header-secret" },
      authorization: "Bearer authorization-secret",
    });
    expect(traceParams.tools?.[1]).toMatchObject({
      headers: "**REDACTED**",
      authorization: "**REDACTED**",
    });
    expect(traceOptions.tools?.[1]).toMatchObject({
      headers: "**REDACTED**",
      authorization: "**REDACTED**",
    });
    expect(traceOptions.temperature).toBe(options.temperature);
    expect(traceOptions.tools?.[0]).toBe(functionTool);
    expect(JSON.stringify({ traceParams, traceOptions })).not.toContain(
      "secret"
    );
  });
});

describe("constructor shorthand", () => {
  it("supports string model shorthand", () => {
    const model = new ChatOpenAIResponses("gpt-4o-mini", { temperature: 0.3 });
    expect(model.model).toBe("gpt-4o-mini");
    expect(model.temperature).toBe(0.3);
  });
});

describe("strict tool-calling configuration", () => {
  it("falls back to supportsStrictToolCalling when strict is undefined", () => {
    const model = new ChatOpenAIResponses({
      model: "gpt-4o",
      supportsStrictToolCalling: true,
    });

    const params = model.invocationParams({
      tools: [
        {
          type: "function",
          function: {
            name: "test_func",
            description: "testing",
            parameters: { type: "object", properties: {} },
          },
        },
      ],
    });

    expect("strict" in params).toBe(false);

    expect((params.tools as Array<{ strict?: boolean }>)[0].strict).toBe(true);
  });

  it("respects user-provided strict option", () => {
    const model = new ChatOpenAIResponses({
      model: "gpt-4o",
      supportsStrictToolCalling: true,
    });

    const params = model.invocationParams({
      strict: false,
      tools: [
        {
          type: "function",
          function: {
            name: "test_func",
            description: "testing",
            parameters: { type: "object", properties: {} },
          },
        },
      ],
    });

    expect("strict" in params).toBe(false);

    expect((params.tools as Array<{ strict?: boolean }>)[0].strict).toBe(false);
  });
});

describe("service_tier configuration", () => {
  it("passes service_tier to invocation params", () => {
    const model = new ChatOpenAIResponses({
      model: "gpt-4o",
      service_tier: "auto",
    });

    const params = model.invocationParams({});
    expect(params.service_tier).toBe("auto");
  });
});

describe("streaming errors", () => {
  it("wraps errors thrown while iterating the response stream", async () => {
    const model = new ChatOpenAIResponses({ model: "gpt-4o" });
    const originalError = {
      code: "context_length_exceeded",
      message: "The request exceeds the context window.",
      constructor: { name: "APIError" },
      toString() {
        return `APIError: ${this.message} (code: ${this.code})`;
      },
    };

    async function* streamWithError() {
      yield await Promise.reject(originalError);
    }

    model.completionWithRetry = vi
      .fn()
      .mockResolvedValue(streamWithError()) as typeof model.completionWithRetry;

    let caughtError: unknown;
    try {
      for await (const _ of model._streamResponseChunks(
        [new HumanMessage("hello")],
        {}
      )) {
        // The mocked stream throws before yielding chunks.
      }
    } catch (e) {
      caughtError = e;
    }

    expect(caughtError).toBeInstanceOf(ContextOverflowError);
    expect((caughtError as ContextOverflowError).cause).toBe(originalError);
  });
});

describe("failed response streams", () => {
  const failedStreams = {
    "response.failed": [
      { type: "response.created", response: { id: "resp_1" } },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { id: "rs_1", type: "reasoning", summary: [] },
      },
      {
        type: "response.failed",
        response: {
          id: "resp_1",
          status: "failed",
          error: { code: "server_error", message: "The model failed" },
        },
      },
    ],
    error: [
      { type: "response.created", response: { id: "resp_1" } },
      {
        type: "error",
        code: "server_error",
        message: "The model failed",
        param: null,
      },
    ],
  };

  function mockStream(events: unknown[]) {
    return {
      async *[Symbol.asyncIterator]() {
        yield* events;
      },
    };
  }

  it.each(Object.entries(failedStreams))(
    "invoke rejects when the stream reports %s",
    async (_name, events) => {
      const model = new ChatOpenAIResponses({
        model: "gpt-4o",
        streaming: true,
      });
      model.completionWithRetry = vi
        .fn()
        .mockResolvedValue(
          mockStream(events)
        ) as typeof model.completionWithRetry;

      await expect(model.invoke([new HumanMessage("hello")])).rejects.toThrow(
        "The model failed"
      );
    }
  );

  it.each(Object.entries(failedStreams))(
    "streamEvents rejects when the stream reports %s",
    async (_name, events) => {
      const model = new ChatOpenAIResponses({ model: "gpt-4o" });
      model.completionWithRetry = vi
        .fn()
        .mockResolvedValue(
          mockStream(events)
        ) as typeof model.completionWithRetry;

      await expect(async () => {
        for await (const _ of model._streamChatModelEvents(
          [new HumanMessage("hello")],
          {}
        )) {
          // Drain the stream.
        }
      }).rejects.toThrow("The model failed");
    }
  );
});

describe("tool search support", () => {
  it("tool_search passes through as a built-in tool", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-5.3" });
    const params = model.invocationParams({
      tools: [
        { type: "tool_search" },
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Get weather",
            parameters: { type: "object", properties: {} },
          },
        },
      ],
    });

    const tools = params.tools as Array<Record<string, unknown>>;
    expect(tools).toHaveLength(2);
    expect(tools[0]).toEqual({ type: "tool_search" });
    expect(tools[1]).toHaveProperty("type", "function");
  });

  it("tool_search with client execution passes through", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-5.3" });
    const params = model.invocationParams({
      tools: [
        {
          type: "tool_search",
          execution: "client",
          description: "Search tools",
          parameters: {
            type: "object",
            properties: { goal: { type: "string" } },
          },
        },
      ],
    });

    const tools = params.tools as Array<Record<string, unknown>>;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toEqual({
      type: "tool_search",
      execution: "client",
      description: "Search tools",
      parameters: {
        type: "object",
        properties: { goal: { type: "string" } },
      },
    });
  });

  it("defer_loading is propagated from function tool definitions", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-5.3" });
    const params = model.invocationParams({
      tools: [
        { type: "tool_search" },
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Get weather",
            parameters: { type: "object", properties: {} },
          },
          defer_loading: true,
        },
      ],
    });

    const tools = params.tools as Array<Record<string, unknown>>;
    expect(tools).toHaveLength(2);
    expect(tools[1]).toHaveProperty("defer_loading", true);
    expect(tools[1]).toHaveProperty("type", "function");
    expect(tools[1]).toHaveProperty("name", "get_weather");
  });
});

describe("tool_choice", () => {
  const model = new ChatOpenAIResponses({ model: "gpt-4o" });
  const tools = [
    {
      type: "function" as const,
      function: {
        name: "lookup",
        description: "testing",
        parameters: { type: "object", properties: {} },
      },
    },
  ];

  // "none" | "auto" | "required" are valid Responses tool_choice values and
  // must reach the request unchanged. They were previously dropped, so a
  // caller forcing a tool call silently got the provider default instead.
  it.each(["none", "auto", "required"] as const)(
    "forwards the %s option unchanged",
    (tool_choice) => {
      const params = model.invocationParams({ tools, tool_choice });
      expect(params.tool_choice).toBe(tool_choice);
    }
  );

  it("maps 'any' onto the API's 'required'", () => {
    const params = model.invocationParams({ tools, tool_choice: "any" });
    expect(params.tool_choice).toBe("required");
  });

  it("converts a named tool to the Responses function shape", () => {
    const params = model.invocationParams({ tools, tool_choice: "lookup" });
    expect(params.tool_choice).toEqual({ type: "function", name: "lookup" });
  });

  it("omits tool_choice when none is given", () => {
    const params = model.invocationParams({ tools });
    expect(params.tool_choice).toBeUndefined();
  });
});

describe("_generate with streaming", () => {
  const TOOL_CALLS = 1_000;

  function* parallelToolCallEvents() {
    for (let i = 0; i < TOOL_CALLS; i += 1) {
      yield {
        type: "response.output_item.added",
        output_index: i,
        item: {
          type: "function_call",
          id: `fc_${i}`,
          call_id: `call_${i}`,
          name: "lookup",
          arguments: "",
        },
      };
      yield {
        type: "response.function_call_arguments.delta",
        output_index: i,
        item_id: `fc_${i}`,
        delta: `{"id": ${i}}`,
      };
    }
  }

  function makeModel() {
    const model = new ChatOpenAIResponses({
      model: "gpt-5.3",
      apiKey: "test-key",
      streaming: true,
    });
    model.completionWithRetry = vi.fn(async () =>
      (async function* () {
        yield* parallelToolCallEvents();
      })()
    ) as unknown as typeof model.completionWithRetry;
    return model;
  }

  // What `_generate` returned when it folded the stream with `concat`.
  async function concatFold() {
    let folded: ChatGenerationChunk | undefined;
    for await (const chunk of makeModel()._streamResponseChunks(
      [new HumanMessage("hi")],
      {}
    )) {
      chunk.message.response_metadata = {
        ...chunk.generationInfo,
        ...chunk.message.response_metadata,
      };
      folded = folded?.concat(chunk) ?? chunk;
    }
    return folded!.message;
  }

  it("aggregates many parallel tool calls without folding concat", async () => {
    const expected = await concatFold();
    const generationConcat = vi.spyOn(ChatGenerationChunk.prototype, "concat");
    const messageConcat = vi.spyOn(AIMessageChunk.prototype, "concat");
    try {
      const message = await makeModel().invoke([new HumanMessage("hi")]);

      expect(generationConcat).not.toHaveBeenCalled();
      expect(messageConcat).not.toHaveBeenCalled();
      expect(message).toEqual(expected);
      expect(message.tool_calls).toHaveLength(TOOL_CALLS);
      expect(message.tool_calls?.[TOOL_CALLS - 1]).toMatchObject({
        id: `call_${TOOL_CALLS - 1}`,
        name: "lookup",
        args: { id: TOOL_CALLS - 1 },
      });
    } finally {
      generationConcat.mockRestore();
      messageConcat.mockRestore();
    }
  });
});
