import { describe, it, expect, vi } from "vitest";
import { z } from "zod/v3";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import {
  HumanMessage,
  AIMessage,
  AIMessageChunk,
  ToolMessage,
} from "@langchain/core/messages";
import { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { ChatOpenAICompletions } from "../completions.js";

describe("ChatOpenAICompletions constructor", () => {
  it("supports string model shorthand", () => {
    const model = new ChatOpenAICompletions("gpt-4o-mini", {
      temperature: 0.1,
    });
    expect(model.model).toBe("gpt-4o-mini");
    expect(model.temperature).toBe(0.1);
  });
});

describe("ChatOpenAICompletions streaming usage_metadata callback", () => {
  it("should call handleLLMNewToken for the usage chunk", async () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
      streaming: true,
      streamUsage: true,
    });

    // Mock completionWithRetry to return a fake async iterable
    // that simulates: one content chunk, then a usage-only chunk
    const fakeStream = (async function* () {
      // Content chunk
      yield {
        choices: [
          {
            index: 0,
            delta: { role: "assistant" as const, content: "Hello" },
            finish_reason: null,
            logprobs: null,
          },
        ],
        usage: null,
        system_fingerprint: null,
        model: "gpt-4o-mini",
        service_tier: null,
      };
      // Final chunk with finish_reason
      yield {
        choices: [
          {
            index: 0,
            delta: { content: "" },
            finish_reason: "stop",
            logprobs: null,
          },
        ],
        usage: null,
        system_fingerprint: "fp_abc123",
        model: "gpt-4o-mini",
        service_tier: null,
      };
      // Usage-only chunk (no choices)
      yield {
        choices: [],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
          prompt_tokens_details: null,
          completion_tokens_details: null,
        },
        system_fingerprint: null,
        model: "gpt-4o-mini",
        service_tier: null,
      };
    })();

    model.completionWithRetry = vi
      .fn()
      .mockResolvedValue(fakeStream) as typeof model.completionWithRetry;

    // Create a mock runManager
    const handleLLMNewToken = vi.fn();
    const runManager = {
      handleLLMNewToken,
    } as unknown as CallbackManagerForLLMRun;

    const chunks = [];
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage("test")],
      {},
      runManager
    )) {
      chunks.push(chunk);
    }

    // Should have 3 chunks: content, finish, and usage
    expect(chunks.length).toBe(3);

    // The last chunk should have usage_metadata
    const usageChunk = chunks[chunks.length - 1];
    const usageMessage = usageChunk.message as AIMessageChunk;
    expect(usageMessage.usage_metadata).toBeDefined();
    expect(usageMessage.usage_metadata?.input_tokens).toBe(10);
    expect(usageMessage.usage_metadata?.output_tokens).toBe(5);
    expect(usageMessage.usage_metadata?.total_tokens).toBe(15);

    // handleLLMNewToken should have been called for EVERY chunk,
    // including the usage chunk (this is the bug fix)
    expect(handleLLMNewToken).toHaveBeenCalledTimes(3);

    // Verify the last call includes the usage chunk
    const lastCall = handleLLMNewToken.mock.calls[2];
    const lastCallFields = lastCall[5] as {
      chunk: { message: AIMessageChunk };
    };
    expect(lastCallFields.chunk.message.usage_metadata).toBeDefined();
    expect(lastCallFields.chunk.message.usage_metadata?.input_tokens).toBe(10);
  });
});

describe("ChatOpenAICompletions cache token usage_metadata", () => {
  it("should map cache_write_tokens to cache_creation for streaming responses", async () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
      streaming: true,
      streamUsage: true,
    });

    const fakeStream = (async function* () {
      yield {
        choices: [
          {
            index: 0,
            delta: { role: "assistant" as const, content: "Hello" },
            finish_reason: null,
            logprobs: null,
          },
        ],
        usage: null,
        system_fingerprint: null,
        model: "gpt-4o-mini",
        service_tier: null,
      };
      yield {
        choices: [],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 5,
          total_tokens: 105,
          prompt_tokens_details: { cached_tokens: 50, cache_write_tokens: 20 },
          completion_tokens_details: null,
        },
        system_fingerprint: null,
        model: "gpt-4o-mini",
        service_tier: null,
      };
    })();

    model.completionWithRetry = vi
      .fn()
      .mockResolvedValue(fakeStream) as typeof model.completionWithRetry;

    const chunks = [];
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage("test")],
      {}
    )) {
      chunks.push(chunk);
    }

    const usageChunk = chunks[chunks.length - 1];
    const usageMessage = usageChunk.message as AIMessageChunk;
    expect(usageMessage.usage_metadata?.input_token_details).toEqual({
      cache_read: 50,
      cache_creation: 20,
    });
  });

  it("should map cache_write_tokens to cache_creation for non-streaming responses", async () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
    });

    model.completionWithRetry = vi.fn().mockResolvedValue({
      id: "chatcmpl-test",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello" },
          finish_reason: "stop",
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 5,
        total_tokens: 105,
        prompt_tokens_details: { cached_tokens: 50, cache_write_tokens: 20 },
        completion_tokens_details: null,
      },
    }) as typeof model.completionWithRetry;

    const result = await model._generate([new HumanMessage("test")], {});

    const message = result.generations[0].message as AIMessageChunk;
    expect(message.usage_metadata?.input_token_details).toEqual({
      cache_read: 50,
      cache_creation: 20,
    });
  });

  it("should omit cache_creation when cache_write_tokens is absent (non-streaming)", async () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
    });

    model.completionWithRetry = vi.fn().mockResolvedValue({
      id: "chatcmpl-test",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Hello" },
          finish_reason: "stop",
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 5,
        total_tokens: 105,
        // No cache_write_tokens key at all, as returned by models that
        // don't support explicit prompt caching.
        prompt_tokens_details: { cached_tokens: 0, audio_tokens: null },
        completion_tokens_details: null,
      },
    }) as typeof model.completionWithRetry;

    const result = await model._generate([new HumanMessage("test")], {});

    const message = result.generations[0].message as AIMessageChunk;
    expect(message.usage_metadata?.input_token_details).not.toHaveProperty(
      "cache_creation"
    );
  });
});

describe("ChatOpenAICompletions streaming scalar response_metadata", () => {
  it.each([
    {
      name: "duplicate finish chunks",
      last: {
        finish_reason: "stop",
        model: "model-v1",
        system_fingerprint: "fp_first",
        service_tier: "default",
      },
      expected: {
        finish_reason: "stop",
        normalized_finish_reason: "stop",
        model_name: "model-v1",
        system_fingerprint: "fp_first",
        service_tier: "default",
      },
    },
    {
      name: "updated scalar values",
      last: {
        finish_reason: "length",
        model: "model-v2",
        system_fingerprint: "fp_last",
        service_tier: "scale",
      },
      expected: {
        finish_reason: "length",
        normalized_finish_reason: "length",
        model_name: "model-v2",
        system_fingerprint: "fp_last",
        service_tier: "scale",
      },
    },
    {
      name: "missing optional values in the final chunk",
      last: {
        finish_reason: "stop",
        model: undefined,
        system_fingerprint: null,
        service_tier: null,
      },
      expected: {
        finish_reason: "stop",
        normalized_finish_reason: "stop",
        model_name: "model-v1",
        system_fingerprint: "fp_first",
        service_tier: "default",
      },
    },
  ])("preserves response metadata for $name", async ({ last, expected }) => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
      streaming: true,
    });
    const fakeStream = async function* () {
      yield {
        choices: [
          {
            index: 0,
            delta: { role: "assistant" as const, content: "Hello" },
            finish_reason: null,
            logprobs: null,
          },
        ],
        model: "model-v1",
      };
      yield {
        choices: [
          {
            index: 0,
            delta: { content: "" },
            finish_reason: "stop",
            logprobs: null,
          },
        ],
        model: "model-v1",
        system_fingerprint: "fp_first",
        service_tier: "default",
      };
      yield {
        choices: [
          {
            index: 0,
            delta: { content: "" },
            finish_reason: last.finish_reason,
            logprobs: null,
          },
        ],
        model: last.model,
        system_fingerprint: last.system_fingerprint,
        service_tier: last.service_tier,
      };
      yield {
        choices: [],
        model: "model-v1",
        usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
      };
    };
    model.completionWithRetry = vi
      .fn()
      .mockImplementation(async () =>
        fakeStream()
      ) as typeof model.completionWithRetry;

    const invoked = await model.invoke("test");
    let streamed: AIMessageChunk | undefined;
    for await (const chunk of await model.stream("test")) {
      streamed = streamed === undefined ? chunk : streamed.concat(chunk);
    }

    for (const message of [invoked, streamed]) {
      expect(message?.content).toBe("Hello");
      expect(message?.response_metadata).toMatchObject(expected);
      expect(message?.usage_metadata).toMatchObject({
        input_tokens: 3,
        output_tokens: 2,
        total_tokens: 5,
      });
    }
  });
});

describe("ChatOpenAICompletions reasoning_content compatibility", () => {
  it("should preserve reasoning_content on streamed assistant chunks", async () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-5.4",
      apiKey: "test-key",
      streaming: true,
    });

    const fakeStream = (async function* () {
      yield {
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant" as const,
              content: "",
              reasoning_content: "The user",
            },
            finish_reason: null,
            logprobs: null,
          },
        ],
        usage: null,
        system_fingerprint: null,
        model: "gpt-5.4",
        service_tier: null,
      };
      yield {
        choices: [
          {
            index: 0,
            delta: { content: "" },
            finish_reason: "stop",
            logprobs: null,
          },
        ],
        usage: null,
        system_fingerprint: null,
        model: "gpt-5.4",
        service_tier: null,
      };
    })();

    model.completionWithRetry = vi
      .fn()
      .mockResolvedValue(fakeStream) as typeof model.completionWithRetry;

    const chunks = [];
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage("1+1=?")],
      {}
    )) {
      chunks.push(chunk);
    }

    const firstChunk = chunks[0].message as AIMessageChunk;
    expect(firstChunk.additional_kwargs.reasoning_content).toBe("The user");
  });
});

describe("ChatOpenAICompletions strict tools for structured output", () => {
  const weatherTool = {
    type: "function" as const,
    function: {
      name: "get_current_weather",
      description: "Get the current weather in a location",
      parameters: toJsonSchema(z.object({ location: z.string() })),
    },
  };
  const jsonSchemaResponseFormat = {
    type: "json_schema" as const,
    json_schema: {
      name: "answer",
      schema: toJsonSchema(z.object({ answer: z.string() })),
    },
  };

  /** Return the per-tool `strict` flag invocationParams produces for `options`. */
  function toolStrict(
    options: Record<string, unknown>,
    extra?: { streaming?: boolean }
  ): boolean | undefined {
    const model = new ChatOpenAICompletions({
      model: "gpt-4",
      apiKey: "test-key",
    });
    const params = (
      model as unknown as {
        invocationParams: (
          o: Record<string, unknown>,
          e?: { streaming?: boolean }
        ) => { tools?: { function: { strict?: boolean } }[] };
      }
    ).invocationParams({ tools: [weatherTool], ...options }, extra);
    return params.tools?.[0]?.function?.strict;
  }

  it("defaults strict to true when a json_schema response_format is requested", () => {
    expect(toolStrict({ response_format: jsonSchemaResponseFormat })).toBe(
      true
    );
  });

  it("respects an explicit strict:false even with a json_schema response_format", () => {
    expect(
      toolStrict({ response_format: jsonSchemaResponseFormat, strict: false })
    ).toBe(false);
  });

  it("does not set strict when no response_format is requested", () => {
    expect(toolStrict({})).toBeUndefined();
  });

  it("does not set strict for a streaming json_schema request (create() path)", () => {
    // Streaming goes through create(), not .parse(), so strict isn't required.
    expect(
      toolStrict(
        { response_format: jsonSchemaResponseFormat },
        { streaming: true }
      )
    ).toBeUndefined();
  });

  it("does not set strict for a json_object response_format (JSON mode)", () => {
    expect(
      toolStrict({ response_format: { type: "json_object" } })
    ).toBeUndefined();
  });
});

describe("ChatOpenAICompletions tool image errors", () => {
  const invokeWithToolContent = (
    content: ToolMessage["content"],
    status = 400
  ) => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "Invalid value: 'image'." } }),
          { status, headers: { "content-type": "application/json" } }
        )
    );
    const model = new ChatOpenAICompletions({
      model: "gpt-5.5",
      apiKey: "test-key",
      maxRetries: 0,
      configuration: { fetch },
    });
    return model.invoke([
      new HumanMessage("Read /a.png"),
      new AIMessage({
        content: "",
        tool_calls: [{ id: "call_1", name: "read_file", args: {} }],
      }),
      new ToolMessage({ tool_call_id: "call_1", content }),
    ]);
  };

  it("adds a Responses API hint to a 400 when a tool message has an image", async () => {
    await expect(
      invokeWithToolContent([
        { type: "image", mimeType: "image/png", data: "AAA" },
      ])
    ).rejects.toThrow(
      /Invalid value: 'image'[\s\S]*Chat Completions does not support images in tool messages/
    );
  });

  it("leaves the 400 unchanged without a tool image", async () => {
    const error = await invokeWithToolContent([
      { type: "text", text: "42" },
    ]).catch((e) => e);

    expect(error.status).toBe(400);
    expect(error.message).not.toContain("does not support images");
  });

  it("leaves the 400 unchanged for image_url tool content", async () => {
    const error = await invokeWithToolContent([
      { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
    ]).catch((e) => e);

    expect(error.status).toBe(400);
    expect(error.message).not.toContain("does not support images");
  });

  it("leaves other errors unchanged", async () => {
    const error = await invokeWithToolContent(
      [{ type: "image", mimeType: "image/png", data: "AAA" }],
      500
    ).catch((e) => e);

    expect(error.message).not.toContain("does not support images");
  });
});

describe("ChatOpenAICompletions streaming deltas without a role (LC-720)", () => {
  // Some OpenAI-compatible proxies (e.g. LiteLLM with
  // stream_options.include_usage) omit `role` from every delta.
  const streamWith = async (deltas: Record<string, unknown>[]) => {
    const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
      id: "chatcmpl-1",
      object: "chat.completion.chunk",
      created: 1,
      model: "m",
      choices: [{ index: 0, delta, finish_reason: finish }],
    });
    const events = [
      ...deltas.map((d) => chunk(d, null)),
      chunk({}, "stop"),
      {
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "m",
        choices: [],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      },
    ];
    const body = `${events
      .map((e) => `data: ${JSON.stringify(e)}\n\n`)
      .join("")}data: [DONE]\n\n`;
    const fetch = vi.fn(
      async () =>
        new Response(body, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        })
    );
    const model = new ChatOpenAICompletions({
      model: "m",
      apiKey: "test-key",
      maxRetries: 0,
      configuration: { fetch },
    });
    const chunks: AIMessageChunk[] = [];
    for await (const c of await model.stream("hi")) chunks.push(c);
    return chunks;
  };

  it.each([
    ["empty content first", [{ content: "" }, { content: "hello" }]],
    ["empty delta first", [{}, { content: "hello" }]],
    ["reasoning first", [{ reasoning_content: "think" }, { content: "hello" }]],
    ["empty reply", [{ content: "" }]],
    ["empty-string role", [{ role: "", content: "" }, { content: "hello" }]],
    [
      "tool call first",
      [
        {
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "get_weather", arguments: "{}" },
            },
          ],
        },
      ],
    ],
  ])("treats a role-less %s stream as AI", async (_name, deltas) => {
    const chunks = await streamWith(deltas);

    expect(chunks.map((c) => c._getType())).toEqual(chunks.map(() => "ai"));
    const aggregated = chunks.reduce((acc, c) => acc.concat(c));
    expect(aggregated._getType()).toBe("ai");
    expect(aggregated.id).toBe("chatcmpl-1");
  });

  it("still produces AI chunks when the first delta has role assistant", async () => {
    const chunks = await streamWith([
      { role: "assistant", content: "" },
      { content: "hello" },
    ]);
    const aggregated = chunks.reduce((acc, c) => acc.concat(c));
    expect(aggregated._getType()).toBe("ai");
    expect(aggregated.id).toBe("chatcmpl-1");
  });

  // https://github.com/langchain-ai/langchainjs/issues/11468
  it("keeps streamed tool calls when the server sends an empty-string role", async () => {
    const chunks = await streamWith([
      {
        role: "",
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"BJ"}' },
          },
        ],
      },
    ]);

    expect(chunks[0].tool_call_chunks).toEqual([
      {
        name: "get_weather",
        args: '{"city":"BJ"}',
        id: "call_1",
        index: 0,
        type: "tool_call_chunk",
      },
    ]);
    const aggregated = chunks.reduce((acc, c) => acc.concat(c));
    expect(aggregated.tool_calls).toEqual([
      {
        name: "get_weather",
        args: { city: "BJ" },
        id: "call_1",
        type: "tool_call",
      },
    ]);
  });
});

describe("ChatOpenAICompletions _generate with streaming", () => {
  const TOOL_CALLS = 1_000;

  // Two completions (`n: 2`), interleaved, each with many parallel tool calls.
  function* parallelToolCallChunks() {
    for (let i = 0; i < TOOL_CALLS; i += 1) {
      for (const choice of [0, 1]) {
        yield {
          id: "chatcmpl_1",
          model: "gpt-4o-mini",
          choices: [
            {
              index: choice,
              delta: {
                ...(i === 0 ? { role: "assistant" as const } : {}),
                tool_calls: [
                  {
                    index: i,
                    id: `call_${choice}_${i}`,
                    type: "function" as const,
                    function: { name: "lookup", arguments: "" },
                  },
                ],
              },
              finish_reason: null,
              logprobs: null,
            },
          ],
        };
        yield {
          id: "chatcmpl_1",
          model: "gpt-4o-mini",
          choices: [
            {
              index: choice,
              delta: {
                tool_calls: [
                  { index: i, function: { arguments: `{"id": ${i}}` } },
                ],
              },
              finish_reason: null,
              logprobs: null,
            },
          ],
        };
      }
    }
  }

  function makeModel() {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o-mini",
      apiKey: "test-key",
      streaming: true,
      n: 2,
    });
    model.completionWithRetry = vi.fn(async () =>
      (async function* () {
        yield* parallelToolCallChunks();
      })()
    ) as unknown as typeof model.completionWithRetry;
    // Token counting is not under test, and would load a tokenizer.
    vi.spyOn(model, "getNumTokens").mockResolvedValue(0);
    return model;
  }

  // What `_generate` returned when it folded each completion with `concat`.
  async function concatFold() {
    const folded: ChatGenerationChunk[] = [];
    for await (const chunk of makeModel()._streamResponseChunks(
      [new HumanMessage("hi")],
      {}
    )) {
      chunk.message.response_metadata = {
        ...chunk.generationInfo,
        ...chunk.message.response_metadata,
      };
      const index = chunk.generationInfo?.completion ?? 0;
      folded[index] = folded[index]?.concat(chunk) ?? chunk;
    }
    return folded;
  }

  it("aggregates each completion without folding concat", async () => {
    const expected = await concatFold();
    const generationConcat = vi.spyOn(ChatGenerationChunk.prototype, "concat");
    const messageConcat = vi.spyOn(AIMessageChunk.prototype, "concat");
    try {
      const result = await makeModel()._generate(
        [new HumanMessage("hi")],
        {} as ChatOpenAICompletions["ParsedCallOptions"]
      );

      expect(generationConcat).not.toHaveBeenCalled();
      expect(messageConcat).not.toHaveBeenCalled();
      expect(result.generations).toHaveLength(2);
      for (const [index, generation] of result.generations.entries()) {
        expect(generation.message).toEqual(expected[index].message);
        expect(generation.text).toEqual(expected[index].text);
        const toolCalls = (generation.message as AIMessage).tool_calls;
        expect(toolCalls).toHaveLength(TOOL_CALLS);
        expect(toolCalls?.[TOOL_CALLS - 1]).toMatchObject({
          id: `call_${index}_${TOOL_CALLS - 1}`,
          args: { id: TOOL_CALLS - 1 },
        });
      }
    } finally {
      generationConcat.mockRestore();
      messageConcat.mockRestore();
    }
  });
});
