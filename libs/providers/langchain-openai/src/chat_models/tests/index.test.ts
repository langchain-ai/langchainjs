/* oxlint-disable @typescript-eslint/no-explicit-any */
import { it, test, expect, describe, beforeAll, afterAll, vi } from "vitest";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import { load } from "@langchain/core/load";
import { tool } from "@langchain/core/tools";
import { OutputParserException } from "@langchain/core/output_parsers";
import { ChatOpenAI, type ChatOpenAICallOptions } from "../index.js";
import type { BaseChatOpenAIFields } from "../base.js";
import { ChatOpenAICompletions } from "../completions.js";
import { ChatOpenAIResponses } from "../responses.js";
import { _convertOpenAIResponsesUsageToLangChainUsage } from "../../utils/output.js";
import {
  isReasoningModel,
  _modelPrefersResponsesAPI,
} from "../../utils/misc.js";
import { NewTokenIndices } from "@langchain/core/callbacks/base";
import PROFILES from "../profiles.js";

const chatOpenAIApis = [
  {
    api: "completions",
    make: (fields: BaseChatOpenAIFields) => new ChatOpenAICompletions(fields),
  },
  {
    api: "responses",
    make: (fields: BaseChatOpenAIFields) => new ChatOpenAIResponses(fields),
  },
];

describe("ChatOpenAI", () => {
  describe("should initialize with correct values", () => {
    it("forwards and overrides prompt cache options", () => {
      const chat = new ChatOpenAI({
        model: "gpt-5.6",
        promptCacheOptions: { mode: "explicit", ttl: "30m" },
      });

      expect(chat.invocationParams().prompt_cache_options).toEqual({
        mode: "explicit",
        ttl: "30m",
      });
      expect(
        chat.invocationParams({
          promptCacheOptions: { mode: "implicit" },
        }).prompt_cache_options
      ).toEqual({ mode: "implicit" });
    });

    it.each(chatOpenAIApis)(
      "gives prompt cache options call > modelKwargs > field precedence ($api)",
      ({ make }) => {
        const kwargsOnly = make({
          model: "gpt-5.6-sol",
          apiKey: "test",
          modelKwargs: { prompt_cache_options: { mode: "implicit" } },
        });
        expect(kwargsOnly.invocationParams().prompt_cache_options).toEqual({
          mode: "implicit",
        });
        expect(
          kwargsOnly.invocationParams({
            promptCacheOptions: { mode: "explicit" },
          }).prompt_cache_options
        ).toEqual({ mode: "explicit" });

        const withField = make({
          model: "gpt-5.6-sol",
          apiKey: "test",
          promptCacheOptions: { mode: "explicit" },
          modelKwargs: { prompt_cache_options: { mode: "implicit" } },
        });
        expect(withField.invocationParams().prompt_cache_options).toEqual({
          mode: "implicit",
        });
      }
    );

    it.each(chatOpenAIApis)(
      "gives prompt cache key and retention call > modelKwargs > field precedence ($api)",
      ({ make }) => {
        const kwargsOnly = make({
          model: "gpt-4o-mini",
          apiKey: "test",
          modelKwargs: {
            prompt_cache_key: "kwargs-key",
            prompt_cache_retention: "24h",
          },
        });
        expect(kwargsOnly.invocationParams()).toMatchObject({
          prompt_cache_key: "kwargs-key",
          prompt_cache_retention: "24h",
        });
        expect(
          kwargsOnly.invocationParams({
            promptCacheKey: "call-key",
            promptCacheRetention: "in-memory",
          })
        ).toMatchObject({
          prompt_cache_key: "call-key",
          prompt_cache_retention: "in_memory",
        });

        const withField = make({
          model: "gpt-4o-mini",
          apiKey: "test",
          promptCacheKey: "field-key",
          promptCacheRetention: "in-memory",
          modelKwargs: {
            prompt_cache_key: "kwargs-key",
            prompt_cache_retention: "24h",
          },
        });
        expect(withField.invocationParams()).toMatchObject({
          prompt_cache_key: "kwargs-key",
          prompt_cache_retention: "24h",
        });
      }
    );

    it.each(chatOpenAIApis)(
      "sends the legacy in-memory retention as in_memory ($api)",
      ({ make }) => {
        const model = make({
          model: "gpt-4o-mini",
          apiKey: "test",
          promptCacheRetention: "in-memory",
        });
        expect(model.invocationParams().prompt_cache_retention).toBe(
          "in_memory"
        );
        expect(
          model.invocationParams({ promptCacheRetention: "in-memory" })
            .prompt_cache_retention
        ).toBe("in_memory");
      }
    );

    it("supports string model shorthand", () => {
      const chat = new ChatOpenAI("gpt-4o-mini", { temperature: 0.2 });
      expect(chat.model).toBe("gpt-4o-mini");
      expect(chat.temperature).toBe(0.2);
    });

    it("uses LangSmith Gateway environment configuration", () => {
      vi.stubEnv("LANGSMITH_GATEWAY", "true");
      vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
      vi.stubEnv("OPENAI_API_BASE", "");
      vi.stubEnv("OPENAI_BASE_URL", "");
      vi.stubEnv("OPENAI_API_KEY", "provider-key");
      try {
        const chat = new ChatOpenAI({ model: "gpt-4o-mini" });

        expect(chat.apiKey).toBe("gateway-key");
        expect(chat.clientConfig.baseURL).toBe(
          "https://gateway.smith.langchain.com/openai/v1"
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("prefers an explicit API key over the Gateway key", () => {
      vi.stubEnv("LANGSMITH_GATEWAY", "true");
      vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
      vi.stubEnv("OPENAI_API_BASE", "");
      vi.stubEnv("OPENAI_BASE_URL", "");
      vi.stubEnv("OPENAI_API_KEY", "provider-key");
      try {
        const chat = new ChatOpenAI({
          model: "gpt-4o-mini",
          apiKey: "explicit-key",
        });

        expect(chat.apiKey).toBe("explicit-key");
        expect(chat.clientConfig.baseURL).toBe(
          "https://gateway.smith.langchain.com/openai/v1"
        );
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("prefers the OpenAI base URL environment configuration", () => {
      vi.stubEnv("LANGSMITH_GATEWAY", "true");
      vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
      vi.stubEnv("OPENAI_API_BASE", "");
      vi.stubEnv("OPENAI_BASE_URL", "https://openai.example.com/v1");
      vi.stubEnv("OPENAI_API_KEY", "provider-key");
      try {
        const chat = new ChatOpenAI({ model: "gpt-4o-mini" });

        expect(chat.apiKey).toBe("provider-key");
        expect(chat.clientConfig.baseURL).toBe("https://openai.example.com/v1");
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("should handle disableStreaming and streaming properties", () => {
      let chat = new ChatOpenAI({
        model: "gpt-4o-mini",
      });
      expect(chat.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      chat = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: undefined,
      } as any);
      expect(chat.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      chat = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: false,
      });
      expect(chat.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      chat = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: true,
      });
      expect(chat.disableStreaming).toBe(true);
      expect(chat.streaming).toBe(false);
      const chatWithNull = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: null,
      } as any);
      expect(chatWithNull.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      const chatWithZero = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: 0,
      } as any);
      expect(chatWithZero.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      const chatWithEmptyString = new ChatOpenAI({
        model: "gpt-4o-mini",
        disableStreaming: "",
      } as any);
      expect(chatWithEmptyString.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(false);
      chat = new ChatOpenAI({
        model: "gpt-4o-mini",
        streaming: true,
        disableStreaming: true,
      });
      expect(chat.disableStreaming).toBe(true);
      expect(chat.streaming).toBe(false);
      chat = new ChatOpenAI({
        model: "gpt-4o-mini",
        streaming: true,
        disableStreaming: false,
      });
      expect(chat.disableStreaming).toBe(false);
      expect(chat.streaming).toBe(true);
    });
  });

  describe("strict tool calling", () => {
    const searchSchema = z4.object({
      query: z4.string(),
      limit: z4.number().default(10),
    });

    const search = tool(({ query }) => query, {
      name: "search",
      schema: searchSchema,
    });

    it.each([false, true])(
      "accepts omitted defaults without leaking an override into the next call (Responses: %s)",
      (useResponsesApi) => {
        const model = new ChatOpenAI({ model: "gpt-4o", useResponsesApi });
        const bound = model.bindTools([
          search,
          convertToOpenAITool(search),
        ]) as ChatOpenAI;
        const input = { parameters: { required: ["query"] } };
        const expected = useResponsesApi
          ? { ...input, strict: null }
          : { function: input };
        const before = bound.invocationParams().tools;
        expect(before).toMatchObject([expected, expected]);
        bound.invocationParams({ strict: true });
        expect(bound.invocationParams().tools).toMatchObject([
          expected,
          expected,
        ]);
        if (!useResponsesApi) {
          expect(bound.invocationParams().tools?.[0]).not.toHaveProperty(
            "function.strict"
          );
        }
      }
    );

    it("keeps Zod 4 defaults required when the response format forces strict tools", () => {
      const model = new ChatOpenAI({ model: "gpt-4o" });
      const bound = model.bindTools([search], {
        response_format: {
          type: "json_schema",
          json_schema: { name: "results", schema: searchSchema },
        },
      }) as ChatOpenAI;
      const params = bound.invocationParams();
      const schema = {
        required: ["query", "limit"],
        additionalProperties: false,
      };
      expect(params).toMatchObject({
        tools: [{ function: { strict: true, parameters: schema } }],
        response_format: { json_schema: { strict: true, schema } },
      });
    });

    it.each(["functionCalling", "jsonSchema"] as const)(
      "keeps wrapped objects closed in non-strict %s input",
      (method) => {
        const model = new ChatOpenAICompletions({ model: "gpt-4o" });
        const configure = vi.spyOn(model, "withConfig");
        const schema = z4.object({
          payload: searchSchema.optional(),
          value: z4
            .string()
            .transform((s) => s.toUpperCase())
            .default("ok"),
        });
        model.withStructuredOutput(schema, { method, strict: false });
        const [options] = configure.mock.calls[0];
        const params = model.invocationParams(options);
        const input = {
          properties: {
            payload: { additionalProperties: false, required: ["query"] },
            value: { type: "string" },
          },
        };
        expect(options).toMatchObject({
          ls_structured_output_format: { schema: input },
        });
        expect(params).toMatchObject(
          method === "jsonSchema"
            ? { response_format: { json_schema: { schema: input } } }
            : { tools: [{ function: { parameters: input } }] }
        );
        expect(params).not.toHaveProperty(
          method === "jsonSchema"
            ? "response_format.json_schema.schema.required"
            : "tools.0.function.parameters.required"
        );
      }
    );

    it.each([false, true])(
      "respects strict overrides after binding Zod 4 defaults (Responses: %s)",
      (useResponsesApi) => {
        const model = new ChatOpenAI({ model: "gpt-4o", useResponsesApi });
        for (const strict of [true, false]) {
          const converted = convertToOpenAITool(search, { strict });
          const required = strict ? ["query", "limit"] : ["query"];
          const fn = { strict, parameters: { required } };
          const expected = useResponsesApi ? fn : { function: fn };
          expect(
            model.invocationParams({ tools: [converted] }).tools
          ).toMatchObject([expected]);
          const bound = model.bindTools([search, converted], {
            strict: !strict,
          }) as ChatOpenAI;
          expect(bound.invocationParams({ strict }).tools).toMatchObject([
            expected,
            expected,
          ]);
        }
      }
    );

    it("reports invalid parsed Responses data once as an output parsing error", async () => {
      const check = vi.fn(async () => false);
      const text = JSON.stringify({ query: "example" });
      const model = new ChatOpenAI({
        model: "gpt-4o",
        apiKey: "test-key",
        useResponsesApi: true,
        configuration: {
          fetch: async () =>
            Response.json({
              output: [
                {
                  type: "message",
                  content: [{ type: "output_text", text, annotations: [] }],
                },
              ],
            }),
        },
      });
      const result = model.withStructuredOutput(searchSchema.refine(check), {
        method: "jsonSchema",
        strict: false,
      });
      await expect(result.invoke("search")).rejects.toBeInstanceOf(
        OutputParserException
      );
      expect(check).toHaveBeenCalledOnce();
    });

    it.each([false, true])(
      "applies omitted defaults without treating a JSON string as a Markdown block (Responses: %s)",
      async (useResponsesApi) => {
        const query = "show ```json {}```";
        const text = JSON.stringify({ query });
        const message = { role: "assistant", content: text };
        const output = [
          {
            type: "message",
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ];
        const fetch = vi.fn<typeof globalThis.fetch>(async () =>
          Response.json(
            useResponsesApi
              ? { output }
              : { choices: [{ message, index: 0, finish_reason: "stop" }] }
          )
        );
        const model = new ChatOpenAI({
          model: "gpt-4o",
          apiKey: "test-key",
          useResponsesApi,
          maxRetries: 0,
          configuration: { fetch },
        });
        const bound = model.bindTools([search], {
          strict: false,
        }) as ChatOpenAI;
        const structured = bound.withStructuredOutput(searchSchema, {
          method: "jsonSchema",
          strict: false,
        });
        const result = await structured.invoke("hi");
        const body = JSON.parse(fetch.mock.calls[0][1]?.body as string);
        expect(
          body.response_format?.json_schema ?? body.text.format
        ).toMatchObject({
          strict: false,
          schema: { required: ["query"] },
        });
        expect(result).toEqual({ query, limit: 10 });
      }
    );

    it.each([false, true])(
      "sends the final strict setting for structured tools (Responses: %s)",
      async (useResponsesApi) => {
        const fetch = vi.fn<typeof globalThis.fetch>(
          async () => new Response(null, { status: 400 })
        );
        const model = new ChatOpenAI({
          model: "gpt-4o",
          apiKey: "test-key",
          useResponsesApi,
          maxRetries: 0,
          configuration: { fetch },
        });
        for (const strict of [true, false]) {
          const structured = model.withStructuredOutput(searchSchema, {
            method: "functionCalling",
            strict: !strict,
          });
          const options: ChatOpenAICallOptions = { strict };
          await expect(structured.invoke("hi", options)).rejects.toThrow();
          const [tool] = JSON.parse(
            fetch.mock.lastCall?.[1]?.body as string
          ).tools;
          expect(tool.function ?? tool).toMatchObject({
            strict,
            parameters: {
              required: strict ? ["query", "limit"] : ["query"],
              additionalProperties: false,
            },
          });
        }
      }
    );

    it.each([
      { strict: true, required: ["query", "limit"] },
      { strict: undefined, required: ["query", "limit"] },
      { strict: false, required: ["query"] },
    ])(
      "uses the effective strict setting for Zod 4 defaults in function calling output (strict: $strict)",
      ({ strict, required }) => {
        const model = new ChatOpenAICompletions({
          model: "gpt-4o",
          supportsStrictToolCalling: true,
        });
        const withConfig = vi.spyOn(model, "withConfig");
        model.withStructuredOutput(searchSchema, {
          method: "functionCalling",
          strict,
        });
        expect(withConfig.mock.calls[0][0]).toMatchObject({
          tools: [{ function: { parameters: { required } } }],
        });
      }
    );

    const weatherTool = {
      type: "function" as const,
      function: {
        name: "get_current_weather",
        description: "Get the current weather in a location",
        parameters: toJsonSchema(
          z.object({
            location: z
              .string()
              .describe("The location to get the weather for"),
          })
        ),
      },
    };

    // Store the original value of LANGCHAIN_TRACING_V2
    let oldLangChainTracingValue: string | undefined;
    // Before all tests, save the current LANGCHAIN_TRACING_V2 value
    beforeAll(() => {
      oldLangChainTracingValue = process.env.LANGCHAIN_TRACING_V2;
    });
    // After all tests, restore the original LANGCHAIN_TRACING_V2 value
    afterAll(() => {
      if (oldLangChainTracingValue !== undefined) {
        process.env.LANGCHAIN_TRACING_V2 = oldLangChainTracingValue;
      } else {
        // If it was undefined, remove the environment variable
        delete process.env.LANGCHAIN_TRACING_V2;
      }
    });

    it("Can accept strict as a call arg via .bindTools", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Store the request details for later inspection
        mockFetch.mock.calls.push([url, options]);

        // Return a mock response
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const modelWithTools = model.bindTools([weatherTool], { strict: true });

      // This will fail since we're not returning a valid response in our mocked fetch function.
      await expect(
        modelWithTools.invoke("What's the weather like?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        expect(JSON.parse(options.body).tools[0].function).toHaveProperty(
          "strict",
          true
        );
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("Can accept strict as a call arg via .withConfig", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Store the request details for later inspection
        mockFetch.mock.calls.push([url, options]);

        // Return a mock response
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const modelWithTools = model.withConfig({
        tools: [weatherTool],
        strict: true,
      });

      // This will fail since we're not returning a valid response in our mocked fetch function.
      await expect(
        modelWithTools.invoke("What's the weather like?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        expect(JSON.parse(options.body).tools[0].function).toHaveProperty(
          "strict",
          true
        );
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("Strict is false if supportsStrictToolCalling is false", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Store the request details for later inspection
        mockFetch.mock.calls.push([url, options]);

        // Return a mock response
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
        supportsStrictToolCalling: false,
      });

      // Do NOT pass `strict` here since we're checking that it's set to true by default
      const modelWithTools = model.bindTools([weatherTool]);

      // This will fail since we're not returning a valid response in our mocked fetch function.
      await expect(
        modelWithTools.invoke("What's the weather like?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        expect(JSON.parse(options.body).tools[0].function).toHaveProperty(
          "strict",
          false
        );
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("Strict is set to true if passed in .withStructuredOutput", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Store the request details for later inspection
        mockFetch.mock.calls.push([url, options]);

        // Return a mock response
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "doesnt-start-with-gpt-4",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
        supportsStrictToolCalling: true,
      });

      const modelWithTools = model.withStructuredOutput(
        z.object({
          location: z.string().describe("The location to get the weather for"),
        }),
        {
          strict: true,
          method: "functionCalling",
        }
      );

      // This will fail since we're not returning a valid response in our mocked fetch function.
      await expect(
        modelWithTools.invoke("What's the weather like?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        expect(body.tools[0].function).toHaveProperty("strict", true);
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("Strict is NOT passed to OpenAI if NOT passed in .withStructuredOutput", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Store the request details for later inspection
        mockFetch.mock.calls.push([url, options]);

        // Return a mock response
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "doesnt-start-with-gpt-4",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const modelWithTools = model.withStructuredOutput(
        z.object({
          location: z.string().describe("The location to get the weather for"),
        }),
        { method: "functionCalling" }
      );

      // This will fail since we're not returning a valid response in our mocked fetch function.
      await expect(
        modelWithTools.invoke("What's the weather like?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        expect(body.tools[0].function).not.toHaveProperty("strict");
      } else {
        throw new Error("Body not found in request.");
      }
    });
  });

  test("Test OpenAI serialization doesn't pass along extra params", async () => {
    const chat = new ChatOpenAI({
      apiKey: "test-key",
      model: "o3-mini",
      somethingUnexpected: true,
    } as any);
    expect(JSON.stringify(chat)).toEqual(
      `{"lc":1,"type":"constructor","id":["langchain","chat_models","openai","ChatOpenAI"],"kwargs":{"openai_api_key":{"lc":1,"type":"secret","id":["OPENAI_API_KEY"]},"model":"o3-mini"}}`
    );

    const loadedChat = await load<ChatOpenAI>(JSON.stringify(chat), {
      secretsMap: { OPENAI_API_KEY: "test-key" },
      importMap: { chat_models__openai: { ChatOpenAI } },
    });

    expect(loadedChat.model).toEqual("o3-mini");
  });

  test("OpenAI runs with structured output contain structured output options", async () => {
    const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
    mockFetch.mockImplementation((url, options) => {
      // Store the request details for later inspection
      mockFetch.mock.calls.push([url, options]);

      // Return a mock response
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({}),
      });
    });

    const weatherSchema = z.object({
      location: z.string().describe("The location to get the weather for"),
    });

    const model = new ChatOpenAI({
      model: "gpt-4o-2024-08-06",
      configuration: {
        fetch: mockFetch,
      },
    }).withStructuredOutput(weatherSchema, {
      name: "get_current_weather",
      method: "jsonSchema",
    });

    let extra;
    // This will fail since we're not returning a valid response in our mocked fetch function.
    await expect(
      model.invoke("What's the weather like?", {
        callbacks: [
          {
            handleLLMStart: (_1, _2, _3, _4, extraParams) => {
              extra = extraParams;
            },
          },
        ],
      })
    ).rejects.toThrow();
    expect(extra).toMatchObject({
      options: {
        ls_structured_output_format: {
          kwargs: { method: "json_schema" },
          schema: {
            title: "get_current_weather",
            ...toJsonSchema(weatherSchema),
          },
        },
      },
    });
  });

  describe("withStructuredOutput with Standard Schema", () => {
    function makeMockStandardSchema() {
      return {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: (value: unknown) => ({
            value: value as Record<string, unknown>,
          }),
          jsonSchema: {
            input: () => ({
              type: "object",
              properties: {
                location: { type: "string", description: "The city name" },
              },
              required: ["location"],
            }),
            output: () => ({
              type: "object",
              properties: {
                location: { type: "string", description: "The city name" },
              },
              required: ["location"],
            }),
          },
        },
      };
    }

    it("sends correct tool definition with functionCalling method", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: { fetch: mockFetch },
        maxRetries: 0,
      });

      const modelWithTools = model.withStructuredOutput(
        makeMockStandardSchema(),
        { method: "functionCalling" }
      );

      await expect(
        modelWithTools.invoke("What's the weather?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [, options] = mockFetch.mock.calls[0];
      const body = JSON.parse(options.body);

      expect(body.tools).toHaveLength(1);
      expect(body.tools[0].function.name).toBe("extract");
      expect(body.tools[0].function.parameters).toEqual({
        type: "object",
        properties: {
          location: { type: "string", description: "The city name" },
        },
        required: ["location"],
      });
    });

    it("sends correct json_schema with jsonSchema method", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-2024-08-06",
        apiKey: "test-key",
        configuration: { fetch: mockFetch },
        maxRetries: 0,
      });

      const modelWithTools = model.withStructuredOutput(
        makeMockStandardSchema(),
        { name: "get_weather", method: "jsonSchema" }
      );

      await expect(
        modelWithTools.invoke("What's the weather?")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [, options] = mockFetch.mock.calls[0];
      const body = JSON.parse(options.body);

      expect(body.response_format).toBeDefined();
      expect(body.response_format.type).toBe("json_schema");
      expect(body.response_format.json_schema.name).toBe("get_weather");
      expect(body.response_format.json_schema.schema).toEqual({
        type: "object",
        properties: {
          location: { type: "string", description: "The city name" },
        },
        required: ["location"],
      });
    });

    it("populates ls_structured_output_format metadata", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const schema = makeMockStandardSchema();
      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: { fetch: mockFetch },
        maxRetries: 0,
      }).withStructuredOutput(schema, {
        method: "functionCalling",
      });

      let extra: any;
      await expect(
        model.invoke("What's the weather?", {
          callbacks: [
            {
              handleLLMStart: (
                _1: any,
                _2: any,
                _3: any,
                _4: any,
                extraParams: any
              ) => {
                extra = extraParams;
              },
            },
          ],
        })
      ).rejects.toThrow();

      const expectedJsonSchema = {
        type: "object",
        properties: {
          location: { type: "string", description: "The city name" },
        },
        required: ["location"],
      };
      expect(extra).toMatchObject({
        options: {
          ls_structured_output_format: {
            kwargs: { method: "function_calling" },
            schema: {
              title: "extract",
              ...expectedJsonSchema,
            },
          },
        },
      });
    });
  });

  test("bindTools propagates defer_loading from tool extras", async () => {
    const model = new ChatOpenAI({
      model: "gpt-5.3",
    });

    const deferredTool = tool(async () => "result", {
      name: "deferred_tool",
      description: "A deferred tool",
      schema: z.object({ input: z.string() }),
      extras: { defer_loading: true },
    });

    const normalTool = tool(async () => "result", {
      name: "normal_tool",
      description: "A normal tool",
      schema: z.object({ input: z.string() }),
    });

    const modelWithTools = model.bindTools([
      deferredTool,
      normalTool,
    ]) as ChatOpenAI;

    // @ts-expect-error - defaultOptions is protected
    const tools = modelWithTools.defaultOptions.tools;
    expect(tools).toHaveLength(2);
    expect(tools[0]).toHaveProperty("defer_loading", true);
    expect(tools[0]).toHaveProperty("type", "function");
    expect(tools[0].function.name).toBe("deferred_tool");
    expect(tools[1]).not.toHaveProperty("defer_loading");
    expect(tools[1]).toHaveProperty("type", "function");
    expect(tools[1].function.name).toBe("normal_tool");
  });

  test("bindTools passes through tool_search as built-in tool", async () => {
    const model = new ChatOpenAI({
      model: "gpt-5.3",
    });

    const modelWithTools = model.bindTools([
      { type: "tool_search" },
    ]) as ChatOpenAI;

    // @ts-expect-error - defaultOptions is protected
    const tools = modelWithTools.defaultOptions.tools;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toEqual({ type: "tool_search" });
  });

  // https://github.com/langchain-ai/langchainjs/issues/8586
  test("multiple bindTools calls will not override each other", async () => {
    const model = new ChatOpenAI({
      model: "gpt-4o-2024-08-06",
    });

    const toolA = tool(async () => "toolA", {
      name: "toolA",
    });

    const toolB = tool(async () => "toolB", {
      name: "toolB",
    });

    const modelWithTools = model.bindTools([toolA]) as ChatOpenAI;
    const modelWithTools2 = model.bindTools([toolB]) as ChatOpenAI;

    // @ts-expect-error - defaultOptions is protected
    expect(modelWithTools.defaultOptions.tools).toEqual([
      {
        type: "function",
        function: expect.objectContaining({ name: "toolA" }),
      },
    ]);
    // @ts-expect-error - defaultOptions is protected
    expect(modelWithTools2.defaultOptions.tools).toEqual([
      {
        type: "function",
        function: expect.objectContaining({ name: "toolB" }),
      },
    ]);
  });

  test("specifying streaming=false disables streaming", async () => {
    const model = new ChatOpenAI({
      model: "gpt-4o-2024-08-06",
      streaming: false,
    });

    // disableStreaming will disable streaming in BaseChatModel
    expect(model.disableStreaming).toBe(true);
    expect(model.streaming).toBe(false);
  });

  describe("OpenRouter image response handling", () => {
    it("Should correctly parse OpenRouter-style image responses", () => {
      // Create a minimal ChatOpenAI instance to test the method
      const model = new ChatOpenAI({
        model: "test-model",
        apiKey: "test-key",
      });

      // Access the completions object to test the method
      const { completions } = model as any;

      // Mock message with images from OpenRouter
      const mockMessage = {
        role: "assistant" as const,
        content: "Here is your image of a cute cat:",
      };

      const mockRawResponse = {
        id: "chatcmpl-12345",
        object: "chat.completion",
        created: 1234567890,
        model: "google/gemini-2.5-flash-image-preview",
        choices: [
          {
            index: 0,
            message: {
              ...mockMessage,
              // OpenRouter includes images in a separate array
              images: [
                {
                  type: "image_url",
                  image_url: {
                    url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
                  },
                },
              ],
            },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 20,
          total_tokens: 30,
        },
      };

      // Test the _convertCompletionsMessageToBaseMessage method
      const result = completions._convertCompletionsMessageToBaseMessage(
        mockMessage,
        mockRawResponse
      );

      // Verify the result is an AIMessage with structured content
      expect(result.constructor.name).toBe("AIMessage");
      expect(result.content).toEqual([
        {
          type: "text",
          text: "Here is your image of a cute cat:",
        },
        {
          type: "image",
          url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
        },
      ]);
    });

    it("Should handle OpenRouter responses with multiple images", () => {
      const model = new ChatOpenAI({
        model: "test-model",
        apiKey: "test-key",
      });

      const { completions } = model as any;

      const mockMessage = {
        role: "assistant" as const,
        content: "Here are multiple images:",
      };

      const mockRawResponse = {
        id: "chatcmpl-12345",
        object: "chat.completion",
        created: 1234567890,
        model: "google/gemini-2.5-flash-image-preview",
        choices: [
          {
            index: 0,
            message: {
              ...mockMessage,
              images: [
                {
                  type: "image_url",
                  image_url: {
                    url: "data:image/png;base64,image1",
                  },
                },
                {
                  type: "image_url",
                  image_url: {
                    url: "data:image/png;base64,image2",
                  },
                },
              ],
            },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 20,
          total_tokens: 30,
        },
      };

      const result = completions._convertCompletionsMessageToBaseMessage(
        mockMessage,
        mockRawResponse
      );

      // Verify the response contains structured content with multiple image_urls
      expect(result.content).toEqual([
        {
          type: "text",
          text: "Here are multiple images:",
        },
        {
          type: "image",
          url: "data:image/png;base64,image1",
        },
        {
          type: "image",
          url: "data:image/png;base64,image2",
        },
      ]);
    });
  });

  describe("isReasoningModel", () => {
    it("should return true for o-series models", () => {
      expect(isReasoningModel("o1")).toBe(true);
      expect(isReasoningModel("o1-mini")).toBe(true);
      expect(isReasoningModel("o1-preview")).toBe(true);
      expect(isReasoningModel("o3")).toBe(true);
      expect(isReasoningModel("o3-mini")).toBe(true);
      expect(isReasoningModel("o3-pro")).toBe(true);
      expect(isReasoningModel("o4-mini")).toBe(true);
    });

    it("should return true for gpt-5 family models", () => {
      expect(isReasoningModel("gpt-5")).toBe(true);
      expect(isReasoningModel("gpt-5-mini")).toBe(true);
      expect(isReasoningModel("gpt-5-nano")).toBe(true);
      expect(isReasoningModel("gpt-5-pro")).toBe(true);
      expect(isReasoningModel("gpt-5.1")).toBe(true);
      expect(isReasoningModel("gpt-5.1-mini")).toBe(true);
      expect(isReasoningModel("gpt-5.2")).toBe(true);
      expect(isReasoningModel("gpt-5.2-pro")).toBe(true);
      expect(isReasoningModel("gpt-5.4")).toBe(true);
      expect(isReasoningModel("gpt-5.4-pro")).toBe(true);
    });

    it("should return true for codex models based on gpt-5", () => {
      expect(isReasoningModel("gpt-5-codex")).toBe(true);
      expect(isReasoningModel("gpt-5.1-codex")).toBe(true);
      expect(isReasoningModel("gpt-5.1-codex-max")).toBe(true);
      expect(isReasoningModel("gpt-5.2-codex")).toBe(true);
      expect(isReasoningModel("gpt-5.2-codex-max")).toBe(true);
      expect(isReasoningModel("gpt-5.3-codex")).toBe(true);
    });

    it("should return true for gpt-6 family models", () => {
      expect(isReasoningModel("gpt-6-astra")).toBe(true);
      expect(isReasoningModel("gpt-6")).toBe(true);
    });

    it("should return false for gpt-5-chat models", () => {
      expect(isReasoningModel("gpt-5-chat-latest")).toBe(false);
      expect(isReasoningModel("gpt-6-chat-latest")).toBe(false);
    });

    it("should return false for non-reasoning models", () => {
      expect(isReasoningModel("gpt-4o")).toBe(false);
      expect(isReasoningModel("gpt-4o-mini")).toBe(false);
      expect(isReasoningModel("gpt-4.1")).toBe(false);
      expect(isReasoningModel("gpt-4.1-mini")).toBe(false);
      expect(isReasoningModel("gpt-3.5-turbo")).toBe(false);
    });

    it("should return false for codex-mini-latest", () => {
      // codex-mini-latest doesn't start with gpt-5 or o-series
      expect(isReasoningModel("codex-mini-latest")).toBe(false);
    });

    it("should return false for undefined/empty", () => {
      expect(isReasoningModel(undefined)).toBe(false);
      expect(isReasoningModel("")).toBe(false);
    });
  });

  describe("_modelPrefersResponsesAPI", () => {
    it("should return true for gpt-5.2-pro", () => {
      expect(_modelPrefersResponsesAPI("gpt-5.2-pro")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.2-pro-2025-12-11")).toBe(true);
    });

    it("should return true for gpt-5.4-pro", () => {
      expect(_modelPrefersResponsesAPI("gpt-5.4-pro")).toBe(true);
    });

    it("should return true for gpt-5.5-pro", () => {
      expect(_modelPrefersResponsesAPI("gpt-5.5-pro")).toBe(true);
    });

    it("should return true for gpt-5.6 models", () => {
      expect(_modelPrefersResponsesAPI("gpt-5.6")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.6-sol")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.6-terra")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.6-luna")).toBe(true);
    });

    it("should return true for codex models", () => {
      expect(_modelPrefersResponsesAPI("codex-mini-latest")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5-codex")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.1-codex")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.1-codex-max")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.2-codex")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.2-codex-max")).toBe(true);
      expect(_modelPrefersResponsesAPI("gpt-5.3-codex")).toBe(true);
    });

    it("should return false for standard chat models", () => {
      expect(_modelPrefersResponsesAPI("gpt-4o")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-4o-mini")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-4.1")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-5")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-5.1")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-5.2")).toBe(false);
      expect(_modelPrefersResponsesAPI("gpt-5.4")).toBe(false);
      expect(_modelPrefersResponsesAPI("o3")).toBe(false);
      expect(_modelPrefersResponsesAPI("o4-mini")).toBe(false);
    });
  });

  describe("explicit useResponsesApi vs model routing", () => {
    async function routedEndpoint(
      fields: ConstructorParameters<typeof ChatOpenAI>[0],
      options?: ChatOpenAI["ParsedCallOptions"]
    ) {
      const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { message: "mock", type: "invalid_request_error" },
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        )
      );
      const model = new ChatOpenAI({
        apiKey: "test-key",
        maxRetries: 0,
        ...fields,
        configuration: { fetch: mockFetch },
      });
      await model.invoke("Hello!", options).catch(() => {});
      expect(mockFetch).toHaveBeenCalled();
      const url = String(mockFetch.mock.calls[0][0]);
      return url.includes("/responses") ? "responses" : "chat/completions";
    }

    it("routes gpt-5.6 to Responses when useResponsesApi is unset", async () => {
      expect(await routedEndpoint({ model: "gpt-5.6" })).toBe("responses");
    });

    it("keeps gpt-5.6 on Chat Completions with useResponsesApi: false", async () => {
      expect(
        await routedEndpoint({ model: "gpt-5.6", useResponsesApi: false })
      ).toBe("chat/completions");
      expect(
        await routedEndpoint({ model: "gpt-5.3-codex", useResponsesApi: false })
      ).toBe("chat/completions");
    });

    it("honors useResponsesApi: false with the (model, fields) constructor", async () => {
      const mockFetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response("{}", { status: 400 }));
      const model = new ChatOpenAI("gpt-5.6", {
        apiKey: "test-key",
        maxRetries: 0,
        useResponsesApi: false,
        configuration: { fetch: mockFetch },
      });
      await model.invoke("Hello!").catch(() => {});
      expect(String(mockFetch.mock.calls[0][0])).toContain("/chat/completions");
    });

    it("routes to Responses with useResponsesApi: true", async () => {
      expect(
        await routedEndpoint({ model: "gpt-4o", useResponsesApi: true })
      ).toBe("responses");
    });

    it("leaves models that don't prefer Responses on Chat Completions", async () => {
      expect(await routedEndpoint({ model: "gpt-4o" })).toBe(
        "chat/completions"
      );
    });

    it("still uses Responses for Responses-only features", async () => {
      expect(
        await routedEndpoint(
          { model: "gpt-5.6", useResponsesApi: false },
          { tools: [{ type: "web_search_preview" }] }
        )
      ).toBe("responses");
      expect(
        await routedEndpoint(
          { model: "gpt-5.6", useResponsesApi: false },
          { previous_response_id: "resp_123" }
        )
      ).toBe("responses");
    });

    it("reports the Chat Completions profile with useResponsesApi: false", () => {
      const unset = new ChatOpenAI({ model: "gpt-5.6", apiKey: "test" });
      const explicit = new ChatOpenAI({
        model: "gpt-5.6",
        apiKey: "test",
        useResponsesApi: false,
      });
      const completions = new ChatOpenAICompletions({
        model: "gpt-5.6",
        apiKey: "test",
      });
      expect(explicit.profile).toEqual(completions.profile);
      expect(unset.profile).not.toEqual(explicit.profile);
    });

    it("keeps an explicit false through withConfig", async () => {
      const mockFetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response("{}", { status: 400 }));
      const model = new ChatOpenAI({
        model: "gpt-5.6",
        apiKey: "test-key",
        maxRetries: 0,
        useResponsesApi: false,
        configuration: { fetch: mockFetch },
      }).withConfig({ tags: ["x"] });
      await model.invoke("Hello!").catch(() => {});
      expect(String(mockFetch.mock.calls[0][0])).toContain("/chat/completions");
    });
  });

  describe("Responses API usage metadata conversion", () => {
    it("should convert OpenAI Responses usage to LangChain format with cached tokens", () => {
      const usage = {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        input_tokens_details: {
          cached_tokens: 75,
          text_tokens: 25,
        },
        output_tokens_details: {
          reasoning_tokens: 10,
          text_tokens: 40,
        },
      };

      const result = _convertOpenAIResponsesUsageToLangChainUsage(usage as any);

      expect(result).toEqual({
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        input_token_details: {
          cache_read: 75,
        },
        output_token_details: {
          reasoning: 10,
        },
      });
    });

    it("should handle missing usage details gracefully", () => {
      const usage = {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
      };

      const result = _convertOpenAIResponsesUsageToLangChainUsage(usage as any);

      expect(result).toEqual({
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        input_token_details: {},
        output_token_details: {},
      });
    });

    it("should handle undefined usage", () => {
      const result = _convertOpenAIResponsesUsageToLangChainUsage(undefined);

      expect(result).toEqual({
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        input_token_details: {},
        output_token_details: {},
      });
    });

    it("should convert OpenAI Responses usage to LangChain format with cache write tokens", () => {
      const usage = {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        input_tokens_details: {
          cached_tokens: 75,
          cache_write_tokens: 30,
          text_tokens: 25,
        },
        output_tokens_details: {
          reasoning_tokens: 10,
          text_tokens: 40,
        },
      };

      const result = _convertOpenAIResponsesUsageToLangChainUsage(usage as any);

      expect(result).toEqual({
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        input_token_details: {
          cache_read: 75,
          cache_creation: 30,
        },
        output_token_details: {
          reasoning: 10,
        },
      });
    });
  });

  describe("moderateContent", () => {
    it("should moderate a single text input", async () => {
      const mockModerationResponse = {
        id: "modr-123",
        model: "omni-moderation-latest",
        results: [
          {
            flagged: false,
            categories: {
              hate: false,
              harassment: false,
              "self-harm": false,
              sexual: false,
              violence: false,
            },
            category_scores: {
              hate: 0.01,
              harassment: 0.02,
              "self-harm": 0.01,
              sexual: 0.01,
              violence: 0.01,
            },
            category_applied_input_types: {
              hate: ["text"],
              harassment: ["text"],
              "self-harm": ["text"],
              sexual: ["text"],
              violence: ["text"],
            },
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        // Verify it's calling the moderation endpoint
        expect(url).toContain("/v1/moderations");
        if (options && options.body) {
          const body = JSON.parse(options.body);
          expect(body.input).toBe("This is a test message");
          expect(body.model).toBe("omni-moderation-latest");
        }
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            statusText: "OK",
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const result = await model.moderateContent("This is a test message");
      expect(mockFetch).toHaveBeenCalled();
      expect(result).toEqual(mockModerationResponse);
    });

    it("should moderate multiple text inputs", async () => {
      const mockModerationResponse = {
        id: "modr-124",
        model: "omni-moderation-latest",
        results: [
          {
            flagged: false,
            categories: {},
            category_scores: {},
            category_applied_input_types: {},
          },
          {
            flagged: true,
            categories: {
              violence: true,
            },
            category_scores: {
              violence: 0.8,
            },
            category_applied_input_types: {
              violence: ["text"],
            },
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((_url, options) => {
        if (options && options.body) {
          const body = JSON.parse(options.body);
          expect(Array.isArray(body.input)).toBe(true);
          expect(body.input).toEqual([
            "Hello, how are you?",
            "This is inappropriate content",
          ]);
        }
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const result = await model.moderateContent([
        "Hello, how are you?",
        "This is inappropriate content",
      ]);

      expect(mockFetch).toHaveBeenCalled();
      expect(result).toEqual(mockModerationResponse);
    });

    it("should use custom moderation model when provided", async () => {
      const mockModerationResponse = {
        id: "modr-125",
        model: "text-moderation-stable",
        results: [
          {
            flagged: false,
            categories: {},
            category_scores: {},
            category_applied_input_types: {},
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((_url, options) => {
        if (options && options.body) {
          const body = JSON.parse(options.body);
          expect(body.model).toBe("text-moderation-stable");
        }
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const result = await model.moderateContent("Test content", {
        model: "text-moderation-stable",
      });

      expect(mockFetch).toHaveBeenCalled();
      expect(result.model).toBe("text-moderation-stable");
    });

    it("should default to omni-moderation-latest when no model specified", async () => {
      const mockModerationResponse = {
        id: "modr-126",
        model: "omni-moderation-latest",
        results: [
          {
            flagged: false,
            categories: {},
            category_scores: {},
            category_applied_input_types: {},
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((_url, options) => {
        if (options && options.body) {
          const body = JSON.parse(options.body);
          expect(body.model).toBe("omni-moderation-latest");
        }
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const result = await model.moderateContent("Test content");

      expect(mockFetch).toHaveBeenCalled();
      expect(result.model).toBe("omni-moderation-latest");
    });

    it("should handle flagged content with multiple categories", async () => {
      const mockModerationResponse = {
        id: "modr-127",
        model: "omni-moderation-latest",
        results: [
          {
            flagged: true,
            categories: {
              "self-harm": true,
              "self-harm/intent": true,
              violence: true,
            },
            category_scores: {
              "self-harm": 0.9765081883024809,
              "self-harm/intent": 0.998813087895366,
              violence: 0.4272401150888747,
            },
            category_applied_input_types: {
              "self-harm": ["text"],
              "self-harm/intent": ["text"],
              violence: ["text"],
            },
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const result = await model.moderateContent("Harmful content");

      expect(mockFetch).toHaveBeenCalled();
      expect(result).toEqual(mockModerationResponse);
    });

    it("should pass through options to the underlying request", async () => {
      const mockModerationResponse = {
        id: "modr-128",
        model: "omni-moderation-latest",
        results: [
          {
            flagged: false,
            categories: {},
            category_scores: {},
            category_applied_input_types: {},
          },
        ],
      };

      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((_url, options) => {
        // Verify custom headers or options are passed through
        expect(options).toBeDefined();
        return Promise.resolve(
          new Response(JSON.stringify(mockModerationResponse), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      await model.moderateContent("Test content", {
        options: {
          headers: { "Custom-Header": "value" },
        },
      });

      expect(mockFetch).toHaveBeenCalled();
    });

    it("should handle API errors correctly", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation(() => {
        return Promise.resolve({
          ok: false,
          status: 401,
          statusText: "Unauthorized",
          json: () =>
            Promise.resolve({
              error: {
                message: "Invalid API key",
                type: "invalid_request_error",
              },
            }),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini",
        apiKey: "invalid-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      await expect(model.moderateContent("Test content")).rejects.toThrow();
    });
  });

  describe("reasoningEffort call option", () => {
    it("should coalesce reasoningEffort into reasoning.effort via withConfig", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "o3-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const modelWithReasoningEffort = model.withConfig({
        reasoningEffort: "high",
      });

      // This will fail since we're not returning a valid response
      await expect(
        modelWithReasoningEffort.invoke("Solve this complex problem")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        // For completions API, reasoning_effort should be extracted from reasoning
        expect(body.reasoning_effort).toBe("high");
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("should allow reasoning.effort to take precedence over reasoningEffort", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "o3-mini",
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      // reasoning.effort should take precedence over reasoningEffort
      const modelWithBothOptions = model.withConfig({
        reasoningEffort: "low",
        reasoning: { effort: "high" },
      });

      await expect(
        modelWithBothOptions.invoke("Test message")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        // reasoning.effort should take precedence
        expect(body.reasoning_effort).toBe("high");
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("should forward explicit reasoning for gpt-6-astra on the Responses API", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-6-astra",
        apiKey: "test-key",
        useResponsesApi: true,
        reasoning: { effort: "high", summary: "auto" },
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      await expect(model.invoke("Test message")).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        expect(body.reasoning).toEqual({ effort: "high", summary: "auto" });
      } else {
        throw new Error("Body not found in request.");
      }
    });

    it("should not apply reasoningEffort for non-reasoning models", async () => {
      const mockFetch = vi.fn<(url: any, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((url, options) => {
        mockFetch.mock.calls.push([url, options]);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      });

      const model = new ChatOpenAI({
        model: "gpt-4o-mini", // Non-reasoning model
        apiKey: "test-key",
        configuration: {
          fetch: mockFetch,
        },
        maxRetries: 0,
      });

      const modelWithReasoningEffort = model.withConfig({
        reasoningEffort: "high",
      });

      await expect(
        modelWithReasoningEffort.invoke("Test message")
      ).rejects.toThrow();

      expect(mockFetch).toHaveBeenCalled();
      const [_url, options] = mockFetch.mock.calls[0];

      if (options && options.body) {
        const body = JSON.parse(options.body);
        // Non-reasoning models should not have reasoning_effort
        expect(body.reasoning_effort).toBeUndefined();
      } else {
        throw new Error("Body not found in request.");
      }
    });
  });

  describe("generate", () => {
    test("should pass run manager to responsesAPI", async () => {
      const mockResponseDefaults = {
        object: "response",
        background: false,
        created_at: Math.floor(Date.now() / 1000),
        completed_at: null,
        error: null,
        frequency_penalty: 0.0,
        incomplete_details: null,
        instructions: null,
        max_output_tokens: null,
        max_tool_calls: null,
        output: [],
        parallel_tool_calls: true,
        presence_penalty: 0.0,
        previous_response_id: null,
        prompt_cache_key: null,
        prompt_cache_retention: null,
        reasoning: { effort: null, summary: null },
        safety_identifier: null,
        service_tier: "auto",
        store: true,
        temperature: 1.0,
        text: { format: { type: "text" }, verbosity: "medium" },
        tool_choice: "auto",
        tools: [],
        top_logprobs: 0,
        top_p: 1.0,
        truncation: "disabled",
        usage: null,
        user: null,
        metadata: {},
      };
      const mockGenerationResponse = [
        {
          type: "response.created",
          response: {
            ...mockResponseDefaults,
            id: "resp_0",
            status: "in_progress",
          },
          sequence_number: 0,
        },
        {
          type: "response.in_progress",
          response: {
            ...mockResponseDefaults,
            id: "resp_0",
            status: "in_progress",
          },
          sequence_number: 1,
        },
        {
          type: "response.output_item.added",
          item: {
            id: "msg_0",
            type: "message",
            status: "in_progress",
            content: [],
            role: "assistant",
          },
          output_index: 0,
          sequence_number: 2,
        },
        {
          type: "response.content_part.added",
          content_index: 0,
          item_id: "msg_0",
          output_index: 0,
          part: {
            type: "output_text",
            annotations: [],
            logprobs: [],
            text: "",
          },
          sequence_number: 3,
        },
        {
          type: "response.output_text.delta",
          content_index: 0,
          delta: "Foo",
          item_id: "msg_0",
          logprobs: [],
          obfuscation: "hSUmUFWGq",
          output_index: 0,
          sequence_number: 4,
        },
        {
          type: "response.output_text.delta",
          content_index: 0,
          delta: " bar",
          item_id: "msg_0",
          logprobs: [],
          obfuscation: "1xY1pY4JXGO",
          output_index: 0,
          sequence_number: 5,
        },
        {
          type: "response.output_text.done",
          content_index: 0,
          item_id: "msg_0",
          logprobs: [],
          output_index: 0,
          sequence_number: 39,
          text: "Foo bar",
        },
        {
          type: "response.content_part.done",
          content_index: 0,
          item_id: "msg_0",
          output_index: 0,
          part: {
            type: "output_text",
            annotations: [],
            logprobs: [],
            text: "Foo bar",
          },
          sequence_number: 40,
        },
        {
          type: "response.output_item.done",
          item: {
            id: "msg_0",
            type: "message",
            status: "completed",
            content: [
              {
                type: "output_text",
                annotations: [],
                logprobs: [],
                text: "Foo bar",
              },
            ],
            role: "assistant",
          },
          output_index: 0,
          sequence_number: 41,
        },
        {
          type: "response.completed",
          response: {
            ...mockResponseDefaults,
            id: "resp_0",
            status: "completed",
            completed_at: Math.round(Date.now() / 1000),
            output: [
              {
                id: "msg_0",
                type: "message",
                status: "completed",
                content: [
                  {
                    type: "output_text",
                    annotations: [],
                    logprobs: [],
                    text: "Foo bar",
                  },
                ],
                role: "assistant",
              },
            ],
            parallel_tool_calls: true,
            presence_penalty: 0.0,
            previous_response_id: null,
            prompt_cache_key: null,
            prompt_cache_retention: null,
            reasoning: { effort: null, summary: null },
            safety_identifier: null,
            service_tier: "default",
            store: true,
            temperature: 1.0,
            text: { format: { type: "text" }, verbosity: "medium" },
            tool_choice: "auto",
            tools: [],
            top_logprobs: 0,
            top_p: 1.0,
            truncation: "disabled",
            usage: {
              input_tokens: 17,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens: 36,
              output_tokens_details: { reasoning_tokens: 0 },
              total_tokens: 53,
            },
            user: null,
            metadata: {},
          },
          sequence_number: 42,
        },
      ]
        .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n`)
        .join("\n");
      const mockFetch =
        vi.fn<(url: string | URL | Request, options?: any) => Promise<any>>();
      mockFetch.mockImplementation((urlOrRequest, _options) => {
        if (typeof urlOrRequest === "string") {
          expect(urlOrRequest.endsWith("/responses")).toBeTruthy();
        } else if ("pathname" in urlOrRequest && urlOrRequest.pathname) {
          expect(urlOrRequest.pathname.endsWith("/responses")).toBeTruthy();
        } else if ("url" in urlOrRequest) {
          expect(urlOrRequest.url.endsWith("/responses")).toBeTruthy();
        }
        return Promise.resolve(
          new Response(`${mockGenerationResponse}\n`, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream",
            },
          })
        );
      });

      const model = new ChatOpenAI({
        model: "gpt-4.1",
        apiKey: "test-key",
        useResponsesApi: true,
        streaming: true,
        configuration: {
          fetch: mockFetch,
        },
      });

      const callbackHandler = {
        handleLLMNewToken:
          vi.fn<
            (
              token: string,
              idx: NewTokenIndices,
              runId: string,
              parentRunId: string,
              tags?: string[]
            ) => Promise<void> | void
          >(),
      };

      const result = await model.invoke("test", {
        callbacks: [callbackHandler],
      });

      expect(callbackHandler.handleLLMNewToken).toHaveBeenCalled();
      expect(result.text).toEqual("Foo bar");
    });
  });

  describe("withStructuredOutput streaming with malformed structured output (#10894)", () => {
    // Helper: builds a Response that streams a single response.completed event
    // whose output_text contains the given JSON text. The mock targets the
    // Responses API surface, which is where #10894 was reported.
    const buildMalformedStream = (outputText: string) => {
      const mockResponseDefaults = {
        object: "response",
        background: false,
        created_at: Math.floor(Date.now() / 1000),
        completed_at: Math.floor(Date.now() / 1000),
        error: null,
        frequency_penalty: 0.0,
        incomplete_details: null,
        instructions: null,
        max_output_tokens: null,
        max_tool_calls: null,
        output: [],
        parallel_tool_calls: true,
        presence_penalty: 0.0,
        previous_response_id: null,
        prompt_cache_key: null,
        prompt_cache_retention: null,
        reasoning: { effort: null, summary: null },
        safety_identifier: null,
        service_tier: "auto",
        store: true,
        temperature: 1.0,
        text: {
          format: {
            type: "json_schema" as const,
            name: "Plan",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["status", "plan"],
              properties: {
                status: { type: "string" },
                plan: {
                  type: "object",
                  additionalProperties: false,
                  required: ["steps"],
                  properties: {
                    steps: { type: "array", items: { type: "string" } },
                  },
                },
              },
            },
          },
          verbosity: "medium",
        },
        tool_choice: "auto",
        tools: [],
        top_logprobs: 0,
        top_p: 1.0,
        truncation: "disabled",
        usage: {
          input_tokens: 10,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 12,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 22,
        },
        user: null,
        metadata: {},
      };

      const events = [
        {
          type: "response.created",
          response: {
            ...mockResponseDefaults,
            id: "resp_10894",
            status: "in_progress",
          },
          sequence_number: 0,
        },
        {
          type: "response.completed",
          response: {
            ...mockResponseDefaults,
            id: "resp_10894",
            status: "completed",
            output: [
              {
                id: "msg_10894",
                type: "message",
                status: "completed",
                role: "assistant",
                content: [
                  {
                    type: "output_text",
                    annotations: [],
                    logprobs: [],
                    text: outputText,
                  },
                ],
              },
            ],
          },
          sequence_number: 1,
        },
      ]
        .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n`)
        .join("\n");

      const mockFetch =
        vi.fn<(url: string | URL | Request, options?: any) => Promise<any>>();
      mockFetch.mockImplementation(() =>
        Promise.resolve(
          new Response(`${events}\n`, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          })
        )
      );
      return mockFetch;
    };

    // Trailing non-whitespace token after a valid JSON object: matches the
    // production failure mode reported in the issue (extra tokens emitted by
    // gpt-5-mini on service_tier: "auto"). JSON.parse rejects this with
    // 'Unexpected non-whitespace character after JSON at position N'.
    const malformed = '{"status":"ok","plan":{"steps":[]}}x';

    const planSchema = z.object({
      status: z.string(),
      plan: z.object({
        steps: z.array(z.string()),
      }),
    });

    it("returns { parsed: null } when invoked with includeRaw: true on a malformed structured response", async () => {
      const model = new ChatOpenAI({
        model: "gpt-5-mini",
        apiKey: "test-key",
        useResponsesApi: true,
        streaming: true,
        configuration: { fetch: buildMalformedStream(malformed) },
      });

      const structured = model.withStructuredOutput(planSchema, {
        method: "jsonSchema",
        includeRaw: true,
      });

      const result = (await structured.invoke("plan something")) as {
        raw: unknown;
        parsed: unknown;
      };

      // includeRaw fallback path: raw message survives, parsed degrades to
      // null instead of bubbling a SyntaxError up to the caller.
      expect(result.parsed).toBeNull();
      expect(result.raw).toBeDefined();
    });

    it("throws a typed OutputParserException when invoked with includeRaw: false on a malformed structured response", async () => {
      const model = new ChatOpenAI({
        model: "gpt-5-mini",
        apiKey: "test-key",
        useResponsesApi: true,
        streaming: true,
        configuration: { fetch: buildMalformedStream(malformed) },
      });

      const structured = model.withStructuredOutput(planSchema, {
        method: "jsonSchema",
      });

      // Non-includeRaw path: the StructuredOutputParser fallback throws a
      // typed OutputParserException (not a raw SyntaxError that would have
      // killed the stream mid-flight before the converter-level fix). The
      // caller can catch it normally and retry.
      await expect(structured.invoke("plan something")).rejects.toThrow(
        /Failed to parse/i
      );
    });

    it("returns the parsed object when the structured response is well-formed", async () => {
      // Regression guard: the lambda + altParser combo must still hand back
      // the parsed result on the happy path.
      const wellFormed = '{"status":"ok","plan":{"steps":["a","b"]}}';
      const model = new ChatOpenAI({
        model: "gpt-5-mini",
        apiKey: "test-key",
        useResponsesApi: true,
        streaming: true,
        configuration: { fetch: buildMalformedStream(wellFormed) },
      });

      const structured = model.withStructuredOutput(planSchema, {
        method: "jsonSchema",
      });

      const result = await structured.invoke("plan something");
      expect(result).toEqual({ status: "ok", plan: { steps: ["a", "b"] } });
    });
  });
});

describe("profile.fileMimeTypes", () => {
  test("ChatOpenAIResponses includes file MIME types", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-5.5", apiKey: "test" });
    expect(model.profile.fileMimeTypes).toEqual(
      PROFILES["gpt-5.5"].fileMimeTypes
    );
    expect(model.profile.maxInputTokens).toBe(
      PROFILES["gpt-5.5"].maxInputTokens
    );
  });

  test("ChatOpenAICompletions omits file MIME types", () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-5.5",
      apiKey: "test",
    });
    expect(model.profile.fileMimeTypes).toBeUndefined();
  });

  test("ChatOpenAI omits file MIME types without the Responses API", () => {
    const model = new ChatOpenAI({ model: "gpt-5.5", apiKey: "test" });
    const { fileMimeTypes: _fileMimeTypes, ...expectedProfile } =
      PROFILES["gpt-5.5"];
    expect(model.profile.fileMimeTypes).toBeUndefined();
    expect(model.profile).toEqual({
      ...expectedProfile,
      midConversationTools: false,
    });
  });

  test("ChatOpenAI includes file MIME types with useResponsesApi", () => {
    const model = new ChatOpenAI({
      model: "gpt-5.5",
      apiKey: "test",
      useResponsesApi: true,
    });
    expect(model.profile.fileMimeTypes).toEqual(
      PROFILES["gpt-5.5"].fileMimeTypes
    );
  });

  test("ChatOpenAI includes file MIME types for Responses-preferring models", () => {
    const model = new ChatOpenAI({ model: "gpt-5.2-pro", apiKey: "test" });
    expect(model.profile.fileMimeTypes).toEqual(
      PROFILES["gpt-5.2-pro"].fileMimeTypes
    );
  });

  // "o3" is a valid bare JS identifier, so the generated profiles.ts emits its
  // key unquoted (`o3: {`) unlike most model names — a shape worth covering
  // directly since it has tripped up tooling before.
  test("ChatOpenAIResponses includes file MIME types for o3", () => {
    const chatModel = new ChatOpenAIResponses({ model: "o3", apiKey: "test" });
    expect(chatModel.profile.fileMimeTypes).toEqual(PROFILES.o3.fileMimeTypes);
    expect(chatModel.profile.fileMimeTypes).toBeDefined();
  });

  test("omits file MIME types for models without file inputs", () => {
    const model = new ChatOpenAIResponses({
      model: "gpt-3.5-turbo",
      apiKey: "test",
    });
    expect(model.profile.fileMimeTypes).toBeUndefined();
  });

  test("omits file MIME types for unknown models", () => {
    const model = new ChatOpenAIResponses({
      model: "not-a-real-model",
      apiKey: "test",
    });
    expect(model.profile).toEqual({});
  });

  test("does not mutate the shared profile registry", () => {
    // Completions strips fileMimeTypes from the instance's own profile...
    const model = new ChatOpenAICompletions({
      model: "gpt-5.5",
      apiKey: "test",
    });
    expect(model.profile.fileMimeTypes).toBeUndefined();
    // ...but the shared static table still has it, proving nothing was
    // deleted in place.
    expect(PROFILES["gpt-5.5"].fileMimeTypes).toBeDefined();
  });
});

describe("profile.midConversationTools", () => {
  test("ChatOpenAIResponses keeps mid-conversation support", () => {
    const model = new ChatOpenAIResponses({ model: "gpt-5.5", apiKey: "test" });
    expect(model.profile.midConversationSystemMessages).toBe(true);
    expect(model.profile.midConversationTools).toBe(true);
  });

  test("ChatOpenAICompletions turns off mid-conversation tools", () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-5.5",
      apiKey: "test",
    });
    expect(model.profile.midConversationSystemMessages).toBe(true);
    expect(model.profile.midConversationTools).toBe(false);
  });

  test("ChatOpenAI turns off mid-conversation tools without the Responses API", () => {
    const model = new ChatOpenAI({ model: "gpt-5.5", apiKey: "test" });
    expect(model.profile.midConversationTools).toBe(false);
  });

  test("ChatOpenAI keeps mid-conversation tools with useResponsesApi", () => {
    const model = new ChatOpenAI({
      model: "gpt-5.5",
      apiKey: "test",
      useResponsesApi: true,
    });
    expect(model.profile.midConversationTools).toBe(true);
  });

  test("ChatOpenAI keeps mid-conversation tools for Responses-preferring models", () => {
    const model = new ChatOpenAI({ model: "gpt-5.2-pro", apiKey: "test" });
    expect(model.profile.midConversationTools).toBe(true);
  });

  test("leaves models without the capability unset", () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-4o",
      apiKey: "test",
    });
    expect(model.profile.midConversationTools).toBeUndefined();
  });

  test("does not mutate the shared profile registry", () => {
    const model = new ChatOpenAICompletions({
      model: "gpt-5.5",
      apiKey: "test",
    });
    expect(model.profile.midConversationTools).toBe(false);
    expect(PROFILES["gpt-5.5"].midConversationTools).toBe(true);
  });
});
