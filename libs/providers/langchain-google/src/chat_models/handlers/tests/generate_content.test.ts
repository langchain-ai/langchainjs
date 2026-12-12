import { describe, expect, test, vi } from "vitest";
import { z } from "zod/v3";
import { HumanMessage, AIMessageChunk } from "@langchain/core/messages";
import type { BindToolsInput } from "@langchain/core/language_models/chat_models";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import { AsyncCaller } from "@langchain/core/utils/async_caller";
import { ModelRefusalError } from "@langchain/core/errors";
import { ApiClient } from "../../../clients/index.js";
import { GenerateContentApiHandler } from "../generate_content.js";
import { GoogleChatApiHandler } from "../base.js";
import { ChatGoogle } from "../../index.js";
import {
  PromptBlockedError,
  RequestError,
} from "../../../utils/errors.js";
import type {
  GenerateContentApiHandlerParams,
  GenerateContentInvocationParams,
  GoogleChatApiHandlerParams,
} from "../../types.js";

class MockApiClient extends ApiClient {
  public recordedRequests: Request[] = [];
  public responseGenerator: (req: Request) => Promise<Response> | Response;

  constructor(
    responseGenerator: (req: Request) => Promise<Response> | Response = () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: "mock response" }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 10,
            candidatesTokenCount: 5,
            totalTokenCount: 15,
          },
        }),
        { headers: { "Content-Type": "application/json" } }
      )
  ) {
    super();
    this.responseGenerator = responseGenerator;
  }

  hasApiKey(): boolean {
    return true;
  }

  override async getProjectId(): Promise<string> {
    return "test-project-123";
  }

  async fetch(request: Request): Promise<Response> {
    this.recordedRequests.push(request);
    return this.responseGenerator(request);
  }
}

function createHandler(
  overrides?: Partial<GenerateContentApiHandlerParams>
): GenerateContentApiHandler {
  const defaultParams: GenerateContentApiHandlerParams = {
    model: "gemini-2.0-flash",
    platform: "gai",
    endpoint: "generativelanguage.googleapis.com",
    location: "global",
    apiVersion: "v1beta",
    publisher: "google",
    isVertexExpress: false,
    streaming: false,
    streamUsage: false,
    apiClient: new MockApiClient(),
    caller: new AsyncCaller({}),
    ...overrides,
  };
  return new GenerateContentApiHandler(defaultParams);
}

describe("GenerateContentApiHandler", () => {
  describe("URL generation", () => {
    test("builds Gemini Developer API (gai) URL correctly", async () => {
      const handler = createHandler({
        platform: "gai",
        apiVersion: "v1beta",
        model: "gemini-2.0-flash",
      });

      const url = await handler.buildUrl();
      expect(url).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent"
      );
    });

    test("builds Gemini Developer API URL with query parameters without double encoding", async () => {
      const handler = createHandler({
        platform: "gai",
        apiVersion: "v1beta",
        model: "gemini-2.0-flash",
      });

      const url = await handler.buildUrl("streamGenerateContent?alt=sse");
      expect(url).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse"
      );
    });

    test("builds Gemini Developer API URL preserving gateway endpoint path", async () => {
      const handler = createHandler({
        platform: "gai",
        apiVersion: "v1beta",
        model: "gemini-2.0-flash",
        endpoint: "http://localhost:8080/gemini",
      });

      const url = await handler.buildUrl();
      expect(url).toBe(
        "http://localhost:8080/gemini/v1beta/models/gemini-2.0-flash:generateContent"
      );
    });

    test("builds Vertex AI standard URL resolving project from apiClient", async () => {
      const handler = createHandler({
        platform: "gcp",
        endpoint: "us-east4-aiplatform.googleapis.com",
        apiVersion: "v1",
        model: "gemini-2.0-flash",
        location: "us-east4",
      });

      const url = await handler.buildUrl();
      expect(url).toBe(
        "https://us-east4-aiplatform.googleapis.com/v1/projects/test-project-123/locations/us-east4/publishers/google/models/gemini-2.0-flash:generateContent"
      );
    });

    test("builds Vertex AI Express URL correctly", async () => {
      const handler = createHandler({
        platform: "gcp",
        endpoint: "aiplatform.googleapis.com",
        apiVersion: "v1",
        model: "gemini-2.0-flash",
        isVertexExpress: true,
      });

      const url = await handler.buildUrl();
      expect(url).toBe(
        "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.0-flash:generateContent"
      );
    });
  });

  describe("Request headers", () => {
    test("adds Vertex priority header on GCP when serviceTier is priority", () => {
      const handler = createHandler({
        platform: "gcp",
        serviceTier: "priority",
      });

      const headers = handler.getHeaders();
      expect(headers["X-Vertex-AI-LLM-Shared-Request-Type"]).toBe("priority");
    });

    test("does not add Vertex priority header on GAI platform even if serviceTier is priority", () => {
      const handler = createHandler({
        platform: "gai",
        serviceTier: "priority",
      });

      const headers = handler.getHeaders();
      expect(headers["X-Vertex-AI-LLM-Shared-Request-Type"]).toBeUndefined();
    });

    test("merges custom headers from params and call options", () => {
      const handler = createHandler({
        platform: "gai",
        customHeaders: { "X-Custom-Instance": "inst-val" },
      });

      const headers = handler.getHeaders({
        customHeaders: { "X-Custom-Call": "call-val" },
      });
      expect(headers["User-Agent"]).toBe(
        `langchainjs-google/${__PKG_VERSION__}`
      );
      expect(headers["x-goog-api-client"]).toBe(
        `langchainjs-google/${__PKG_VERSION__}`
      );
      expect(headers["X-Custom-Instance"]).toBe("inst-val");
      expect(headers["X-Custom-Call"]).toBe("call-val");
    });
  });

  describe("Invocation parameters mapping", () => {
    test("maps basic generation config options", () => {
      const handler = createHandler({
        model: "gemini-2.0-flash",
        temperature: 0.7,
        topP: 0.9,
        topK: 40,
        maxOutputTokens: 2048,
        stopSequences: ["STOP"],
      });

      const params = handler.invocationParams();
      expect(params.generationConfig?.temperature).toBe(0.7);
      expect(params.generationConfig?.topP).toBe(0.9);
      expect(params.generationConfig?.topK).toBe(40);
      expect(params.generationConfig?.maxOutputTokens).toBe(2048);
      expect(params.generationConfig?.stopSequences).toEqual(["STOP"]);
    });

    test("maps thinking config options for Gemini 2.0 (thinkingLevel) and Gemini 2.5 (thinkingBudget)", () => {
      const handler20 = createHandler({
        model: "gemini-2.0-flash",
        thinkingLevel: "HIGH",
      });
      const params20 = handler20.invocationParams();
      expect(params20.generationConfig?.thinkingConfig?.thinkingLevel).toBe(
        "HIGH"
      );
      expect(params20.generationConfig?.thinkingConfig?.includeThoughts).toBe(
        true
      );

      const handler25 = createHandler({
        model: "gemini-2.5-flash",
        thinkingBudget: 1024,
      });
      const params25 = handler25.invocationParams();
      expect(params25.generationConfig?.thinkingConfig?.thinkingBudget).toBe(
        1024
      );
      expect(params25.generationConfig?.thinkingConfig?.includeThoughts).toBe(
        true
      );
    });

    test("maps safety settings", () => {
      const handler = createHandler({
        model: "gemini-2.0-flash",
        safetySettings: [
          {
            category: "HARM_CATEGORY_HATE_SPEECH",
            threshold: "BLOCK_LOW_AND_ABOVE",
          },
        ],
      });

      const params = handler.invocationParams();
      expect(params.safetySettings).toEqual([
        {
          category: "HARM_CATEGORY_HATE_SPEECH",
          threshold: "BLOCK_LOW_AND_ABOVE",
        },
      ]);
    });

    test("maps toolConfig with mode and allowedFunctionNames when tools are provided", () => {
      const handler = createHandler({
        model: "gemini-2.0-flash",
        tools: [
          {
            functionDeclarations: [
              { name: "search", description: "Search the web" },
              { name: "calculator", description: "Calculate" },
            ],
          },
        ],
      });

      const params = handler.invocationParams({
        tool_choice: "search",
      });
      expect(params.toolConfig?.functionCallingConfig?.mode).toBe("ANY");
      expect(
        params.toolConfig?.functionCallingConfig?.allowedFunctionNames
      ).toEqual(["search"]);
    });

    test("maps responseMimeType and responseSchema", () => {
      const schema = {
        type: "object",
        properties: { answer: { type: "string" } },
      };
      const handler = createHandler({
        model: "gemini-2.0-flash",
        responseSchema: schema,
      });

      const params = handler.invocationParams();
      expect(params.generationConfig?.responseMimeType).toBe(
        "application/json"
      );
      expect(params.generationConfig?.responseJsonSchema).toEqual(schema);
    });
  });

  describe("Structured output formatting", () => {
    test("formats structured output tool from JSON schema", () => {
      const handler = createHandler();
      const schema = {
        type: "object",
        properties: {
          city: { type: "string", description: "City name" },
        },
        required: ["city"],
      };

      const formatted = handler.formatStructuredOutputTool(schema, {
        name: "get_weather",
        description: "Get weather info",
      });
      expect(formatted.tools).toEqual([
        {
          functionDeclarations: [
            {
              name: "get_weather",
              description: "Get weather info",
              parameters: schema,
            },
          ],
        },
      ]);
      expect(formatted.toolChoice).toBe("get_weather");
    });

    test("formats structured output tool from Zod schema", () => {
      const handler = createHandler();
      const zodSchema = z.object({
        query: z.string().describe("Search query"),
      });

      const formatted = handler.formatStructuredOutputTool(zodSchema, {
        name: "perform_search",
        description: "Performs a web search",
      });
      expect(formatted.tools).toHaveLength(1);
      const decl = (
        formatted.tools[0] as {
          functionDeclarations?: Array<{ name: string; description: string }>;
        }
      ).functionDeclarations;
      expect(decl).toBeDefined();
      expect(decl?.[0].name).toBe("perform_search");
      expect(decl?.[0].description).toBe("Performs a web search");
      expect(formatted.toolChoice).toBe("perform_search");
    });
  });

  describe("Execution lifecycle", () => {
    test("executes generate and returns ChatResult with usage metadata", async () => {
      const mockClient = new MockApiClient();
      const handler = createHandler({ apiClient: mockClient });

      const result = await handler.generate([
        new HumanMessage("Hello, who are you?"),
      ]);

      expect(mockClient.recordedRequests).toHaveLength(1);
      expect(result.generations).toHaveLength(1);
      expect(result.generations[0].text).toBe("mock response");
      expect(result.llmOutput?.usageMetadata).toEqual({
        input_tokens: 10,
        output_tokens: 5,
        total_tokens: 15,
        input_token_details: {
          cache_read: 0,
        },
        output_token_details: {
          reasoning: 0,
        },
      });
    });

    test("throws PromptBlockedError when prompt is blocked by safety filters", async () => {
      const mockClient = new MockApiClient(
        () =>
          new Response(
            JSON.stringify({
              promptFeedback: {
                blockReason: "SAFETY",
                safetyRatings: [],
              },
            }),
            { headers: { "Content-Type": "application/json" } }
          )
      );
      const handler = createHandler({ apiClient: mockClient });

      await expect(
        handler.generate([new HumanMessage("unsafe prompt")])
      ).rejects.toThrow(PromptBlockedError);
    });

    test.each([
      ["SAFETY", true],
      ["PROHIBITED_CONTENT", true],
      ["BLOCK_REASON_UNSPECIFIED", false],
      ["BLOCKED_REASON_UNSPECIFIED", false],
    ])(
      "marks a %s prompt block as a refusal: %s",
      async (blockReason, isRefusal) => {
        const mockClient = new MockApiClient(
          () =>
            new Response(JSON.stringify({ promptFeedback: { blockReason } }), {
              headers: { "Content-Type": "application/json" },
            })
        );
        const handler = createHandler({ apiClient: mockClient });

        const error = await handler
          .generate([new HumanMessage("unsafe prompt")])
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(PromptBlockedError);
        expect(ModelRefusalError.isInstance(error)).toBe(isRefusal);
      }
    );

    test.each([
      ["SAFETY", true],
      ["BLOCK_REASON_UNSPECIFIED", false],
      ["BLOCKED_REASON_UNSPECIFIED", false],
    ])(
      "marks a streamed %s prompt block as a refusal: %s",
      async (blockReason, isRefusal) => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ promptFeedback: { blockReason } })}\n\n`
              )
            );
            controller.close();
          },
        });
        const mockClient = new MockApiClient(
          () =>
            new Response(stream, {
              headers: { "Content-Type": "text/event-stream" },
            })
        );
        const handler = createHandler({ apiClient: mockClient });

        const error = await (async () => {
          for await (const _ of handler.streamResponseChunks([
            new HumanMessage("unsafe prompt"),
          ])) {
            // drain
          }
        })().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(PromptBlockedError);
        expect(ModelRefusalError.isInstance(error)).toBe(isRefusal);
      }
    );

    test("streams response chunks using streamResponseChunks", async () => {
      const chunks = [
        {
          candidates: [
            {
              content: { parts: [{ text: "Hello " }] },
            },
          ],
        },
        {
          candidates: [
            {
              content: { parts: [{ text: "world!" }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 5,
            candidatesTokenCount: 2,
            totalTokenCount: 7,
          },
        },
      ];

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
            );
          }
          controller.close();
        },
      });

      const mockClient = new MockApiClient(
        () =>
          new Response(stream, {
            headers: { "Content-Type": "text/event-stream" },
          })
      );
      const handler = createHandler({ apiClient: mockClient });

      const receivedChunks: ChatGenerationChunk[] = [];
      for await (const chunk of handler.streamResponseChunks([
        new HumanMessage("Hello"),
      ])) {
        receivedChunks.push(chunk);
      }

      expect(receivedChunks).toHaveLength(2);
      expect(receivedChunks[0].text).toBe("Hello ");
      expect(receivedChunks[1].text).toBe("world!");
    });

    test("throws RequestError when a streamed chunk carries an error", async () => {
      // Reproduces #12459: the model fails after its first chunk, e.g. with
      // a 503 when overloaded. The partial text must not be returned as a
      // successful response.
      const chunks = [
        {
          candidates: [
            { content: { role: "model", parts: [{ text: "One" }] } },
          ],
        },
        {
          error: {
            code: 503,
            message: "The model is overloaded.",
            status: "UNAVAILABLE",
          },
        },
      ];

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
            );
          }
          controller.close();
        },
      });

      const mockClient = new MockApiClient(
        () =>
          new Response(stream, {
            headers: { "Content-Type": "text/event-stream" },
          })
      );
      const handler = createHandler({ apiClient: mockClient });

      const receivedChunks: ChatGenerationChunk[] = [];
      const error = await (async () => {
        for await (const chunk of handler.streamResponseChunks([
          new HumanMessage("Count to two."),
        ])) {
          receivedChunks.push(chunk);
        }
      })().catch((e: unknown) => e);

      expect(receivedChunks).toHaveLength(1);
      expect(receivedChunks[0].text).toBe("One");
      expect(error).toBeInstanceOf(RequestError);
      expect((error as RequestError).statusCode).toBe(503);
      expect((error as RequestError).statusText).toBe("UNAVAILABLE");
      expect((error as RequestError).message).toBe("The model is overloaded.");
      expect((error as RequestError).isRetryable()).toBe(true);
    });

    test("throws RequestError from streamChatModelEvents when a streamed chunk carries an error", async () => {
      const chunks = [
        {
          candidates: [
            { content: { role: "model", parts: [{ text: "One" }] } },
          ],
        },
        {
          error: {
            code: 503,
            message: "The model is overloaded.",
            status: "UNAVAILABLE",
          },
        },
      ];

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
            );
          }
          controller.close();
        },
      });

      const mockClient = new MockApiClient(
        () =>
          new Response(stream, {
            headers: { "Content-Type": "text/event-stream" },
          })
      );
      const handler = createHandler({ apiClient: mockClient });

      const events: ChatModelStreamEvent[] = [];
      const error = await (async () => {
        for await (const event of handler.streamChatModelEvents([
          new HumanMessage("Count to two."),
        ])) {
          events.push(event);
        }
      })().catch((e: unknown) => e);

      expect(events.some((e) => e.event === "content-block-delta")).toBe(true);
      expect(error).toBeInstanceOf(RequestError);
      expect((error as RequestError).statusCode).toBe(503);
      expect((error as RequestError).statusText).toBe("UNAVAILABLE");
      expect((error as RequestError).message).toBe("The model is overloaded.");
    });


    test.each([
      ["STOP", [{ text: "hi" }], "stop"],
      ["MAX_TOKENS", [{ text: "hi" }], "length"],
      ["SAFETY", [{ text: "hi" }], "refusal"],
      ["MALFORMED_FUNCTION_CALL", [{ text: "" }], "error"],
      ["MALFORMED_RESPONSE", [{ text: "" }], "error"],
      ["SOMETHING_NEW", [{ text: "hi" }], "other"],
      [
        "STOP",
        [{ functionCall: { name: "search", args: { q: "x" } } }],
        "tool_call",
      ],
    ])(
      "sets finish reason metadata on generate for %s",
      async (finishReason, parts, normalized) => {
        const mockClient = new MockApiClient(
          () =>
            new Response(
              JSON.stringify({
                candidates: [{ content: { parts }, finishReason }],
              }),
              { headers: { "Content-Type": "application/json" } }
            )
        );
        const handler = createHandler({ apiClient: mockClient });

        const result = await handler.generate([new HumanMessage("Hello")]);

        expect(result.generations[0].message.response_metadata).toMatchObject({
          finish_reason: finishReason,
          normalized_finish_reason: normalized,
        });
      }
    );

    test("sets finish reason metadata only on the finishing legacy stream chunk", async () => {
      const chunks = [
        { candidates: [{ content: { parts: [{ text: "Hello " }] } }] },
        {
          candidates: [
            {
              content: { parts: [{ text: "world!" }] },
              finishReason: "MAX_TOKENS",
            },
          ],
        },
      ];
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)
            );
          }
          controller.close();
        },
      });
      const mockClient = new MockApiClient(
        () =>
          new Response(stream, {
            headers: { "Content-Type": "text/event-stream" },
          })
      );
      const handler = createHandler({ apiClient: mockClient });

      const receivedChunks: ChatGenerationChunk[] = [];
      for await (const chunk of handler.streamResponseChunks([
        new HumanMessage("Hello"),
      ])) {
        receivedChunks.push(chunk);
      }

      expect(receivedChunks[0].message.response_metadata).not.toHaveProperty(
        "normalized_finish_reason"
      );
      expect(receivedChunks[1].message.response_metadata).toMatchObject({
        finish_reason: "MAX_TOKENS",
        normalized_finish_reason: "length",
      });
    });
  });

  describe("BaseChatGoogle with custom handler", () => {
    test("allows injecting a custom GoogleChatApiHandler via apiHandler factory", async () => {
      class CustomTestHandler extends GoogleChatApiHandler<
        GenerateContentInvocationParams,
        GenerateContentApiHandlerParams
      > {
        protected getUrlSuffix(): string {
          return "/test-model:custom";
        }

        async generate(): Promise<ChatResult> {
          return {
            generations: [
              new ChatGenerationChunk({
                text: "custom handler response",
                message: new AIMessageChunk({
                  content: "custom handler response",
                }),
              }),
            ],
          };
        }

        async *streamResponseChunks(): AsyncGenerator<ChatGenerationChunk> {
          yield new ChatGenerationChunk({
            text: "custom stream chunk",
            message: new AIMessageChunk({ content: "custom stream chunk" }),
          });
        }

        invocationParams(): GenerateContentInvocationParams {
          return {};
        }

        formatStructuredOutputTool(): {
          tools: BindToolsInput[];
          toolChoice: string;
          functionName: string;
        } {
          throw new Error("Not implemented");
        }
      }

      const customFactory = vi.fn(
        (params: GoogleChatApiHandlerParams) =>
          new CustomTestHandler(params as GenerateContentApiHandlerParams)
      );

      const model = new ChatGoogle({
        model: "gemini-2.0-flash",
        apiKey: "fake-key",
        apiHandler: customFactory,
      });

      const result = await model.invoke("Hello from test");
      expect(customFactory).toHaveBeenCalledTimes(1);
      expect(result.content).toBe("custom handler response");
    });
  });
});
