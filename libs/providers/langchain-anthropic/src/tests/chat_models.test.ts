import { vi, test, expect, describe } from "vitest";
import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  AIMessageChunk,
} from "@langchain/core/messages";
import { z } from "zod";
import { z as z4 } from "zod/v4";
import { OutputParserException } from "@langchain/core/output_parsers";
import { tool } from "@langchain/core/tools";
import { ContentBlockParam as AnthropicContentBlockParam } from "@anthropic-ai/sdk/resources";
import {
  ChatAnthropic,
  type ChatAnthropicInput,
  ChatAnthropicMessages,
} from "../chat_models.js";
import { _convertMessagesToAnthropicPayload } from "../utils/message_inputs.js";
import { AnthropicToolExtrasSchema } from "../utils/tools.js";

class TraceableChatAnthropic extends ChatAnthropicMessages {
  traceParams(
    options: Parameters<ChatAnthropicMessages["invocationParams"]>[0]
  ) {
    return this._getInvocationParamsForTracing(options);
  }

  traceOptions(
    options: Parameters<ChatAnthropicMessages["invocationParams"]>[0]
  ) {
    const params = this._getInvocationParamsForTracing(options);
    return this._getCallOptionsForTracing(options ?? {}, params);
  }
}

test("MCP authorization tokens are redacted from traces", () => {
  const model = new TraceableChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    anthropicApiKey: "testing",
  });
  const publicServer = {
    type: "url" as const,
    url: "https://example.com/public-mcp",
    name: "public-server",
  };
  const options = {
    stop: ["done"],
    mcp_servers: [
      publicServer,
      {
        type: "url" as const,
        url: "https://example.com/mcp",
        name: "private-server",
        authorization_token: "authorization-secret",
      },
    ],
  };

  const requestParams = model.invocationParams(options);
  const traceParams = model.traceParams(options);
  const traceOptions = model.traceOptions(options);

  expect(requestParams.mcp_servers?.[1].authorization_token).toBe(
    "authorization-secret"
  );
  expect(traceParams.mcp_servers?.[1].authorization_token).toBe("**REDACTED**");
  expect(traceOptions.mcp_servers?.[1].authorization_token).toBe(
    "**REDACTED**"
  );
  expect(traceOptions.stop).toBe(options.stop);
  expect(traceOptions.mcp_servers?.[0]).toBe(publicServer);
  expect(JSON.stringify({ traceParams, traceOptions })).not.toContain(
    "authorization-secret"
  );
});

test("constructor supports model shorthand for ChatAnthropicMessages", () => {
  const model = new ChatAnthropicMessages("claude-haiku-4-5-20251001", {
    anthropicApiKey: "testing",
  });

  expect(model.model).toBe("claude-haiku-4-5-20251001");
  expect(model.modelName).toBe("claude-haiku-4-5-20251001");
  expect(model.apiUrl).toBeUndefined();
});

test("constructor uses LangSmith Gateway environment configuration", () => {
  vi.stubEnv("LANGSMITH_GATEWAY", "true");
  vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
  vi.stubEnv("ANTHROPIC_API_URL", "");
  vi.stubEnv("ANTHROPIC_BASE_URL", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "provider-key");
  try {
    const model = new ChatAnthropicMessages({
      model: "claude-haiku-4-5-20251001",
    });

    expect(model.apiKey).toBe("gateway-key");
    expect(model.apiUrl).toBe("https://gateway.smith.langchain.com/anthropic");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("withStructuredOutput with output validation", async () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });
  vi.spyOn(model, "invoke").mockResolvedValue(
    new AIMessageChunk({
      content: [
        {
          type: "tool_use",
          id: "notreal",
          name: "Extractor",
          input: "Incorrect string tool call input",
        },
      ],
    })
  );
  const schema = z.object({
    alerts: z
      .array(
        z.object({
          description: z.string().describe("A description of the alert."),
          severity: z
            .enum(["HIGH", "MEDIUM", "LOW"])
            .describe("How severe the alert is."),
        })
      )
      .describe(
        "Important security or infrastructure alerts present in the given text."
      ),
  });

  const modelWithStructuredOutput = model.withStructuredOutput(schema, {
    name: "Extractor",
  });

  await expect(async () => {
    await modelWithStructuredOutput.invoke(`
      Enumeration of Kernel Modules via Proc
      Prompt for Credentials with OSASCRIPT
      User Login
      Modification of Standard Authentication Module
      Suspicious Automator Workflows Execution
    `);
  }).rejects.toThrow(OutputParserException);
});

test("withStructuredOutput with proper output", async () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });
  vi
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    .spyOn(model as any, "invoke")
    .mockResolvedValue(
      new AIMessage({
        content: [
          {
            type: "tool_use",
            id: "notreal",
            name: "Extractor",
            input: { alerts: [{ description: "test", severity: "LOW" }] },
          },
        ],
      })
    );
  const schema = z.object({
    alerts: z
      .array(
        z.object({
          description: z.string().describe("A description of the alert."),
          severity: z
            .enum(["HIGH", "MEDIUM", "LOW"])
            .describe("How severe the alert is."),
        })
      )
      .describe(
        "Important security or infrastructure alerts present in the given text."
      ),
  });

  const modelWithStructuredOutput = model.withStructuredOutput(schema, {
    name: "Extractor",
  });

  const result = await modelWithStructuredOutput.invoke(`
    Enumeration of Kernel Modules via Proc
    Prompt for Credentials with OSASCRIPT
    User Login
    Modification of Standard Authentication Module
    Suspicious Automator Workflows Execution
  `);

  expect(result).toEqual({
    alerts: [{ description: "test", severity: "LOW" }],
  });
});

test("Can properly format anthropic messages when given two tool results", async () => {
  const messageHistory = [
    new HumanMessage("What is the weather in SF? Also, what is 2 + 2?"),
    new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_weather",
          id: "weather_call",
          args: {
            location: "SF",
          },
        },
        {
          name: "calculator",
          id: "calculator_call",
          args: {
            expression: "2 + 2",
          },
        },
      ],
    }),
    new ToolMessage({
      name: "get_weather",
      tool_call_id: "weather_call",
      content: "It is currently 24 degrees with hail in San Francisco.",
    }),
    new ToolMessage({
      name: "calculator",
      tool_call_id: "calculator_call",
      content: "2 + 2 = 4",
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "user",
        content: "What is the weather in SF? Also, what is 2 + 2?",
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "weather_call",
            name: "get_weather",
            input: { location: "SF" },
          },
          {
            type: "tool_use",
            id: "calculator_call",
            name: "calculator",
            input: { expression: "2 + 2" },
          },
        ],
      },
      // We passed two separate `ToolMessage`s, but Anthropic expects them to
      // be combined into a single `user` message
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            content: "It is currently 24 degrees with hail in San Francisco.",
            tool_use_id: "weather_call",
          },
          {
            type: "tool_result",
            content: "2 + 2 = 4",
            tool_use_id: "calculator_call",
          },
        ],
      },
    ],
    system: undefined,
  });
});

test("Can properly format anthropic messages when AIMessage content is an empty array with tool_calls", async () => {
  const messageHistory = [
    new HumanMessage("What is the weather in SF?"),
    new AIMessage({
      content: [],
      tool_calls: [
        {
          name: "get_weather",
          id: "weather_call",
          args: {
            location: "SF",
          },
        },
      ],
    }),
    new ToolMessage({
      name: "get_weather",
      tool_call_id: "weather_call",
      content: "It is currently 24 degrees with hail in San Francisco.",
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "user",
        content: "What is the weather in SF?",
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "weather_call",
            name: "get_weather",
            input: { location: "SF" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            content: "It is currently 24 degrees with hail in San Francisco.",
            tool_use_id: "weather_call",
          },
        ],
      },
    ],
    system: undefined,
  });
});

test("invocationParams includes container when provided in call options", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({ container: "container_123" });

  expect(params.container).toBe("container_123");
});

test("invocationParams does not include container when not provided", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({});

  expect(params.container).toBeUndefined();
});

test("invocationParams includes container with thinking enabled", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 1,
    anthropicApiKey: "testing",
    thinking: { type: "enabled", budget_tokens: 1000 },
  });

  const params = model.invocationParams({ container: "container_456" });

  expect(params.container).toBe("container_456");
  expect(params.thinking).toEqual({ type: "enabled", budget_tokens: 1000 });
});

test("invocationParams omits thinking when not explicitly configured", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({});

  expect(params.thinking).toBeUndefined();
});

test("invocationParams includes thinking when explicitly disabled", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    anthropicApiKey: "testing",
    thinking: { type: "disabled" },
  });

  const params = model.invocationParams({});

  expect(params.thinking).toEqual({ type: "disabled" });
});

test("invocationParams includes thinking when explicitly enabled", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 1,
    anthropicApiKey: "testing",
    thinking: { type: "enabled", budget_tokens: 1000 },
  });

  const params = model.invocationParams({});

  expect(params.thinking).toEqual({ type: "enabled", budget_tokens: 1000 });
});

test("invocationParams returns undefined tools when tools is undefined", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5",
    temperature: 0,
    apiKey: "testing",
  });

  const params = model.invocationParams({});

  expect(params.tools).toBeUndefined();
});

test("invocationParams returns empty array when tools is empty array", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5",
    temperature: 0,
    apiKey: "testing",
  });

  const params = model.invocationParams({ tools: [] });

  expect(params.tools).toEqual([]);
});

test("invocationParams omits temperature/top_k/top_p keys when not set", () => {
  const model = new ChatAnthropic({
    model: "claude-haiku-4-5-20251001",
    apiKey: "testing",
  });

  const params = model.invocationParams({});

  expect("temperature" in params).toBe(false);
  expect("top_k" in params).toBe(false);
  expect("top_p" in params).toBe(false);
});

test("invocationParams includes temperature/top_k/top_p when explicitly set", () => {
  const model = new ChatAnthropic({
    model: "claude-haiku-4-5-20251001",
    apiKey: "testing",
    temperature: 0,
    topK: 10,
    topP: 0.9,
  });

  const params = model.invocationParams({});

  expect(params.temperature).toBe(0);
  expect(params.top_k).toBe(10);
  expect(params.top_p).toBe(0.9);
});

test("thinking enabled throws on topK even without topP", () => {
  const model = new ChatAnthropic({
    model: "claude-sonnet-4-6-20250514",
    apiKey: "testing",
    topK: 5,
    thinking: { type: "enabled", budget_tokens: 1000 },
  });

  expect(() => model.invocationParams({})).toThrow(
    "topK is not supported when thinking is enabled"
  );
});

test("thinking enabled throws on topP", () => {
  const model = new ChatAnthropic({
    model: "claude-sonnet-4-6-20250514",
    apiKey: "testing",
    topP: 0.9,
    thinking: { type: "enabled", budget_tokens: 1000 },
  });

  expect(() => model.invocationParams({})).toThrow(
    "topP is not supported when thinking is enabled"
  );
});

test("adaptive thinking throws on topK", () => {
  const model = new ChatAnthropic({
    model: "claude-opus-4-6",
    apiKey: "testing",
    topK: 5,
    thinking: { type: "adaptive" },
  });

  expect(() => model.invocationParams({})).toThrow(
    "topK is not supported when thinking is enabled"
  );
});

test("adaptive thinking throws on topP", () => {
  const model = new ChatAnthropic({
    model: "claude-opus-4-6",
    apiKey: "testing",
    topP: 0.9,
    thinking: { type: "adaptive" },
  });

  expect(() => model.invocationParams({})).toThrow(
    "topP is not supported when thinking is enabled"
  );
});

test("Can properly format messages with container_upload blocks", async () => {
  const messageHistory = [
    new HumanMessage({
      content: [
        { type: "text", text: "Analyze this CSV data" },
        { type: "container_upload", file_id: "file_abc123" },
      ],
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Analyze this CSV data" },
          { type: "container_upload", file_id: "file_abc123" },
        ],
      },
    ],
    system: undefined,
  });
});

test("Drop content blocks that we don't know how to handle", async () => {
  const messageHistory = [
    new HumanMessage({
      content: [
        { type: "text", text: "Hello" },
        { type: "some-unexpected-block-type", some_unexpected_field: "abc123" },
      ],
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: "Hello" }],
      },
    ],
    system: undefined,
  });
});

test("Can properly format messages with bash_code_execution_tool_result blocks", async () => {
  const messageHistory = [
    new AIMessage({
      content: [
        {
          type: "server_tool_use",
          id: "bash_call",
          name: "bash_code_execution",
          input: { command: "echo 'hello'" },
        },
        {
          type: "bash_code_execution_tool_result",
          tool_use_id: "bash_call",
          content: {
            type: "bash_code_execution_result",
            stdout: "hello\n",
            stderr: "",
            return_code: 0,
            content: [],
          },
        },
      ],
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "assistant",
        content: [
          {
            type: "server_tool_use",
            id: "bash_call",
            name: "bash_code_execution",
            input: { command: "echo 'hello'" },
          },
          {
            type: "bash_code_execution_tool_result",
            tool_use_id: "bash_call",
            content: {
              type: "bash_code_execution_result",
              stdout: "hello\n",
              stderr: "",
              return_code: 0,
              content: [],
            },
          },
        ],
      },
    ],
    system: undefined,
  });
});

test("Can properly format messages with text_editor_code_execution_tool_result blocks", async () => {
  const messageHistory = [
    new AIMessage({
      content: [
        {
          type: "server_tool_use",
          id: "editor_call",
          name: "text_editor_code_execution",
          input: { command: "view", path: "/tmp/test.txt" },
        },
        {
          type: "text_editor_code_execution_tool_result",
          tool_use_id: "editor_call",
          content: {
            type: "text_editor_code_execution_view_result",
            file_type: "text",
            content: "file contents here",
            num_lines: 1,
            start_line: 1,
            total_lines: 1,
          },
        },
      ],
    }),
  ];

  const formattedMessages = _convertMessagesToAnthropicPayload(messageHistory);

  expect(formattedMessages).toEqual({
    messages: [
      {
        role: "assistant",
        content: [
          {
            type: "server_tool_use",
            id: "editor_call",
            name: "text_editor_code_execution",
            input: { command: "view", path: "/tmp/test.txt" },
          },
          {
            type: "text_editor_code_execution_tool_result",
            tool_use_id: "editor_call",
            content: {
              type: "text_editor_code_execution_view_result",
              file_type: "text",
              content: "file contents here",
              num_lines: 1,
              start_line: 1,
              total_lines: 1,
            },
          },
        ],
      },
    ],
    system: undefined,
  });
});

describe("Tool extras", () => {
  test("extras with defer_loading are merged into tool definitions", () => {
    const getWeather = tool(
      async (input: { location: string }) => {
        return `Weather in ${input.location}`;
      },
      {
        name: "get_weather",
        description: "Get weather for a location.",
        schema: z.object({
          location: z.string(),
        }),
        extras: { defer_loading: true },
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const formattedTools = model.formatStructuredToolToAnthropic([getWeather]);

    expect(formattedTools).toBeDefined();
    const weatherTool = formattedTools?.find(
      (t) => "name" in t && t.name === "get_weather"
    );
    expect(weatherTool).toBeDefined();
    expect(weatherTool).toHaveProperty("defer_loading", true);
  });

  test("extras with cache_control are merged into tool definitions", () => {
    const searchFiles = tool(
      async (input: { query: string }) => {
        return `Results for ${input.query}`;
      },
      {
        name: "search_files",
        description: "Search files.",
        schema: z.object({
          query: z.string(),
        }),
        extras: { cache_control: { type: "ephemeral" } },
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const formattedTools = model.formatStructuredToolToAnthropic([searchFiles]);

    expect(formattedTools).toBeDefined();
    const searchTool = formattedTools?.find(
      (t) => "name" in t && t.name === "search_files"
    );
    expect(searchTool).toBeDefined();
    expect(searchTool).toHaveProperty("cache_control", { type: "ephemeral" });
  });

  test("extras with input_examples are merged into tool definitions", () => {
    const getWeather = tool(
      async (input: { location: string; unit?: string }) => {
        return `Weather in ${input.location}`;
      },
      {
        name: "get_weather",
        description: "Get weather for a location.",
        schema: z.object({
          location: z.string(),
          unit: z.string().default("fahrenheit"),
        }),
        extras: {
          input_examples: [
            { location: "San Francisco, CA", unit: "fahrenheit" },
            { location: "Tokyo, Japan", unit: "celsius" },
          ],
        },
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const formattedTools = model.formatStructuredToolToAnthropic([getWeather]);

    expect(formattedTools).toBeDefined();
    const weatherTool = formattedTools?.find(
      (t) => "name" in t && t.name === "get_weather"
    );
    expect(weatherTool).toBeDefined();
    expect(weatherTool).toHaveProperty("input_examples");
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const inputExamples = (weatherTool as any).input_examples;
    expect(inputExamples).toHaveLength(2);
    expect(inputExamples[0]).toEqual({
      location: "San Francisco, CA",
      unit: "fahrenheit",
    });
  });

  test("multiple extra fields can be specified together", () => {
    const searchCode = tool(
      async (input: { query: string }) => {
        return `Code for ${input.query}`;
      },
      {
        name: "search_code",
        description: "Search code.",
        schema: z.object({
          query: z.string(),
        }),
        extras: {
          defer_loading: true,
          cache_control: { type: "ephemeral" },
          input_examples: [{ query: "python files" }],
        },
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const formattedTools = model.formatStructuredToolToAnthropic([searchCode]);

    expect(formattedTools).toBeDefined();
    const toolDef = formattedTools?.find(
      (t) => "name" in t && t.name === "search_code"
    );
    expect(toolDef).toBeDefined();
    expect(toolDef).toHaveProperty("defer_loading", true);
    expect(toolDef).toHaveProperty("cache_control", { type: "ephemeral" });
    expect(toolDef).toHaveProperty("input_examples");
  });
});

describe("Tool extras validation", () => {
  test("defer_loading with wrong type throws error", () => {
    expect(() => {
      AnthropicToolExtrasSchema.parse({ defer_loading: "not a bool" });
    }).toThrow(z4.ZodError);
  });

  test("input_examples with wrong type throws error", () => {
    expect(() => {
      AnthropicToolExtrasSchema.parse({ input_examples: "not a list" });
    }).toThrow(z4.ZodError);
  });
});

describe("strict tool calling", () => {
  const weatherTool = tool(
    async (input: { location: string }) => `Weather in ${input.location}`,
    {
      name: "get_current_weather",
      description: "Get the current weather in a location",
      schema: z.object({
        location: z.string().describe("The location to get the weather for"),
      }),
    }
  );

  const strictWeatherTool = tool(
    async (input: { location: string }) => `Weather in ${input.location}`,
    {
      name: "get_current_weather",
      description: "Get the current weather in a location",
      schema: z.object({ location: z.string() }),
      extras: { strict: true },
    }
  );

  const openAIShapedWeatherTool = {
    type: "function" as const,
    function: {
      name: "get_current_weather",
      description: "Get the current weather in a location",
      parameters: {
        type: "object",
        properties: { location: { type: "string" } },
        required: ["location"],
      },
      strict: true,
    },
  };

  const anthropicShapedWeatherTool = {
    name: "get_current_weather",
    description: "Get the current weather in a location",
    input_schema: {
      type: "object" as const,
      properties: { location: { type: "string" } },
      required: ["location"],
    },
    strict: true,
  };

  type MockFetch = ReturnType<
    typeof vi.fn<
      (url: string | URL | Request, options?: RequestInit) => Promise<Response>
    >
  >;

  function makeMockFetch(): MockFetch {
    const mockFetch =
      vi.fn<
        (
          url: string | URL | Request,
          options?: RequestInit
        ) => Promise<Response>
      >();
    mockFetch.mockImplementation((_url, _options) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "claude-haiku-4-5-20251001",
            // `tool_use` shape (not text) is required so `withStructuredOutput`
            // can parse a tool call out of the response.
            content: [
              {
                type: "tool_use",
                id: "toolu_test",
                name: "get_current_weather",
                input: { location: "test" },
              },
            ],
            stop_reason: "tool_use",
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          }
        )
      )
    );
    return mockFetch;
  }

  function makeMockedModel(): { model: ChatAnthropic; mockFetch: MockFetch } {
    const mockFetch = makeMockFetch();
    const model = new ChatAnthropic({
      model: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
      clientOptions: { fetch: mockFetch },
      maxRetries: 0,
    });
    return { model, mockFetch };
  }

  function getRequestTools(
    mockFetch: MockFetch
  ): Array<Record<string, unknown>> {
    expect(mockFetch).toHaveBeenCalled();
    const [, init] = mockFetch.mock.calls[0];
    if (!init || !init.body) {
      throw new Error("Body not found in request.");
    }
    const body = JSON.parse(init.body as string) as {
      tools: Array<Record<string, unknown>>;
    };
    return body.tools;
  }

  test("applies strict from .bindTools call args", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([weatherTool], { strict: true });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("applies strict from .withConfig call options", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.withConfig({
      tools: [weatherTool],
      strict: true,
    });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("applies strict from .bindTools(...).withConfig({ strict })", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model
      .bindTools([weatherTool])
      .withConfig({ strict: true });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("applies strict from per-call invoke options", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([weatherTool]);
    await modelWithTools.invoke("What's the weather like?", { strict: true });
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("per-call invoke strict overrides .bindTools strict", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([weatherTool], { strict: true });
    await modelWithTools.invoke("What's the weather like?", { strict: false });
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", false);
  });

  test("applies strict from .withStructuredOutput config", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.withStructuredOutput(
      z.object({
        location: z.string().describe("The location to get the weather for"),
      }),
      { strict: true, method: "functionCalling" }
    );
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("omits strict when not provided anywhere", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([weatherTool]);
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).not.toHaveProperty("strict");
  });

  test("omits strict when not passed in .withStructuredOutput", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.withStructuredOutput(
      z.object({
        location: z.string().describe("The location to get the weather for"),
      }),
      { method: "functionCalling" }
    );
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).not.toHaveProperty("strict");
  });

  test("per-tool extras.strict applies to that tool only", async () => {
    const { model, mockFetch } = makeMockedModel();
    const looseSearchTool = tool(
      async (input: { query: string }) => `Results for ${input.query}`,
      {
        name: "search",
        description: "Search the web",
        schema: z.object({ query: z.string() }),
      }
    );
    const modelWithTools = model.bindTools([
      strictWeatherTool,
      looseSearchTool,
    ]);
    await modelWithTools.invoke("What's the weather like?");
    const tools = getRequestTools(mockFetch);
    const strictTool = tools.find((t) => t.name === "get_current_weather");
    const looseTool = tools.find((t) => t.name === "search");
    expect(strictTool).toHaveProperty("strict", true);
    expect(looseTool).not.toHaveProperty("strict");
  });

  test("per-tool function.strict applies on OpenAI-shaped tools", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([openAIShapedWeatherTool]);
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("per-call strict overrides OpenAI-shaped tool's function.strict", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([openAIShapedWeatherTool], {
      strict: false,
    });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", false);
  });

  test("per-tool native strict applies on Anthropic-shaped tools", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([anthropicShapedWeatherTool]);
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", true);
  });

  test("per-call strict overrides Anthropic-shaped tool's own strict", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([anthropicShapedWeatherTool], {
      strict: false,
    });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", false);
  });

  test("per-call strict overrides per-tool extras.strict", async () => {
    const { model, mockFetch } = makeMockedModel();
    const modelWithTools = model.bindTools([strictWeatherTool], {
      strict: false,
    });
    await modelWithTools.invoke("What's the weather like?");
    expect(getRequestTools(mockFetch)[0]).toHaveProperty("strict", false);
  });

  test.each([["jsonSchema"], ["jsonMode"]])(
    "withStructuredOutput throws when strict is set with method = %s",
    (method) => {
      const model = new ChatAnthropic({
        model: "claude-haiku-4-5-20251001",
        anthropicApiKey: "testing",
      });
      expect(() =>
        model.withStructuredOutput(z.object({ location: z.string() }), {
          strict: true,
          method: method as "jsonSchema" | "jsonMode",
        })
      ).toThrow(/strict.*functionCalling/);
    }
  );
});

describe("formatStructuredToolToAnthropic", () => {
  test("returns undefined when tools is undefined", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const result = model.formatStructuredToolToAnthropic(undefined);

    expect(result).toBeUndefined();
  });

  test("returns empty array when tools is empty array", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const result = model.formatStructuredToolToAnthropic([]);

    expect(result).toEqual([]);
  });

  test("drops tools with top-level schema composition keys", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });
    const result = model.formatStructuredToolToAnthropic([
      {
        name: "invalid_tool",
        description: "Uses unsupported root composition.",
        input_schema: {
          type: "object",
          oneOf: [],
          anyOf: [],
          allOf: [],
        },
      },
    ]);

    expect(result).toEqual([]);
  });

  test("retains tools with nested schema composition keys", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });
    const tool = {
      name: "valid_tool",
      description: "Uses nested composition.",
      input_schema: {
        type: "object" as const,
        properties: {
          choice: {
            anyOf: [{ type: "string" }, { type: "number" }],
          },
        },
      },
    };
    const result = model.formatStructuredToolToAnthropic([tool]);

    expect(result).toEqual([tool]);
  });
});

describe("tool choice with filtered tools", () => {
  const rootCompositionTool = {
    name: "invalid_composition_tool",
    description: "Uses unsupported root composition.",
    input_schema: {
      type: "object" as const,
      anyOf: [],
    },
  };

  test("throws when a named choice references a filtered tool", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    expect(() =>
      model.invocationParams({
        tools: [rootCompositionTool],
        tool_choice: { type: "tool", name: rootCompositionTool.name },
      })
    ).toThrow(
      'Anthropic tool_choice references "invalid_composition_tool", but that tool is not available.'
    );
  });

  test("throws when required tool use has no remaining tools", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    expect(() =>
      model.invocationParams({
        tools: [rootCompositionTool],
        tool_choice: "required",
      })
    ).toThrow("Anthropic tool_choice requires at least one available tool.");
  });

  test("allows automatic tool choice when all tools are filtered", () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const params = model.invocationParams({
      tools: [rootCompositionTool],
      tool_choice: "auto",
    });

    expect(params.tools).toEqual([]);
    expect(params.tool_choice).toEqual({ type: "auto" });
  });
});

describe("Tool search beta auto-append", () => {
  test("tool_search_tool_regex adds advanced-tool-use beta", () => {
    const getWeather = tool(
      async (input: { location: string }) => {
        return `Weather in ${input.location}`;
      },
      {
        name: "get_weather",
        description: "Get weather for a location.",
        schema: z.object({
          location: z.string(),
        }),
        extras: { defer_loading: true },
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    // Test that tool_search_tool_regex adds the beta
    const paramsWithToolSearch = model.invocationParams({
      tools: [
        getWeather,
        {
          type: "tool_search_tool_regex_20251119",
          name: "tool_search_tool_regex",
        },
      ],
    });

    expect(paramsWithToolSearch.betas).toBeDefined();
    expect(paramsWithToolSearch.betas).toContain(
      "advanced-tool-use-2025-11-20"
    );
  });

  test("tool_search_tool_bm25 adds advanced-tool-use beta", () => {
    const getWeather = tool(
      async (input: { location: string }) => {
        return `Weather in ${input.location}`;
      },
      {
        name: "get_weather",
        description: "Get weather for a location.",
        schema: z.object({
          location: z.string(),
        }),
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const paramsWithBm25 = model.invocationParams({
      tools: [
        getWeather,
        {
          type: "tool_search_tool_bm25_20251119",
          name: "tool_search_tool_bm25",
        },
      ],
    });

    expect(paramsWithBm25.betas).toBeDefined();
    expect(paramsWithBm25.betas).toContain("advanced-tool-use-2025-11-20");
  });

  test("without tool_search the beta is not added", () => {
    const getWeather = tool(
      async (input: { location: string }) => {
        return `Weather in ${input.location}`;
      },
      {
        name: "get_weather",
        description: "Get weather for a location.",
        schema: z.object({
          location: z.string(),
        }),
      }
    );

    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
    });

    const paramsWithoutToolSearch = model.invocationParams({
      tools: [getWeather],
    });

    expect(
      paramsWithoutToolSearch.betas === undefined ||
        !paramsWithoutToolSearch.betas.includes("advanced-tool-use-2025-11-20")
    ).toBe(true);
  });
});

describe("Mid-conversation tool change beta auto-append", () => {
  const BETA = "mid-conversation-tool-changes-2026-07-01";
  const toolRemoval = {
    type: "tool_removal",
    tool: { type: "tool_reference", name: "get_weather" },
  };
  const responseMessage = {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-4-5-20251001",
    content: [{ type: "text", text: "OK" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };

  function makeMockFetch() {
    return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      if (!body.stream) {
        return new Response(JSON.stringify(responseMessage), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const events = [
        {
          type: "message_start",
          message: { ...responseMessage, content: [], stop_reason: null },
        },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 1 },
        },
        { type: "message_stop" },
      ];
      return new Response(
        events
          .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
          .join(""),
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );
    });
  }

  function makeMockedModel(fields?: Partial<ChatAnthropicInput>) {
    const mockFetch = makeMockFetch();
    const model = new ChatAnthropic({
      model: "claude-haiku-4-5-20251001",
      apiKey: "testing",
      clientOptions: { fetch: mockFetch },
      maxRetries: 0,
      ...fields,
    });
    return { model, mockFetch };
  }

  function sentBetas(mockFetch: ReturnType<typeof makeMockFetch>) {
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0];
    const header = new Headers(init?.headers).get("anthropic-beta");
    return header ? header.split(",").map((beta) => beta.trim()) : [];
  }

  const entryPoints = {
    invoke: async (model: ChatAnthropic, messages: BaseMessage[]) => {
      await model.invoke(messages);
    },
    stream: async (model: ChatAnthropic, messages: BaseMessage[]) => {
      for await (const _chunk of await model.stream(messages)) {
        // drain
      }
    },
    streamEvents: async (model: ChatAnthropic, messages: BaseMessage[]) => {
      for await (const _event of model.streamEvents(messages)) {
        // drain
      }
    },
  };

  describe.each(Object.entries(entryPoints))("via %s", (_name, send) => {
    test("adds the beta when a system turn carries a tool-change block", async () => {
      const { model, mockFetch } = makeMockedModel();

      await send(model, [
        new HumanMessage("Review foo()"),
        new SystemMessage({
          content: [{ type: "non_standard", value: toolRemoval }],
        }),
      ]);

      expect(sentBetas(mockFetch)).toEqual([BETA]);
    });
  });

  test("adds the beta once when the caller already requested it", async () => {
    const { model, mockFetch } = makeMockedModel({ betas: [BETA] });

    await model.invoke([
      new HumanMessage("Review foo()"),
      new SystemMessage({ content: [toolRemoval] }),
    ]);

    expect(sentBetas(mockFetch)).toEqual([BETA]);
  });

  test("adds the beta for a tool-change block forwarded to the top-level system field", async () => {
    // Anthropic, not the converter, rejects this placement, and it needs the
    // beta to recognise the block when it does.
    const { model, mockFetch } = makeMockedModel();

    await model.invoke([
      new SystemMessage({ content: [toolRemoval] }),
      new HumanMessage("Review foo()"),
    ]);

    expect(sentBetas(mockFetch)).toEqual([BETA]);
  });

  test("omits the beta when no tool-change block is present", async () => {
    const { model, mockFetch } = makeMockedModel();

    await model.invoke([
      new SystemMessage("You are a code reviewer."),
      new HumanMessage("Review foo()"),
      new SystemMessage("Be concise."),
    ]);

    expect(sentBetas(mockFetch)).toEqual([]);
  });

  test("omits the beta when the tool-change block was dropped", async () => {
    // Only system content carries tool changes; on a human message the block
    // is dropped like any other unrecognized block, so it enables nothing.
    const { model, mockFetch } = makeMockedModel();

    await model.invoke([
      new HumanMessage({
        content: [{ type: "text", text: "Review foo()" }, toolRemoval],
      }),
    ]);

    expect(sentBetas(mockFetch)).toEqual([]);
  });

  describe("inline tool definitions", () => {
    const INLINE_TOOLS_BETA = "inline-tools-2026-09-15";
    const inlineDefinition = {
      type: "tool_addition",
      tool: {
        type: "tool_definition",
        definition: {
          name: "db_query",
          description:
            "Run a read-only SQL query against the analytics database.",
          input_schema: {
            type: "object",
            properties: { sql: { type: "string" } },
            required: ["sql"],
          },
        },
      },
    };

    test("sends the inline tools beta in place of the tool changes beta", async () => {
      // The inline tools beta also covers changes by reference, so the tool
      // changes beta is not sent alongside it.
      const { model, mockFetch } = makeMockedModel();

      await model.invoke([
        new HumanMessage("Review foo()"),
        new SystemMessage({ content: [toolRemoval] }),
        new AIMessage("Done."),
        new HumanMessage("How many orders shipped yesterday?"),
        new SystemMessage({
          content: [{ type: "non_standard", value: inlineDefinition }],
        }),
      ]);

      expect(sentBetas(mockFetch)).toEqual([INLINE_TOOLS_BETA]);
    });

    test("adds no tool changes beta when the caller already sent the inline tools beta", async () => {
      const { model, mockFetch } = makeMockedModel({
        betas: [INLINE_TOOLS_BETA],
      });

      await model.invoke([
        new HumanMessage("Review foo()"),
        new SystemMessage({ content: [toolRemoval] }),
      ]);

      expect(sentBetas(mockFetch)).toEqual([INLINE_TOOLS_BETA]);
    });
  });
});

describe("Streaming tool call consolidation (input_json_delta handling)", () => {
  test("AIMessage with input_json_delta blocks uses tool_calls for input when index is missing", async () => {
    // This test covers the bug where streaming leaves input_json_delta chunks in content
    // and the index property gets lost during checkpoint serialization.
    // The fix should use tool_calls as the source of truth for tool_use input.
    const messageHistory = [
      new HumanMessage("Use my_tool with prompt 'hello'"),
      new AIMessage({
        content: [
          { type: "text", text: "I'll use the tool..." },
          // Note: no index property (as can happen after checkpoint restoration)
          { type: "tool_use", id: "toolu_01Xyz", name: "my_tool", input: "" },
          // These input_json_delta blocks would have been created during streaming
          { type: "input_json_delta", index: 2, input: '{"prompt": "hel' },
          { type: "input_json_delta", index: 2, input: 'lo"}' },
        ],
        // tool_calls is correctly consolidated from tool_call_chunks
        tool_calls: [
          { id: "toolu_01Xyz", name: "my_tool", args: { prompt: "hello" } },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    // The AI message content should have 2 blocks: text and tool_use (no input_json_delta)
    expect(formattedMessages.messages[1].content).toHaveLength(2);

    const [textBlock, toolUseBlock] = formattedMessages.messages[1].content;
    expect(textBlock).toEqual({ type: "text", text: "I'll use the tool..." });
    expect(toolUseBlock).toEqual({
      type: "tool_use",
      id: "toolu_01Xyz",
      name: "my_tool",
      input: { prompt: "hello" }, // Input should come from tool_calls
    });
  });

  test("AIMessage with input_json_delta blocks falls back to index matching when tool_calls is empty", async () => {
    // This tests the fallback behavior when tool_calls is not available
    const messageHistory = [
      new HumanMessage("Use my_tool with prompt 'hello'"),
      new AIMessage({
        content: [
          { type: "text", text: "I'll use the tool..." },
          {
            type: "tool_use",
            id: "toolu_01Xyz",
            name: "my_tool",
            input: "",
            index: 2,
          },
          { type: "input_json_delta", index: 2, input: '{"prompt": "hel' },
          { type: "input_json_delta", index: 2, input: 'lo"}' },
        ],
        // No tool_calls - should fall back to index matching
        tool_calls: [],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[1].content).toHaveLength(2);

    const [textBlock, toolUseBlock] = formattedMessages.messages[1].content;
    expect(textBlock).toEqual({ type: "text", text: "I'll use the tool..." });
    expect(toolUseBlock).toEqual({
      type: "tool_use",
      id: "toolu_01Xyz",
      name: "my_tool",
      input: { prompt: "hello" }, // Input should be merged from input_json_delta blocks
    });
  });

  test("Multiple tool calls with input_json_delta blocks are correctly handled", async () => {
    const messageHistory = [
      new HumanMessage("Get weather and calculate"),
      new AIMessage({
        content: [
          { type: "text", text: "Let me help with both tasks" },
          {
            type: "tool_use",
            id: "toolu_weather",
            name: "get_weather",
            input: "",
          },
          { type: "input_json_delta", index: 1, input: '{"location": "SF' },
          { type: "input_json_delta", index: 1, input: '"}' },
          { type: "tool_use", id: "toolu_calc", name: "calculator", input: "" },
          { type: "input_json_delta", index: 2, input: '{"expr": "2+2' },
          { type: "input_json_delta", index: 2, input: '"}' },
        ],
        tool_calls: [
          {
            id: "toolu_weather",
            name: "get_weather",
            args: { location: "SF" },
          },
          { id: "toolu_calc", name: "calculator", args: { expr: "2+2" } },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    // Should have 3 blocks: text, 2 tool_use (no input_json_delta blocks)
    expect(formattedMessages.messages[1].content).toHaveLength(3);

    const [textBlock, weatherTool, calcTool] =
      formattedMessages.messages[1].content;
    expect(textBlock).toEqual({
      type: "text",
      text: "Let me help with both tasks",
    });
    expect(weatherTool).toEqual({
      type: "tool_use",
      id: "toolu_weather",
      name: "get_weather",
      input: { location: "SF" },
    });
    expect(calcTool).toEqual({
      type: "tool_use",
      id: "toolu_calc",
      name: "calculator",
      input: { expr: "2+2" },
    });
  });

  test("input_json_delta blocks are filtered out even when tool_use has object input", async () => {
    // Edge case: tool_use already has parsed object input but orphan input_json_delta blocks exist
    const messageHistory = [
      new HumanMessage("Do something"),
      new AIMessage({
        content: [
          { type: "text", text: "Working on it" },
          {
            type: "tool_use",
            id: "toolu_01",
            name: "my_tool",
            input: { prompt: "hello" }, // Already parsed object
          },
          // Orphan input_json_delta blocks (should be filtered out)
          { type: "input_json_delta", index: 1, input: '{"old": "data' },
          { type: "input_json_delta", index: 1, input: '"}' },
        ],
        tool_calls: [
          { id: "toolu_01", name: "my_tool", args: { prompt: "hello" } },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    // Should have 2 blocks: text and tool_use (input_json_delta filtered out)
    expect(formattedMessages.messages[1].content).toHaveLength(2);

    const [textBlock, toolUseBlock] = formattedMessages.messages[1].content;
    expect(textBlock).toEqual({ type: "text", text: "Working on it" });
    expect(toolUseBlock).toEqual({
      type: "tool_use",
      id: "toolu_01",
      name: "my_tool",
      input: { prompt: "hello" },
    });
  });

  test("streamed tool_use input is parsed from tool_calls, not left as a JSON string", async () => {
    // Regression test for #12458: with streaming, the `tool_use` block's
    // `input` used to stay the joined `input_json_delta` text, while
    // `tool_calls` already carried the parsed args.
    const eventList = [
      {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-haiku-4-5-20251001",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id: "toolu_1",
          name: "count",
          input: {},
        },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '{"value":' },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: "1}" },
      },
      { type: "content_block_stop", index: 0 },
      { type: "message_stop" },
    ];
    const mockFetch = vi.fn<
      (
        url: string | URL | Request,
        options?: RequestInit
      ) => Promise<Response>
    >();
    mockFetch.mockImplementation((_url, _options) =>
      Promise.resolve(
        new Response(
          eventList
            .map(
              (event) =>
                `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
            )
            .join(""),
          { headers: { "content-type": "text/event-stream" } }
        )
      )
    );
    const model = new ChatAnthropic({
      model: "claude-haiku-4-5-20251001",
      anthropicApiKey: "testing",
      streaming: true,
      maxRetries: 0,
      clientOptions: { fetch: mockFetch },
    }).bindTools([
      tool(() => "", {
        name: "count",
        description: "Record a count.",
        schema: z.object({ value: z.number() }),
      }),
    ]);

    const message = await model.invoke("Count to one.");
    expect(message.tool_calls).toEqual([
      { name: "count", args: { value: 1 }, id: "toolu_1", type: "tool_call" },
    ]);
    expect(message.content).toEqual([
      {
        index: 0,
        type: "tool_use",
        id: "toolu_1",
        name: "count",
        input: { value: 1 },
      },
    ]);
    expect(message.contentBlocks).toEqual([
      { type: "tool_call", id: "toolu_1", name: "count", args: { value: 1 } },
    ]);

    // A caller that merges the chunks itself gets the same contentBlocks.
    const chunks: AIMessageChunk[] = [];
    for await (const chunk of await model.stream("Count to one.")) {
      chunks.push(chunk);
    }
    const merged = chunks.reduce((left, right) => left.concat(right));
    expect(merged.contentBlocks).toEqual([
      { type: "tool_call", id: "toolu_1", name: "count", args: { value: 1 } },
    ]);
  });
});

describe("ContentBlock.Multimodal.Image format support", () => {
  test("handles new image format with URL", () => {
    const messageHistory = [
      new HumanMessage({
        contentBlocks: [
          {
            type: "image",
            url: "https://upload.wikimedia.org/wikipedia/commons/thumb/3/30/RedDisc.svg/24px-RedDisc.svg.png",
          },
          { type: "text", text: "Describe this image." },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(2);
    const [imageBlock, textBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "url",
        url: "https://upload.wikimedia.org/wikipedia/commons/thumb/3/30/RedDisc.svg/24px-RedDisc.svg.png",
      },
    });
    expect(textBlock).toEqual({
      type: "text",
      text: "Describe this image.",
    });
  });

  test("handles new image format with base64 data", () => {
    const base64Data =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

    const messageHistory = [
      new HumanMessage({
        contentBlocks: [
          {
            type: "image",
            data: base64Data,
            mimeType: "image/png",
          },
          { type: "text", text: "What is this?" },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(2);
    const [imageBlock, textBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "base64",
        media_type: "image/png",
        data: base64Data,
      },
    });
    expect(textBlock).toEqual({
      type: "text",
      text: "What is this?",
    });
  });

  test("handles new image format with fileId", () => {
    const messageHistory = [
      new HumanMessage({
        contentBlocks: [
          {
            type: "image",
            fileId: "file_abc123",
          },
          { type: "text", text: "Describe this image." },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(2);
    const [imageBlock, textBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "file",
        file_id: "file_abc123",
      },
    });
    expect(textBlock).toEqual({
      type: "text",
      text: "Describe this image.",
    });
  });

  test("handles new image format with Uint8Array data", () => {
    const binaryData = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]); // PNG header bytes
    const expectedBase64 = Buffer.from(binaryData).toString("base64");

    const messageHistory = [
      new HumanMessage({
        contentBlocks: [
          {
            type: "image",
            data: binaryData,
            mimeType: "image/png",
          },
          { type: "text", text: "What is this?" },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(2);
    const [imageBlock, textBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "base64",
        media_type: "image/png",
        data: expectedBase64,
      },
    });
    expect(textBlock).toEqual({
      type: "text",
      text: "What is this?",
    });
  });

  test("defaults to image/jpeg when mimeType is not provided", () => {
    const base64Data =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

    const messageHistory = [
      new HumanMessage({
        content: [
          {
            type: "image",
            data: base64Data,
            // mimeType intentionally omitted
          },
          { type: "text", text: "What is this?" },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(2);
    const [imageBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "base64",
        media_type: "image/jpeg",
        data: base64Data,
      },
    });
  });

  test("preserves cache_control on new image format", () => {
    const messageHistory = [
      new HumanMessage({
        contentBlocks: [
          {
            type: "image",
            url: "https://example.com/image.png",
            cache_control: { type: "ephemeral" },
          },
        ],
      }),
    ];

    const formattedMessages =
      _convertMessagesToAnthropicPayload(messageHistory);

    expect(formattedMessages.messages[0].content).toHaveLength(1);
    const [imageBlock] = formattedMessages.messages[0].content;

    expect(imageBlock).toEqual({
      type: "image",
      source: {
        type: "url",
        url: "https://example.com/image.png",
      },
      cache_control: { type: "ephemeral" },
    });
  });
});

test("invocationParams includes cache_control when provided in call options", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({
    cache_control: { type: "ephemeral" },
  });

  expect(params.cache_control).toEqual({ type: "ephemeral" });
});

test("invocationParams includes cache_control with 1h ttl", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({
    cache_control: { type: "ephemeral", ttl: "1h" },
  });

  expect(params.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
});

test("invocationParams does not include cache_control when not provided", () => {
  const model = new ChatAnthropic({
    modelName: "claude-haiku-4-5-20251001",
    temperature: 0,
    anthropicApiKey: "testing",
  });

  const params = model.invocationParams({});

  expect(params.cache_control).toBeUndefined();
});

describe("File ContentBlock handling", () => {
  test("converts file ContentBlock with URL to document block", () => {
    const message = new HumanMessage({
      content: [
        { type: "text", text: "Summarize this document" },
        {
          type: "file",
          url: "https://example.com/document.pdf",
          mimeType: "application/pdf",
        },
      ],
    });

    const payload = _convertMessagesToAnthropicPayload([message]);

    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].role).toBe("user");
    expect(Array.isArray(payload.messages[0].content)).toBe(true);

    const content = payload.messages[0].content;
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({
      type: "text",
      text: "Summarize this document",
    });
    expect(content[1]).toEqual({
      type: "document",
      source: {
        type: "url",
        url: "https://example.com/document.pdf",
      },
    });
  });

  test("converts file ContentBlock with base64 data to document block", () => {
    const base64Data = "JVBERi0xLjQKJeLjz9M=";
    const message = new HumanMessage({
      content: [
        { type: "text", text: "What's in this file?" },
        {
          type: "file",
          data: base64Data,
          mimeType: "application/pdf",
        },
      ],
    });

    const payload = _convertMessagesToAnthropicPayload([message]);

    expect(payload.messages).toHaveLength(1);
    const content = payload.messages[0].content as AnthropicContentBlockParam[];
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ type: "text", text: "What's in this file?" });
    expect(content[1]).toEqual({
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: base64Data,
      },
    });
  });

  test("converts file ContentBlock with Uint8Array data to document block", () => {
    const uint8Data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const message = new HumanMessage({
      content: [
        { type: "text", text: "Read this file" },
        {
          type: "file",
          data: uint8Data,
          mimeType: "application/pdf",
        },
      ],
    });

    const payload = _convertMessagesToAnthropicPayload([message]);

    expect(payload.messages).toHaveLength(1);
    const content = payload.messages[0].content as AnthropicContentBlockParam[];
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ type: "text", text: "Read this file" });
    if (content[1].type === "document" && content[1].source.type === "base64") {
      expect(content[1].type).toBe("document");
      expect(content[1].source.type).toBe("base64");
      expect(content[1].source.media_type).toBe("application/pdf");
      expect(content[1].source.data).toBeTruthy();
    } else {
      throw new Error("Expected document block with base64 source");
    }
  });

  test("converts file ContentBlock with fileId to document block", () => {
    const message = new HumanMessage({
      content: [
        { type: "text", text: "Analyze this file" },
        {
          type: "file",
          fileId: "file-abc123xyz",
          mimeType: "application/pdf",
        },
      ],
    });

    const payload = _convertMessagesToAnthropicPayload([message]);

    expect(payload.messages).toHaveLength(1);
    const content = payload.messages[0].content;
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ type: "text", text: "Analyze this file" });
    expect(content[1]).toEqual({
      type: "document",
      source: {
        type: "file",
        file_id: "file-abc123xyz",
      },
    });
  });

  test("preserves cache_control when converting file ContentBlock", () => {
    const message = new HumanMessage({
      content: [
        {
          type: "file",
          url: "https://example.com/doc.pdf",
          mimeType: "application/pdf",
          cache_control: { type: "ephemeral" },
        },
      ],
    });

    const payload = _convertMessagesToAnthropicPayload([message]);

    const content = payload.messages[0].content;
    expect(content[0]).toEqual({
      type: "document",
      source: {
        type: "url",
        url: "https://example.com/doc.pdf",
      },
      cache_control: { type: "ephemeral" },
    });
  });
});

describe("Opus 4.6", () => {
  describe("Adaptive thinking", () => {
    test("invocationParams accepts adaptive thinking type", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        temperature: 1,
        apiKey: "testing",
        thinking: { type: "adaptive" },
      });

      const params = model.invocationParams({});

      expect(params.thinking).toEqual({ type: "adaptive" });
    });

    test("adaptive thinking disables temperature/topK/topP like enabled thinking", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        thinking: { type: "adaptive" },
      });

      const params = model.invocationParams({});

      // When thinking is adaptive, temperature/top_k/top_p should not be set
      expect(params.temperature).toBeUndefined();
      expect(params.top_k).toBeUndefined();
      expect(params.top_p).toBeUndefined();
    });

    test("adaptive thinking throws on non-default temperature", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        temperature: 0.5,
        apiKey: "testing",
        thinking: { type: "adaptive" },
      });

      expect(() => model.invocationParams({})).toThrow(
        "temperature is not supported when thinking is enabled"
      );
    });

    test("default max_tokens for claude-opus-4-6 is 16384", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({});

      expect(params.max_tokens).toBe(16384);
    });
  });

  describe("Effort parameter (outputConfig)", () => {
    test("invocationParams passes outputConfig from constructor", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        outputConfig: { effort: "medium" },
      });

      const params = model.invocationParams({});

      expect(params.output_config).toEqual({ effort: "medium" });
    });

    test("invocationParams passes outputConfig from call options", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({
        outputConfig: { effort: "low" },
      });

      expect(params.output_config).toEqual({ effort: "low" });
    });

    test("call-option outputConfig overrides constructor outputConfig", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        outputConfig: { effort: "high" },
      });

      const params = model.invocationParams({
        outputConfig: { effort: "low" },
      });

      expect(params.output_config).toEqual({ effort: "low" });
    });

    test("effort max is accepted", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        outputConfig: { effort: "max" },
      });

      const params = model.invocationParams({});

      expect(params.output_config).toEqual({ effort: "max" });
    });

    test("output_config is undefined when not set", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({});

      expect(params.output_config).toBeUndefined();
    });
  });

  describe("outputFormat to outputConfig.format migration", () => {
    test("deprecated outputFormat on call options maps to output_config.format", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({
        outputFormat: {
          type: "json_schema",
          schema: { type: "object" },
        },
      });

      expect(params.output_config).toEqual({
        format: {
          type: "json_schema",
          schema: { type: "object" },
        },
      });
      // Should not have standalone output_format
      expect(params.output_format).toBeUndefined();
    });

    test("outputConfig.format takes precedence over deprecated outputFormat", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({
        outputConfig: {
          format: {
            type: "json_schema",
            schema: { type: "object", properties: { a: { type: "string" } } },
          },
        },
        outputFormat: {
          type: "json_schema",
          schema: { type: "object", properties: { b: { type: "number" } } },
        },
      });

      // outputConfig.format should take precedence
      expect(params.output_config?.format).toEqual({
        type: "json_schema",
        schema: { type: "object", properties: { a: { type: "string" } } },
      });
    });

    test("effort and format can be combined in outputConfig", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        outputConfig: { effort: "medium" },
      });

      const params = model.invocationParams({
        outputFormat: {
          type: "json_schema",
          schema: { type: "object" },
        },
      });

      expect(params.output_config).toEqual({
        effort: "medium",
        format: {
          type: "json_schema",
          schema: { type: "object" },
        },
      });
    });
  });

  describe("Data residency (inferenceGeo)", () => {
    test("invocationParams passes inferenceGeo from constructor", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        inferenceGeo: "us",
      });

      const params = model.invocationParams({});

      expect(params.inference_geo).toBe("us");
    });

    test("invocationParams passes inferenceGeo from call options", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({
        inferenceGeo: "us",
      });

      expect(params.inference_geo).toBe("us");
    });

    test("call-option inferenceGeo overrides constructor inferenceGeo", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        inferenceGeo: "eu",
      });

      const params = model.invocationParams({
        inferenceGeo: "us",
      });

      expect(params.inference_geo).toBe("us");
    });

    test("inferenceGeo is undefined when not set", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
      });

      const params = model.invocationParams({});

      expect(params.inference_geo).toBeUndefined();
    });
  });

  describe("Compaction API", () => {
    test("auto-adds compact beta header when compaction edit is present", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        contextManagement: {
          edits: [
            {
              type: "compact_20260112",
            },
          ],
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      });

      const params = model.invocationParams({});

      expect(params.betas).toContain("compact-2026-01-12");
    });

    test("does not add compact beta header when no compaction edits present", () => {
      const model = new ChatAnthropic({
        model: "claude-opus-4-6",
        apiKey: "testing",
        contextManagement: {
          edits: [
            {
              type: "clear_tool_uses_20250919",
              trigger: { type: "input_tokens", value: 10 },
              clear_at_least: { type: "input_tokens", value: 5 },
            },
          ],
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      });

      const params = model.invocationParams({});

      expect(
        params.betas === undefined ||
          !params.betas.includes("compact-2026-01-12")
      ).toBe(true);
    });

    test("Can properly format messages with compaction blocks", async () => {
      const messageHistory = [
        new AIMessage({
          content: [
            {
              type: "compaction",
              content:
                "Summary: The user asked about building a web scraper...",
            },
            {
              type: "text",
              text: "Based on our conversation so far, let me continue...",
            },
          ],
        }),
      ];

      const formattedMessages =
        _convertMessagesToAnthropicPayload(messageHistory);

      expect(formattedMessages.messages).toHaveLength(1);
      expect(formattedMessages.messages[0].role).toBe("assistant");
      expect(formattedMessages.messages[0].content).toHaveLength(2);

      const [compactionBlock, textBlock] =
        formattedMessages.messages[0].content;
      expect(compactionBlock).toEqual({
        type: "compaction",
        content: "Summary: The user asked about building a web scraper...",
      });
      expect(textBlock).toEqual({
        type: "text",
        text: "Based on our conversation so far, let me continue...",
      });
    });
  });
});

describe("Opus 4.7 and 5", () => {
  const adaptiveOnlyOpusModels = [
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
  ] as const;

  test.each(["claude-opus-4-7", "claude-opus-5"] as const)(
    "default max_tokens for %s is 16384",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
      });

      const params = model.invocationParams({});

      expect(params.max_tokens).toBe(16384);
    }
  );

  test("does not explicitly set thinking for claude-opus-5", () => {
    const model = new ChatAnthropic({
      model: "claude-opus-5",
      apiKey: "testing",
    });

    expect(model.invocationParams({}).thinking).toBeUndefined();
  });

  test.each(adaptiveOnlyOpusModels)(
    "rejects thinking.type=enabled for %s",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        thinking: { type: "enabled", budget_tokens: 2048 } as any,
      });

      expect(() => model.invocationParams({})).toThrow(
        `thinking.type="enabled" is not supported for ${modelName}; use thinking.type="adaptive" instead`
      );
    }
  );

  test.each(adaptiveOnlyOpusModels)(
    "rejects thinking.budget_tokens for %s",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        thinking: { type: "adaptive", budget_tokens: 2048 } as any,
      });

      expect(() => model.invocationParams({})).toThrow(
        `thinking.budget_tokens is not supported for ${modelName}; use outputConfig.effort instead`
      );
    }
  );

  test.each(adaptiveOnlyOpusModels)(
    "rejects non-default sampling params for %s",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        temperature: 0.1,
      });

      expect(() => model.invocationParams({})).toThrow(
        `temperature is not supported for ${modelName} when set to non-default values`
      );
    }
  );

  test.each(adaptiveOnlyOpusModels)(
    "does not include sampling params for %s even if set to defaults",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        temperature: 1,
        topP: 1,
      });

      const params = model.invocationParams({});

      expect(params.temperature).toBeUndefined();
      expect(params.top_p).toBeUndefined();
      expect(params.top_k).toBeUndefined();
    }
  );

  test.each(adaptiveOnlyOpusModels)(
    "passes thinking.display through for %s",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        thinking: { type: "adaptive", display: "summarized" } as any,
      });

      const params = model.invocationParams({});

      expect(params.thinking).toEqual({
        type: "adaptive",
        display: "summarized",
      });
    }
  );

  test("auto-adds task budget beta when outputConfig.task_budget is provided", () => {
    const model = new ChatAnthropic({
      model: "claude-opus-4-7",
      apiKey: "testing",
      outputConfig: {
        effort: "high",
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        task_budget: { type: "tokens", total: 128000 } as any,
      },
    });

    const params = model.invocationParams({});

    expect(params.betas).toContain("task-budgets-2026-03-13");
    expect(params.output_config).toEqual({
      effort: "high",
      task_budget: {
        type: "tokens",
        total: 128000,
      },
    });
  });

  test.each(["xhigh", "max"] as const)(
    "rejects disabled thinking with %s effort for claude-opus-5",
    (effort) => {
      const model = new ChatAnthropic({
        model: "claude-opus-5",
        apiKey: "testing",
        thinking: { type: "disabled" },
        outputConfig: { effort },
      });

      expect(() => model.invocationParams({})).toThrow(
        `thinking.type="disabled" is not supported for claude-opus-5 with outputConfig.effort="${effort}"; use thinking.type="adaptive" or omit thinking instead`
      );
    }
  );

  test("allows disabled thinking with high effort for claude-opus-5", () => {
    const model = new ChatAnthropic({
      model: "claude-opus-5",
      apiKey: "testing",
      thinking: { type: "disabled" },
      outputConfig: { effort: "high" },
    });

    expect(model.invocationParams({}).thinking).toEqual({ type: "disabled" });
  });
});

describe("Fable 5 and Mythos 5", () => {
  const modelNames = [
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-fable-5-2",
    "claude-mythos-5",
    "claude-mythos-5-2",
  ] as const;
  test.each(modelNames)("default max_tokens for %s is 16384", (modelName) => {
    const model = new ChatAnthropic({
      model: modelName,
      apiKey: "testing",
    });

    const params = model.invocationParams({});
    expect(params.max_tokens).toBe(16384);
  });

  test.each(modelNames)(
    "does not explicitly set thinking for %s",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
      });

      expect(model.invocationParams({}).thinking).toBeUndefined();
    }
  );

  test.each(modelNames)("handles disabled thinking for %s", (modelName) => {
    const model = new ChatAnthropic({
      model: modelName,
      apiKey: "testing",
      thinking: { type: "disabled" },
    });

    if (
      modelName.startsWith("claude-fable-") ||
      modelName.startsWith("claude-mythos-5-2")
    ) {
      expect(() => model.invocationParams({})).toThrow(
        `thinking.type="disabled" is not supported for ${modelName}; omit thinking to use adaptive thinking instead`
      );
    } else {
      expect(model.invocationParams({}).thinking).toEqual({ type: "disabled" });
    }
  });

  test("rejects disabled thinking from invocationKwargs for Fable 5.1", () => {
    const model = new ChatAnthropic({
      model: "claude-fable-5-1",
      apiKey: "testing",
      invocationKwargs: { thinking: { type: "disabled" } },
    });

    expect(() => model.invocationParams({})).toThrow(
      'thinking.type="disabled" is not supported for claude-fable-5-1; omit thinking to use adaptive thinking instead'
    );
  });

  test.each(modelNames)("rejects thinking.type=enabled for %s", (modelName) => {
    const model = new ChatAnthropic({
      model: modelName,
      apiKey: "testing",
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      thinking: { type: "enabled", budget_tokens: 2048 } as any,
    });

    expect(() => model.invocationParams({})).toThrow(
      `thinking.type="enabled" is not supported for ${modelName}; use thinking.type="adaptive" instead`
    );
  });

  test.each(modelNames)(
    "does not include sampling params for %s even if set to defaults",
    (modelName) => {
      const model = new ChatAnthropic({
        model: modelName,
        apiKey: "testing",
        temperature: 1,
        topP: 1,
      });

      const params = model.invocationParams({});

      expect(params.temperature).toBeUndefined();
      expect(params.top_p).toBeUndefined();
      expect(params.top_k).toBeUndefined();
    }
  );
});

describe("Sonnet 5", () => {
  test("default max_tokens for claude-sonnet-5 is 16384", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
    });

    const params = model.invocationParams({});
    expect(params.max_tokens).toBe(16384);
  });

  test("rejects thinking.type=enabled for claude-sonnet-5", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      thinking: { type: "enabled", budget_tokens: 2048 } as any,
    });

    expect(() => model.invocationParams({})).toThrow(
      `thinking.type="enabled" is not supported for claude-sonnet-5; use thinking.type="adaptive" instead`
    );
  });

  test("rejects thinking.budget_tokens for claude-sonnet-5", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      thinking: { type: "adaptive", budget_tokens: 2048 } as any,
    });

    expect(() => model.invocationParams({})).toThrow(
      `thinking.budget_tokens is not supported for claude-sonnet-5; use outputConfig.effort instead`
    );
  });

  test("rejects non-default sampling params for claude-sonnet-5", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
      temperature: 0.1,
    });

    expect(() => model.invocationParams({})).toThrow(
      `temperature is not supported for claude-sonnet-5 when set to non-default values`
    );
  });

  test("does not include sampling params for claude-sonnet-5 even if set to defaults", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
      temperature: 1,
      topP: 1,
    });

    const params = model.invocationParams({});

    expect(params.temperature).toBeUndefined();
    expect(params.top_p).toBeUndefined();
    expect(params.top_k).toBeUndefined();
  });

  test("allows disabled thinking for claude-sonnet-5", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "testing",
      thinking: { type: "disabled" },
    });

    expect(model.invocationParams({}).thinking).toEqual({ type: "disabled" });
  });
});

describe("withStructuredOutput - StandardSchema", () => {
  function makeSerializableSchema() {
    return {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => {
          const v = value as Record<string, unknown>;
          if (
            v &&
            typeof v === "object" &&
            "alerts" in v &&
            Array.isArray(v.alerts)
          ) {
            return {
              value: v as {
                alerts: Array<{ description: string; severity: string }>;
              },
            };
          }
          return {
            issues: [{ message: "Expected object with alerts array" }],
          };
        },
        jsonSchema: {
          input: () => ({
            type: "object" as const,
            properties: {
              alerts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    description: { type: "string" },
                    severity: {
                      type: "string",
                      enum: ["HIGH", "MEDIUM", "LOW"],
                    },
                  },
                  required: ["description", "severity"],
                },
              },
            },
            required: ["alerts"],
            description: "Important security alerts",
          }),
          output: () => ({ type: "object" as const, properties: {} }),
        },
      },
    };
  }

  test("functionCalling with valid output parses correctly", async () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      temperature: 0,
      anthropicApiKey: "testing",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(
        new AIMessage({
          content: [
            {
              type: "tool_use",
              id: "notreal",
              name: "extract",
              input: { alerts: [{ description: "test", severity: "LOW" }] },
            },
          ],
        })
      );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      name: "extract",
    });

    const result = await structured.invoke("test input");
    expect(result).toEqual({
      alerts: [{ description: "test", severity: "LOW" }],
    });
  });

  test("functionCalling with invalid output throws OutputParserException", async () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      temperature: 0,
      anthropicApiKey: "testing",
    });
    vi.spyOn(model, "invoke").mockResolvedValue(
      new AIMessageChunk({
        content: [
          {
            type: "tool_use",
            id: "notreal",
            name: "extract",
            input: "Incorrect string tool call input",
          },
        ],
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      name: "extract",
    });

    await expect(async () => {
      await structured.invoke("test input");
    }).rejects.toThrow(OutputParserException);
  });

  test("functionCalling with custom name", async () => {
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      temperature: 0,
      anthropicApiKey: "testing",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(
        new AIMessage({
          content: [
            {
              type: "tool_use",
              id: "notreal",
              name: "SecurityAlerts",
              input: { alerts: [{ description: "breach", severity: "HIGH" }] },
            },
          ],
        })
      );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      name: "SecurityAlerts",
    });

    const result = await structured.invoke("test input");
    expect(result).toEqual({
      alerts: [{ description: "breach", severity: "HIGH" }],
    });
  });

  test("functionCalling with includeRaw returns raw and parsed", async () => {
    const mockResponse = new AIMessage({
      content: [
        {
          type: "tool_use",
          id: "notreal",
          name: "extract",
          input: { alerts: [{ description: "test", severity: "MEDIUM" }] },
        },
      ],
    });
    const model = new ChatAnthropic({
      modelName: "claude-haiku-4-5-20251001",
      temperature: 0,
      anthropicApiKey: "testing",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(mockResponse);

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      name: "extract",
      includeRaw: true,
    });

    const result = await structured.invoke("test input");
    expect(result).toHaveProperty("raw");
    expect(result).toHaveProperty("parsed");
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect((result as any).parsed).toEqual({
      alerts: [{ description: "test", severity: "MEDIUM" }],
    });
  });
});

describe("profile mid-conversation support", () => {
  test.each([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-mythos-5",
  ])("%s supports mid-conversation system messages and tools", (model) => {
    const chatModel = new ChatAnthropic({ model, apiKey: "test" });
    expect(chatModel.profile.midConversationSystemMessages).toBe(true);
    expect(chatModel.profile.midConversationTools).toBe(true);
  });

  test("claude-sonnet-5 supports system messages but not tools", () => {
    const chatModel = new ChatAnthropic({
      model: "claude-sonnet-5",
      apiKey: "test",
    });
    expect(chatModel.profile.midConversationSystemMessages).toBe(true);
    expect(chatModel.profile.midConversationTools).toBe(false);
  });

  test("older models leave the capability unset", () => {
    const chatModel = new ChatAnthropic({
      model: "claude-sonnet-4-6",
      apiKey: "test",
    });
    expect(chatModel.profile.midConversationSystemMessages).toBeUndefined();
    expect(chatModel.profile.midConversationTools).toBeUndefined();
  });
});

test.each(["claude-fable-5-2", "claude-mythos-5-2"])(
  "%s supports native output, profiles, and the computer toolset",
  (model) => {
    const llm = new ChatAnthropic({ model, apiKey: "testing" });
    expect(llm.profile).toMatchObject({
      maxInputTokens: 1000000,
      maxOutputTokens: 128000,
      structuredOutput: true,
      midConversationSystemMessages: true,
      midConversationTools: true,
    });
    const bind = vi.spyOn(llm, "withConfig");
    llm.withStructuredOutput(z.object({ answer: z.string() }));
    expect(bind.mock.calls[0][0]).not.toHaveProperty("tool_choice");
    bind.mockClear();
    llm.withStructuredOutput(
      {
        type: "object",
        properties: { answer: { const: "yes" } },
        required: ["answer"],
      },
      { method: "jsonSchema" }
    );
    expect(bind.mock.calls[0][0]).toMatchObject({
      outputConfig: {
        format: { schema: { properties: { answer: { const: "yes" } } } },
      },
    });
    bind.mockClear();
    const toolset = { type: "computer_toolset_20260801" };
    llm.bindTools([toolset]);
    expect(bind.mock.calls[0][0]).toMatchObject({ tools: [toolset] });
  }
);

describe("Opus and Sonnet 5.5 and 5.6", () => {
  test("ChatAnthropic defaults to claude-sonnet-4-6", () => {
    const llm = new ChatAnthropic({ apiKey: "testing" });
    expect(llm.model).toBe("claude-sonnet-4-6");
    const params = llm.invocationParams({});
    expect(params.model).toBe("claude-sonnet-4-6");
    expect(params.thinking).toBeUndefined();
    expect(params.temperature).toBeUndefined();
  });

  test.each([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-opus-5-6",
    "claude-sonnet-5-6",
  ])("withStructuredOutput does not force a tool call for %s", (model) => {
    const llm = new ChatAnthropic({ model, apiKey: "testing" });
    const bind = vi.spyOn(llm, "withConfig");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    llm.withStructuredOutput(z.object({ answer: z.string() }));
    expect(bind.mock.calls[0][0]).not.toHaveProperty("tool_choice");
    warn.mockRestore();
  });

  test.each([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-opus-5-6",
    "claude-sonnet-5-6",
  ])("rejects explicitly disabled thinking for %s", (model) => {
    const llm = new ChatAnthropic({
      model,
      apiKey: "testing",
      thinking: { type: "disabled" },
    });
    expect(() => llm.invocationParams({})).toThrow(
      `thinking.type="disabled" is not supported for ${model}; omit thinking to use adaptive thinking instead`
    );
  });

  test.each(["claude-opus-5-6", "claude-sonnet-5-6"])(
    "rejects disabled thinking for %s at low effort",
    (model) => {
      const llm = new ChatAnthropic({
        model,
        apiKey: "testing",
        thinking: { type: "disabled" },
        outputConfig: { effort: "low" },
      });
      expect(() => llm.invocationParams({})).toThrow(
        `thinking.type="disabled" is not supported for ${model}`
      );
    }
  );

  test.each(["claude-opus-5-6", "claude-sonnet-5-6"])(
    "%s has a profile without forced tool choice",
    (model) => {
      const llm = new ChatAnthropic({ model, apiKey: "testing" });
      expect(llm.profile).toMatchObject({
        maxInputTokens: 1000000,
        maxOutputTokens: 128000,
        structuredOutput: true,
        toolChoice: false,
        midConversationSystemMessages: true,
        midConversationTools: true,
      });
    }
  );
});

describe("per-call maxTokens", () => {
  function makeMockedModel(fields: Partial<ChatAnthropicInput> = {}) {
    const mockFetch = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-5-20250929",
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    const model = new ChatAnthropic({
      model: "claude-sonnet-4-5-20250929",
      anthropicApiKey: "testing",
      clientOptions: { fetch: mockFetch },
      maxRetries: 0,
      ...fields,
    });
    return { model, mockFetch };
  }

  function sentMaxTokens(mockFetch: ReturnType<typeof vi.fn>): unknown {
    const [, init] = mockFetch.mock.calls[0];
    return JSON.parse(init.body as string).max_tokens;
  }

  test("sends the model's maxTokens when no call sets one", async () => {
    const { model, mockFetch } = makeMockedModel({ maxTokens: 1000 });
    await model.invoke("hi");
    expect(sentMaxTokens(mockFetch)).toBe(1000);
  });

  test("sends the model default when neither the model nor the call sets one", async () => {
    const { model, mockFetch } = makeMockedModel();
    await model.invoke("hi");
    expect(sentMaxTokens(mockFetch)).toBe(model.maxTokens);
  });

  test("sends the maxTokens passed to invoke", async () => {
    const { model, mockFetch } = makeMockedModel({ maxTokens: 1000 });
    await model.invoke("hi", { maxTokens: 100 });
    expect(sentMaxTokens(mockFetch)).toBe(100);
  });

  test("sends the maxTokens bound with withConfig", async () => {
    const { model, mockFetch } = makeMockedModel({ maxTokens: 1000 });
    await model.withConfig({ maxTokens: 200 }).invoke("hi");
    expect(sentMaxTokens(mockFetch)).toBe(200);
  });

  test("sends the maxTokens bound with bindTools", async () => {
    const { model, mockFetch } = makeMockedModel({ maxTokens: 1000 });
    const weather = tool(async () => "sunny", {
      name: "get_weather",
      description: "Get the weather",
      schema: z.object({ city: z.string() }),
    });
    await model.bindTools([weather], { maxTokens: 300 }).invoke("hi");
    expect(sentMaxTokens(mockFetch)).toBe(300);
  });

  test("streams with the maxTokens passed to the call", async () => {
    const { model, mockFetch } = makeMockedModel({ maxTokens: 1000 });
    mockFetch.mockImplementation(
      async () =>
        new Response(
          [
            `event: message_start\ndata: ${JSON.stringify({
              type: "message_start",
              message: {
                id: "msg_test",
                type: "message",
                role: "assistant",
                model: "claude-sonnet-4-5-20250929",
                content: [],
                stop_reason: null,
                stop_sequence: null,
                usage: { input_tokens: 1, output_tokens: 1 },
              },
            })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({
              type: "message_delta",
              delta: { stop_reason: "end_turn", stop_sequence: null },
              usage: { output_tokens: 1 },
            })}\n\n`,
            `event: message_stop\ndata: ${JSON.stringify({
              type: "message_stop",
            })}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } }
        )
    );
    for await (const _ of await model.stream("hi", { maxTokens: 400 })) {
      // drain the stream
    }
    expect(sentMaxTokens(mockFetch)).toBe(400);
  });

  test("reports the per-call maxTokens to LangSmith", () => {
    const { model } = makeMockedModel({ maxTokens: 1000 });
    expect(model.getLsParams({ maxTokens: 500 }).ls_max_tokens).toBe(500);
  });
});
