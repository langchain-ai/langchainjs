import {
  afterEach,
  assertType,
  beforeEach,
  describe,
  expect,
  MockInstance,
  test,
  vi,
} from "vitest";
import * as fs from "node:fs";
import { z } from "zod/v3";
import { ApiClient } from "../../clients/index.js";
import { GoogleRequestRecorder } from "../../utils/handler.js";
import { RequestError } from "../../utils/errors.js";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { ChatGoogle, ChatGoogleParams } from "../index.js";
import { ChatGoogle as ChatGoogleNode } from "../node.js";
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import type { LLMResult } from "@langchain/core/outputs";
import { OutputParserException } from "@langchain/core/output_parsers";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import type { Runnable } from "@langchain/core/runnables";
import type { Gemini } from "../types.js";

interface MockResponseParameters {
  filePath: string;
  url: string;
}

class MockResponse implements Response {
  private readonly filePath: string;
  private readonly bodyText: string;

  readonly headers: Headers = new Headers();
  readonly ok: boolean = true;
  readonly redirected: boolean = false;
  readonly status: number = 200;
  readonly statusText: string = "OK";
  readonly type: ResponseType = "basic";
  readonly url: string = "http://localhost";
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>> | null = null;
  readonly bodyUsed: boolean = false;

  constructor({ filePath, url }: MockResponseParameters) {
    this.bodyText = fs.readFileSync(filePath, "utf-8");
    this.filePath = filePath;
    this.url = url;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return new TextEncoder().encode(this.bodyText).buffer;
  }
  async blob(): Promise<Blob> {
    return new Blob([this.bodyText]);
  }
  async formData(): Promise<FormData> {
    throw new Error("Not implemented");
  }
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  async json(): Promise<any> {
    return JSON.parse(this.bodyText);
  }
  async text(): Promise<string> {
    return this.bodyText;
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new TextEncoder().encode(this.bodyText);
  }
  clone(): Response {
    return new MockResponse({
      filePath: this.filePath,
      url: this.url,
    });
  }
}

class MockStreamingResponse implements Response {
  private readonly bodyText: string;

  readonly headers: Headers = new Headers();
  readonly ok: boolean = true;
  readonly redirected: boolean = false;
  readonly status: number = 200;
  readonly statusText: string = "OK";
  readonly type: ResponseType = "basic";
  readonly url: string = "http://localhost";
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>>;
  readonly bodyUsed: boolean = false;

  constructor({ filePath, url }: MockResponseParameters) {
    this.bodyText = fs.readFileSync(filePath, "utf-8");
    this.url = url;
    const text = this.bodyText;
    this.body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return new TextEncoder().encode(this.bodyText).buffer;
  }
  async blob(): Promise<Blob> {
    return new Blob([this.bodyText]);
  }
  async formData(): Promise<FormData> {
    throw new Error("Not implemented");
  }
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  async json(): Promise<any> {
    return JSON.parse(this.bodyText);
  }
  async text(): Promise<string> {
    return this.bodyText;
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return new TextEncoder().encode(this.bodyText);
  }
  clone(): Response {
    return new MockStreamingResponse({
      filePath: "",
      url: this.url,
    });
  }
}

class MockChunkStreamingResponse implements Response {
  readonly headers: Headers = new Headers();
  readonly ok: boolean = true;
  readonly redirected: boolean = false;
  readonly status: number = 200;
  readonly statusText: string = "OK";
  readonly type: ResponseType = "basic";
  readonly url: string = "http://localhost";
  readonly bodyUsed: boolean = false;
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>>;

  constructor(chunks: object[]) {
    const encoder = new TextEncoder();
    this.body = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          const sseEvent = `data: ${JSON.stringify(chunk)}\n\n`;
          controller.enqueue(encoder.encode(sseEvent));
        }
        controller.close();
      },
    });
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    throw new Error("Not implemented");
  }
  async blob(): Promise<Blob> {
    throw new Error("Not implemented");
  }
  async formData(): Promise<FormData> {
    throw new Error("Not implemented");
  }
  async json(): Promise<unknown> {
    throw new Error("Not implemented - use streaming");
  }
  async text(): Promise<string> {
    throw new Error("Not implemented");
  }
  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    throw new Error("Not implemented");
  }
  clone(): Response {
    throw new Error("Not implemented");
  }
}

class MockStreamingApiClient extends ApiClient {
  request: Request;

  response: Response;

  private chunks: object[];

  constructor(chunks: object[]) {
    super();
    this.chunks = chunks;
  }

  async fetch(request: Request): Promise<Response> {
    this.request = request;
    this.response = new MockChunkStreamingResponse(this.chunks);
    return this.response;
  }

  hasApiKey(): boolean {
    return false;
  }
}

interface MockErrorApiClientOptions {
  bodyText: string;
  status: number;
  statusText?: string;
  headers?: HeadersInit;
}

class MockErrorApiClient extends ApiClient {
  request: Request;

  response: Response;

  calls = 0;

  constructor(private options: MockErrorApiClientOptions) {
    super();
  }

  async fetch(request: Request): Promise<Response> {
    this.calls += 1;
    this.request = request;
    this.response = new Response(this.options.bodyText, {
      status: this.options.status,
      statusText: this.options.statusText,
      headers: this.options.headers,
    });
    return this.response;
  }

  hasApiKey(): boolean {
    return false;
  }
}

interface MockApiClientOptions {
  fileName: string;
  streaming?: boolean;
}

class MockApiClient extends ApiClient {
  request: Request;

  response: Response;

  filePath: string;

  streaming: boolean;

  constructor({ fileName, streaming }: MockApiClientOptions) {
    super();
    this.filePath = `src/chat_models/tests/data/mock/${fileName}`;
    this.streaming = streaming ?? false;
  }

  async fetch(request: Request): Promise<Response> {
    this.request = request;
    const params = { filePath: this.filePath, url: request.url };
    this.response = this.streaming
      ? new MockStreamingResponse(params)
      : new MockResponse(params);
    return this.response;
  }

  hasApiKey(): boolean {
    return false;
  }
}

type MockChatGoogleParams = ChatGoogleParams & {
  responseFile: string;
  streaming?: boolean;
};

describe("Google Mock", () => {
  let recorder: GoogleRequestRecorder;
  let callbacks: BaseCallbackHandler[];

  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  let warnSpy: MockInstance<any>;

  function newChatGoogle(mockFields: MockChatGoogleParams): ChatGoogle {
    const { model, responseFile, streaming, ...fields } = mockFields;
    recorder = new GoogleRequestRecorder();
    callbacks = [
      recorder,
      // new GoogleRequestLogger(),
    ];

    const apiClient = new MockApiClient({
      fileName: responseFile,
      streaming,
    });

    const params = {
      model,
      callbacks,
      apiClient,
      ...(fields ?? {}),
    };
    return new ChatGoogle(params);
  }

  beforeEach(async () => {
    warnSpy = vi.spyOn(global.console, "warn");
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  test("basic", async () => {
    const llm = newChatGoogle({
      model: "gemini-3-pro-preview",
      responseFile: "gemini-chat-001.json",
    });
    await llm.invoke("What is 1+1?");
    // console.log('request',recorder.request);
    expect(recorder?.request?.body?.generationConfig?.candidateCount).toEqual(
      1
    );
  });

  test.each(["eu", "us"])(
    "uses the Vertex %s multi-region endpoint",
    async (location) => {
      const apiClient = new MockApiClient({
        fileName: "gemini-chat-001.json",
      });
      const llm = new ChatGoogle({
        model: "gemini-2.5-flash",
        platformType: "gcp",
        location,
        apiClient,
      });

      await llm.invoke("What is 1+1?");

      expect(apiClient.request.url).toBe(
        `https://aiplatform.${location}.rep.googleapis.com/v1beta1/projects/unknown-project-id/locations/${location}/publishers/google/models/gemini-2.5-flash:generateContent`
      );
    }
  );

  test("handleLLMEnd exposes camelCase tokenUsage for invoke", async () => {
    let callbackResult: LLMResult | undefined;

    const llm = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient: new MockApiClient({
        fileName: "gemini-chat-001.json",
      }),
      callbacks: [
        {
          async handleLLMEnd(output: LLMResult) {
            callbackResult = output;
          },
        },
      ],
    });

    const result = await llm.invoke("What is 1+1?");

    expect(callbackResult?.llmOutput?.tokenUsage).toEqual({
      promptTokens: 9,
      completionTokens: 36,
      totalTokens: 45,
    });
    expect(callbackResult?.llmOutput?.usageMetadata).toMatchObject({
      input_tokens: 9,
      output_tokens: 36,
      total_tokens: 45,
    });
    expect(result.response_metadata.tokenUsage).toEqual(
      callbackResult?.llmOutput?.tokenUsage
    );
  });

  test("mediaResolution uses scalar generation config value from constructor fields", async () => {
    const params: ChatGoogleParams = {
      model: "gemini-3-pro-preview",
      mediaResolution: "MEDIA_RESOLUTION_HIGH",
    };
    const llm = newChatGoogle({
      ...params,
      responseFile: "gemini-chat-001.json",
    });

    await llm.invoke("What is 1+1?");

    expect(recorder?.request?.body?.generationConfig?.mediaResolution).toEqual(
      "MEDIA_RESOLUTION_HIGH"
    );
  });

  test("mediaResolution uses scalar generation config value from call options", async () => {
    const llm = newChatGoogle({
      model: "gemini-3-pro-preview",
      responseFile: "gemini-chat-001.json",
    });

    await llm.invoke("What is 1+1?", {
      mediaResolution: "MEDIA_RESOLUTION_MEDIUM",
    });

    expect(recorder?.request?.body?.generationConfig?.mediaResolution).toEqual(
      "MEDIA_RESOLUTION_MEDIUM"
    );
  });

  test("detail maps to mediaResolution from constructor fields", async () => {
    const llm = newChatGoogle({
      model: "gemini-3-pro-preview",
      responseFile: "gemini-chat-001.json",
      detail: "high",
    });

    await llm.invoke("What is 1+1?");

    expect(recorder?.request?.body?.generationConfig?.mediaResolution).toEqual(
      "MEDIA_RESOLUTION_HIGH"
    );
  });

  test("detail auto leaves mediaResolution undefined from call options", async () => {
    const llm = newChatGoogle({
      model: "gemini-3-pro-preview",
      responseFile: "gemini-chat-001.json",
    });

    await llm.invoke("What is 1+1?", {
      detail: "auto",
    });

    expect(recorder?.request?.body?.generationConfig).not.toHaveProperty(
      "mediaResolution"
    );
  });

  test("mediaResolution takes precedence over detail", async () => {
    const llm = newChatGoogle({
      model: "gemini-3-pro-preview",
      responseFile: "gemini-chat-001.json",
      detail: "low",
      mediaResolution: "MEDIA_RESOLUTION_HIGH",
    });

    await llm.invoke("What is 1+1?", {
      detail: "auto",
      mediaResolution: "MEDIA_RESOLUTION_MEDIUM",
    });

    expect(recorder?.request?.body?.generationConfig?.mediaResolution).toEqual(
      "MEDIA_RESOLUTION_MEDIUM"
    );
  });

  test("passes abort signal to fetch in non-streaming invoke", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient,
    });
    const controller = new AbortController();
    await llm.invoke("Hello", { signal: controller.signal });
    expect(apiClient.request.signal.aborted).toBe(false);
    controller.abort();
    expect(apiClient.request.signal.aborted).toBe(true);
  });

  test("includes customHeaders on invoke requests", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const llm = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
      customHeaders: {
        "X-LC-Test": "invoke-value",
      },
    });
    await llm.invoke("What is 1+1?");
    expect(apiClient.request.headers.get("X-LC-Test")).toBe("invoke-value");
    expect(apiClient.request.headers.get("Content-Type")).toBe(
      "application/json"
    );
  });

  test("includes customHeaders on streaming requests", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-stream-001.txt",
      streaming: true,
    });
    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient,
      streaming: true,
      customHeaders: {
        "X-LC-Test": "stream-value",
      },
    });
    for await (const _chunk of await llm.stream("Why is the sky blue?")) {
      // consume stream so fetch completes
    }
    expect(apiClient.request.headers.get("X-LC-Test")).toBe("stream-value");
    expect(apiClient.request.headers.get("Content-Type")).toBe(
      "application/json"
    );
  });

  test("includes per-invocation customHeaders on invoke requests", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const llm = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    await llm.invoke("What is 1+1?", {
      customHeaders: {
        "X-Per-Call": "per-call-value",
      },
    });
    expect(apiClient.request.headers.get("X-Per-Call")).toBe("per-call-value");
    expect(apiClient.request.headers.get("Content-Type")).toBe(
      "application/json"
    );
  });

  test("per-invocation customHeaders override constructor headers", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const llm = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
      customHeaders: {
        "X-Shared": "constructor-value",
        "X-Constructor-Only": "stays",
      },
    });
    await llm.invoke("What is 1+1?", {
      customHeaders: {
        "X-Shared": "per-call-value",
        "X-Call-Only": "added",
      },
    });
    expect(apiClient.request.headers.get("X-Shared")).toBe("per-call-value");
    expect(apiClient.request.headers.get("X-Constructor-Only")).toBe("stays");
    expect(apiClient.request.headers.get("X-Call-Only")).toBe("added");
    expect(apiClient.request.headers.get("Content-Type")).toBe(
      "application/json"
    );
  });

  test("includes per-invocation customHeaders on streaming requests", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-stream-001.txt",
      streaming: true,
    });
    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient,
      streaming: true,
    });
    for await (const _chunk of await llm.stream("Why is the sky blue?", {
      customHeaders: {
        "X-Per-Call": "stream-per-call",
      },
    })) {
      // consume stream so fetch completes
    }
    expect(apiClient.request.headers.get("X-Per-Call")).toBe("stream-per-call");
    expect(apiClient.request.headers.get("Content-Type")).toBe(
      "application/json"
    );
  });

  test("surfaces JSON error bodies from GCP streaming responses labeled as text/event-stream", async () => {
    const apiClient = new MockErrorApiClient({
      status: 400,
      statusText: "Bad Request",
      headers: {
        "content-type": "text/event-stream",
      },
      bodyText: JSON.stringify({
        error: {
          message:
            "Invalid JSON payload received. Unknown name \"const\" at 'tools[0]'",
        },
      }),
    });

    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      platformType: "gcp",
      streaming: true,
      apiClient,
    });

    let caughtError: unknown;
    try {
      await llm.invoke("What is 1+1?");
    } catch (error) {
      caughtError = error;
    }

    expect(apiClient.request.url).toContain("streamGenerateContent?alt=sse");
    expect(apiClient.request.url).toContain("aiplatform.googleapis.com");
    expect(caughtError).toBeInstanceOf(RequestError);
    expect((caughtError as RequestError).message).toContain(
      'Unknown name "const"'
    );
    expect((caughtError as RequestError).message).not.toContain(
      "Request failed with status code 400"
    );
  });

  test("retries wait-style 429 responses through AsyncCaller in non-streaming invoke", async () => {
    const apiClient = new MockErrorApiClient({
      status: 429,
      statusText: "Too Many Requests",
      headers: {
        "retry-after": "1",
      },
      bodyText: JSON.stringify({
        error: {
          message: "Rate limit exceeded, retry after 1 second",
        },
      }),
    });

    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient,
      maxRetries: 1,
    });

    await expect(llm.invoke("Hello")).rejects.toBeInstanceOf(RequestError);
    expect(apiClient.calls).toBe(2);
  });

  test("does not retry quota-style 429 responses through AsyncCaller", async () => {
    const apiClient = new MockErrorApiClient({
      status: 429,
      statusText: "Too Many Requests",
      headers: {
        "retry-after": "120",
      },
      bodyText: JSON.stringify({
        error: {
          message: "Usage quota exceeded",
        },
      }),
    });

    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient,
      maxRetries: 3,
    });

    await expect(llm.invoke("Hello")).rejects.toMatchObject({
      name: "RequestError",
      rateLimitType: "stop",
    });
    expect(apiClient.calls).toBe(1);
  });

  test("getLsParams normalizes provider and includes model metadata for web and node", () => {
    const webApiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const webModel = new ChatGoogle({
      model: "gemini-2.5-flash",
      apiClient: webApiClient,
      temperature: 0.25,
      maxOutputTokens: 256,
      platformType: "gai",
    });

    expect(webModel.getLsParams({ stop: ["END"] })).toEqual({
      ls_provider: "google_genai",
      ls_model_name: "gemini-2.5-flash",
      ls_model_type: "chat",
      ls_temperature: 0.25,
      ls_max_tokens: 256,
      ls_stop: ["END"],
    });

    const nodeApiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const nodeModel = new ChatGoogleNode({
      model: "gemini-2.5-pro",
      apiClient: nodeApiClient,
      temperature: 0.5,
      maxOutputTokens: 512,
      platformType: "gai",
    });

    expect(nodeModel.getLsParams({ stop: ["STOP"] })).toEqual({
      ls_provider: "google_genai",
      ls_model_name: "gemini-2.5-pro",
      ls_model_type: "chat",
      ls_temperature: 0.5,
      ls_max_tokens: 512,
      ls_stop: ["STOP"],
    });

    const vertexApiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const vertexModel = new ChatGoogleNode({
      model: "gemini-2.5-flash",
      apiClient: vertexApiClient,
      temperature: 0.3,
      maxOutputTokens: 1024,
      vertexai: true,
    });

    expect(vertexModel.getLsParams({ stop: ["DONE"] })).toEqual({
      ls_provider: "google_vertexai",
      ls_model_name: "gemini-2.5-flash",
      ls_model_type: "chat",
      ls_temperature: 0.3,
      ls_max_tokens: 1024,
      ls_stop: ["DONE"],
    });
  });

  type TestReasoning = {
    model: string;
    maxReasoningTokens?: number;
    reasoningEffort?: string;
    expectIncludeThoughts?: boolean;
    expectThinkingBudget?: number;
    expectThinkingLevel?: Gemini.ThinkingLevel;
  };

  const testReasoning25Tokens: TestReasoning[] = [
    {
      model: "gemini-2.5-pro",
      maxReasoningTokens: -1,
      expectIncludeThoughts: true,
      expectThinkingBudget: -1,
    },
    {
      model: "gemini-2.5-pro",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingBudget: 128,
    },
    {
      model: "gemini-2.5-pro",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingBudget: 1000,
    },
    {
      model: "gemini-2.5-flash",
      maxReasoningTokens: -1,
      expectIncludeThoughts: true,
      expectThinkingBudget: -1,
    },
    {
      model: "gemini-2.5-flash",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingBudget: 0,
    },
    {
      model: "gemini-2.5-flash",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingBudget: 1000,
    },
    {
      model: "gemini-2.5-flash-lite",
      maxReasoningTokens: -1,
      expectIncludeThoughts: false,
      expectThinkingBudget: -1,
    },
    {
      model: "gemini-2.5-flash-lite",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingBudget: 0,
    },
    {
      model: "gemini-2.5-flash-lite",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingBudget: 1000,
    },
  ];
  const testReasoning3Tokens: TestReasoning[] = [
    {
      model: "gemini-3-pro-image",
      maxReasoningTokens: -1,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3-pro-image",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      maxReasoningTokens: 8000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      maxReasoningTokens: 20000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.1-pro-preview",
      maxReasoningTokens: -1,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.1-pro-preview",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-pro-preview",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-pro-preview",
      maxReasoningTokens: 8000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3.1-pro-preview",
      maxReasoningTokens: 20000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3-flash",
      maxReasoningTokens: -1,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3-flash",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3-flash",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-flash",
      maxReasoningTokens: 8000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3-flash",
      maxReasoningTokens: 20000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.1-flash-lite",
      maxReasoningTokens: -1,
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3.1-flash-lite",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3.1-flash-lite",
      maxReasoningTokens: 1000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-flash-lite",
      maxReasoningTokens: 8000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3.1-flash-lite",
      maxReasoningTokens: 20000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.5-flash-lite",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3.6-flash",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3.7-flash",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.8-flash",
      maxReasoningTokens: 0,
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.8-flash",
      maxReasoningTokens: 8000,
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
  ];
  const testReasoning25Effort: TestReasoning[] = [
    {
      model: "gemini-2.5-pro",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingBudget: 128,
    },
    {
      model: "gemini-2.5-pro",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingBudget: 1024,
    },
    {
      model: "gemini-2.5-pro",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingBudget: 8 * 1024,
    },
    {
      model: "gemini-2.5-pro",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingBudget: 32 * 1024,
    },
    {
      model: "gemini-2.5-flash",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingBudget: 0,
    },
    {
      model: "gemini-2.5-flash",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingBudget: 1024,
    },
    {
      model: "gemini-2.5-flash",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingBudget: 8 * 1024,
    },
    {
      model: "gemini-2.5-flash",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingBudget: 24 * 1024,
    },
    {
      model: "gemini-2.5-flash-lite",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingBudget: 0,
    },
    {
      model: "gemini-2.5-flash-lite",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingBudget: 1024,
    },
    {
      model: "gemini-2.5-flash-lite",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingBudget: 8 * 1024,
    },
    {
      model: "gemini-2.5-flash-lite",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingBudget: 24 * 1024,
    },
  ];
  const testReasoning3Effort: TestReasoning[] = [
    {
      model: "gemini-3-pro-image",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-pro-image",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3-flash",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3-flash",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3-flash",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3-flash",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.1-flash-lite",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-3.1-flash-lite",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.1-flash-lite",
      reasoningEffort: "medium",
      expectIncludeThoughts: true,
      expectThinkingLevel: "MEDIUM",
    },
    {
      model: "gemini-3.1-flash-lite",
      reasoningEffort: "high",
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-3.8-flash",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "LOW",
    },
    {
      model: "gemini-3.8-flash",
      reasoningEffort: "low",
      expectIncludeThoughts: true,
      expectThinkingLevel: "LOW",
    },
  ];

  const testReasoning4Effort: TestReasoning[] = [
    {
      model: "gemini-4-carbon",
      reasoningEffort: "xhigh",
      expectIncludeThoughts: true,
      expectThinkingLevel: "HIGH",
    },
    {
      model: "gemini-4-hydrogen",
      reasoningEffort: "xhigh",
      expectIncludeThoughts: true,
      expectThinkingLevel: "XHIGH",
    },
    {
      model: "gemini-4-neon",
      reasoningEffort: "xhigh",
      expectIncludeThoughts: true,
      expectThinkingLevel: "XHIGH",
    },
    {
      model: "gemini-helium",
      reasoningEffort: "minimal",
      expectIncludeThoughts: false,
      expectThinkingLevel: "MINIMAL",
    },
    {
      model: "gemini-helium",
      reasoningEffort: "xhigh",
      expectIncludeThoughts: true,
      expectThinkingLevel: "XHIGH",
    },
  ];

  const testReasoning: TestReasoning[] = [
    ...testReasoning25Tokens,
    ...testReasoning3Tokens,
    ...testReasoning25Effort,
    ...testReasoning3Effort,
    ...testReasoning4Effort,
  ];

  describe.each(testReasoning)(
    "reasoning - $model - $maxReasoningTokens - $reasoningEffort",
    ({
      model,
      maxReasoningTokens,
      reasoningEffort,
      expectIncludeThoughts,
      expectThinkingBudget,
      expectThinkingLevel,
    }: TestReasoning) => {
      test("reasoning", async () => {
        const llm = newChatGoogle({
          model,
          responseFile: "gemini-chat-001.json",
          maxReasoningTokens,
          reasoningEffort,
        });
        await llm.invoke("What is 1+1?");
        const thinkingConfig: Gemini.ThinkingConfig =
          recorder?.request?.body?.generationConfig?.thinkingConfig;
        expect(thinkingConfig?.thinkingBudget).toEqual(expectThinkingBudget);
        expect(thinkingConfig?.thinkingLevel).toEqual(expectThinkingLevel);
        expect(thinkingConfig?.includeThoughts).toEqual(expectIncludeThoughts);
      });
    }
  );

  test("omits thinkingBudget 0 for gemini-2.5-flash on the Gemini API", async () => {
    const llm = newChatGoogle({
      model: "gemini-2.5-flash",
      responseFile: "gemini-chat-001.json",
      maxReasoningTokens: 0,
      platformType: "gai",
    });
    await llm.invoke("What is 1+1?");
    expect(
      recorder?.request?.body?.generationConfig?.thinkingConfig
    ).toBeUndefined();
  });

  describe("streaming usage_metadata", () => {
    test("each chunk carries delta usage_metadata that sums to correct totals", async () => {
      const llm = newChatGoogle({
        model: "gemini-2.5-flash",
        responseFile: "gemini-stream-001.txt",
        streaming: true,
      });

      const chunks: AIMessageChunk[] = [];
      for await (const chunk of await llm.stream("Why is the sky blue?")) {
        chunks.push(chunk);
      }

      const chunksWithUsage = chunks.filter(
        (c) => c.usage_metadata !== undefined
      );
      expect(chunksWithUsage.length).toBeGreaterThan(1);

      expect(chunksWithUsage[0].usage_metadata!.input_tokens).toBe(10);
      expect(chunksWithUsage[0].usage_metadata!.output_tokens).toBe(1);
      expect(chunksWithUsage[0].usage_metadata!.total_tokens).toBe(11);

      expect(chunksWithUsage[1].usage_metadata!.input_tokens).toBe(0);
      expect(chunksWithUsage[1].usage_metadata!.output_tokens).toBe(4);
      expect(chunksWithUsage[1].usage_metadata!.total_tokens).toBe(4);

      expect(chunksWithUsage[2].usage_metadata!.input_tokens).toBe(0);
      expect(chunksWithUsage[2].usage_metadata!.output_tokens).toBe(7);
      expect(chunksWithUsage[2].usage_metadata!.total_tokens).toBe(7);
    });

    test("concatenated stream chunks have correct (non-inflated) usage_metadata", async () => {
      const llm = newChatGoogle({
        model: "gemini-2.5-flash",
        responseFile: "gemini-stream-001.txt",
        streaming: true,
      });

      let res: AIMessageChunk | null = null;
      for await (const chunk of await llm.stream("Why is the sky blue?")) {
        if (!res) {
          res = chunk;
        } else {
          res = res.concat(chunk);
        }
      }

      expect(res).toBeDefined();
      expect(res!.usage_metadata).toBeDefined();
      expect(res!.usage_metadata!.input_tokens).toBe(10);
      expect(res!.usage_metadata!.output_tokens).toBe(12);
      expect(res!.usage_metadata!.total_tokens).toBe(22);
    });

    test("streamUsage false excludes usage_metadata from all chunks", async () => {
      const llm = newChatGoogle({
        model: "gemini-2.5-flash",
        responseFile: "gemini-stream-001.txt",
        streaming: true,
        streamUsage: false,
      });

      let res: AIMessageChunk | null = null;
      for await (const chunk of await llm.stream("Why is the sky blue?")) {
        if (!res) {
          res = chunk;
        } else {
          res = res.concat(chunk);
        }
      }

      expect(res).toBeDefined();
      expect(res!.usage_metadata).toBeUndefined();
    });
  });

  describe("llmOutput.tokenUsage across call styles (#11424)", () => {
    test("invoke(), streaming off", async () => {
      let callbackResult: LLMResult | undefined;
      const llm = new ChatGoogle({
        model: "gemini-3.8-flash",
        apiClient: new MockApiClient({ fileName: "gemini-chat-001.json" }),
        callbacks: [
          {
            async handleLLMEnd(output: LLMResult) {
              callbackResult = output;
            },
          },
        ],
      });

      const result = await llm.invoke("What is 1+1?");

      expect(callbackResult?.llmOutput?.tokenUsage).toEqual({
        promptTokens: result.usage_metadata!.input_tokens,
        completionTokens: result.usage_metadata!.output_tokens,
        totalTokens: result.usage_metadata!.total_tokens,
      });
    });

    test("invoke({streaming: true})", async () => {
      let callbackResult: LLMResult | undefined;
      const llm = new ChatGoogle({
        model: "gemini-3.8-flash",
        streaming: true,
        apiClient: new MockApiClient({
          fileName: "gemini-stream-001.txt",
          streaming: true,
        }),
        callbacks: [
          {
            async handleLLMEnd(output: LLMResult) {
              callbackResult = output;
            },
          },
        ],
      });

      const result = await llm.invoke("Why is the sky blue?");

      // Message-level usage_metadata is the concatenated, correct total.
      expect(result.usage_metadata).toMatchObject({
        input_tokens: 10,
        output_tokens: 12,
        total_tokens: 22,
      });

      // llmOutput.tokenUsage should agree with it.
      expect(callbackResult?.llmOutput?.tokenUsage).toEqual({
        promptTokens: 10,
        completionTokens: 12,
        totalTokens: 22,
      });
    });

    test(".stream()", async () => {
      let callbackResult: LLMResult | undefined;
      const llm = new ChatGoogle({
        model: "gemini-3.8-flash",
        apiClient: new MockApiClient({
          fileName: "gemini-stream-001.txt",
          streaming: true,
        }),
        callbacks: [
          {
            async handleLLMEnd(output: LLMResult) {
              callbackResult = output;
            },
          },
        ],
      });

      let res: AIMessageChunk | null = null;
      for await (const chunk of await llm.stream("Why is the sky blue?")) {
        res = res ? res.concat(chunk) : chunk;
      }

      expect(res?.usage_metadata).toMatchObject({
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
  });

  test("handleLLMNewToken is called for non-text streaming chunks", async () => {
    const execCodeChunk = {
      candidates: [
        {
          content: {
            parts: [
              {
                executableCode: {
                  language: "PYTHON",
                  code: "fib = []\na, b = 0, 1\nfor _ in range(10):\n    fib.append(a)\n    a, b = b, a + b\nprint(fib)\n",
                },
              },
            ],
            role: "model",
          },
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 19,
        candidatesTokenCount: 55,
        totalTokenCount: 155,
        promptTokensDetails: [{ modality: "TEXT", tokenCount: 19 }],
        thoughtsTokenCount: 81,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const execResultChunk = {
      candidates: [
        {
          content: {
            parts: [
              {
                codeExecutionResult: {
                  outcome: "OUTCOME_OK",
                  output: "[0, 1, 1, 2, 3, 5, 8, 13, 21, 34]\n",
                },
              },
            ],
            role: "model",
          },
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 19,
        candidatesTokenCount: 55,
        totalTokenCount: 155,
        promptTokensDetails: [{ modality: "TEXT", tokenCount: 19 }],
        thoughtsTokenCount: 81,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const textChunk = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: "The first 10 Fibonacci numbers are: 0, 1, 1, 2, 3, 5, 8, 13, 21, 34.",
              },
            ],
            role: "model",
          },
          finishReason: "STOP",
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 19,
        candidatesTokenCount: 97,
        totalTokenCount: 390,
        promptTokensDetails: [{ modality: "TEXT", tokenCount: 19 }],
        thoughtsTokenCount: 81,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const apiClient = new MockStreamingApiClient([
      execCodeChunk,
      execResultChunk,
      textChunk,
    ]);

    const newTokenCalls: { text: string; chunk: unknown }[] = [];

    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      streaming: true,
      apiClient,
      callbacks: [
        {
          handleLLMNewToken(
            token: string,
            _idx,
            _runId,
            _parentRunId,
            _tags,
            fields
          ) {
            newTokenCalls.push({ text: token, chunk: fields?.chunk });
          },
        },
      ],
    });

    await llm.invoke("Calculate fibonacci numbers");

    expect(newTokenCalls.length).toBe(3);

    const nonTextCalls = newTokenCalls.filter((c) => c.text === "");
    expect(nonTextCalls).toHaveLength(2);
    expect(nonTextCalls[0]?.chunk).toBeDefined();
    expect(nonTextCalls[1]?.chunk).toBeDefined();

    const textCall = newTokenCalls.find((c) => c.text.includes("Fibonacci"));
    expect(textCall).toBeDefined();
  });

  test("handleLLMNewToken is called for inlineData streaming chunks", async () => {
    const execCodeChunk = {
      candidates: [
        {
          content: {
            parts: [
              {
                executableCode: {
                  language: "PYTHON",
                  code: "import matplotlib.pyplot as plt\nx = range(-10, 11)\ny = [i**2 for i in x]\nplt.plot(x, y)\nplt.savefig('plot.png')\nprint('done')\n",
                },
              },
            ],
            role: "model",
          },
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 22,
        candidatesTokenCount: 206,
        totalTokenCount: 443,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const resultWithImageChunk = {
      candidates: [
        {
          content: {
            parts: [
              {
                codeExecutionResult: {
                  outcome: "OUTCOME_OK",
                  output: "done\n",
                },
              },
              {
                inlineData: {
                  mimeType: "image/png",
                  data: "iVBORw0KGgoAAAANSUhEUg==", // truncated base64
                },
              },
            ],
            role: "model",
          },
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 22,
        candidatesTokenCount: 206,
        totalTokenCount: 443,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const textChunk = {
      candidates: [
        {
          content: {
            parts: [{ text: "Here is the plot of y = x^2." }],
            role: "model",
          },
          finishReason: "STOP",
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: 22,
        candidatesTokenCount: 220,
        totalTokenCount: 500,
      },
      modelVersion: "gemini-2.5-flash",
    };

    const apiClient = new MockStreamingApiClient([
      execCodeChunk,
      resultWithImageChunk,
      textChunk,
    ]);

    const newTokenCalls: { text: string; chunk: unknown }[] = [];

    const llm = new ChatGoogle({
      model: "gemini-2.5-flash",
      streaming: true,
      apiClient,
      callbacks: [
        {
          handleLLMNewToken(
            token: string,
            _idx,
            _runId,
            _parentRunId,
            _tags,
            fields
          ) {
            newTokenCalls.push({ text: token, chunk: fields?.chunk });
          },
        },
      ],
    });

    await llm.invoke("Plot y=x^2");

    expect(newTokenCalls.length).toBe(3);

    const nonTextCalls = newTokenCalls.filter((c) => c.text === "");
    expect(nonTextCalls).toHaveLength(2);
    expect(nonTextCalls[0]?.chunk).toBeDefined();
    expect(nonTextCalls[1]?.chunk).toBeDefined();

    const textCall = newTokenCalls.find((c) => c.text.includes("plot"));
    expect(textCall).toBeDefined();
  });
});

function makeSerializableSchema() {
  return {
    "~standard": {
      version: 1 as const,
      vendor: "test",
      validate: (value: unknown) => {
        const obj = value as Record<string, unknown>;
        if (
          typeof obj === "object" &&
          obj !== null &&
          typeof obj.name === "string"
        ) {
          return { value: obj };
        }
        return {
          issues: [{ message: "Expected object with string 'name' field" }],
        };
      },
      jsonSchema: {
        input: () => ({
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
        }),
        output: () => ({
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
        }),
      },
    },
  };
}

describe("withStructuredOutput with SerializableSchema", () => {
  test("functionCalling with valid output parses correctly", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(
      new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "call_123",
            name: "extract",
            args: { name: "Claude" },
          },
        ],
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "functionCalling",
    });

    const result = await structured.invoke("What is your name?");
    expect(result).toEqual({ name: "Claude" });
  });

  test("functionCalling with invalid output throws OutputParserException", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(
      new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "call_123",
            name: "extract",
            args: { wrong_field: 123 },
          },
        ],
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "functionCalling",
    });

    await expect(async () => {
      await structured.invoke("What is your name?");
    }).rejects.toThrow(OutputParserException);
  });

  test("functionCalling with custom name", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(
      new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "call_123",
            name: "PersonInfo",
            args: { name: "Alice" },
          },
        ],
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "functionCalling",
      name: "PersonInfo",
    });

    const result = await structured.invoke("Who is this?");
    expect(result).toEqual({ name: "Alice" });
  });

  test("functionCalling with includeRaw returns raw and parsed", async () => {
    const rawMessage = new AIMessage({
      content: "",
      tool_calls: [
        {
          id: "call_123",
          name: "extract",
          args: { name: "Bob" },
        },
      ],
    });
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(rawMessage);

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "functionCalling",
      includeRaw: true,
    });

    const result = await structured.invoke("Tell me a name");
    expect(result).toHaveProperty("raw");
    expect(result).toHaveProperty("parsed");
    expect(result.parsed).toEqual({ name: "Bob" });
  });

  test("jsonSchema with valid output parses correctly", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(
      new AIMessage({
        content: '{"name": "Eve"}',
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "jsonSchema",
    });

    const result = await structured.invoke("What is your name?");
    expect(result).toEqual({ name: "Eve" });
  });

  test("jsonSchema with invalid output throws OutputParserException", async () => {
    const apiClient = new MockApiClient({
      fileName: "gemini-chat-001.json",
    });
    const model = new ChatGoogle({
      model: "gemini-3-pro-preview",
      apiClient,
    });
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    vi.spyOn(model as any, "invoke").mockResolvedValue(
      new AIMessage({
        content: '{"wrong_field": 123}',
      })
    );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      method: "jsonSchema",
    });

    await expect(async () => {
      await structured.invoke("What is your name?");
    }).rejects.toThrow(OutputParserException);
  });
});

describe("withStructuredOutput type narrowing", () => {
  const model = new ChatGoogle({
    model: "gemini-2.5-flash",
    apiKey: "test",
  });

  const schema = z.object({
    name: z.string(),
    age: z.number(),
  });

  test("is pipeable with ChatPromptTemplate when includeRaw is false", () => {
    const prompt = ChatPromptTemplate.fromMessages([
      ["system", "Extract info."],
      ["human", "{input}"],
    ]);
    const structuredModel = model.withStructuredOutput(schema, {
      includeRaw: false,
    });
    const chain = prompt.pipe(structuredModel);
    assertType<Runnable>(chain);
  });

  test("is pipeable with ChatPromptTemplate when config is omitted", () => {
    const prompt = ChatPromptTemplate.fromMessages([
      ["system", "Extract info."],
      ["human", "{input}"],
    ]);
    const structuredModel = model.withStructuredOutput(schema);
    const chain = prompt.pipe(structuredModel);
    assertType<Runnable>(chain);
  });

  test("returns non-union type when includeRaw is false", () => {
    const result = model.withStructuredOutput(schema, { includeRaw: false });
    const _check: typeof result extends Runnable ? true : never = true;
    assertType<true>(_check);
  });

  test("returns non-union type when config is omitted", () => {
    const result = model.withStructuredOutput(schema);
    const _check: typeof result extends Runnable ? true : never = true;
    assertType<true>(_check);
  });
});

test.each([true, false])(
  "usage-only streaming respects streamUsage=%s",
  async (streamUsage) => {
    const llm = new ChatGoogle({
      model: "gemini-4-argon",
      streamUsage,
      apiClient: new MockStreamingApiClient([
        {
          candidates: [
            {
              content: { parts: [{ text: "Hello" }], role: "model" },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 5,
            candidatesTokenCount: 1,
            totalTokenCount: 6,
          },
        },
        {},
        {
          usageMetadata: {
            promptTokenCount: 5,
            candidatesTokenCount: 3,
            totalTokenCount: 8,
          },
        },
        {
          candidates: [],
          usageMetadata: {
            promptTokenCount: 5,
            candidatesTokenCount: 4,
            totalTokenCount: 9,
          },
        },
      ]),
    });
    const chunks: AIMessageChunk[] = [];
    for await (const chunk of await llm.stream("Hello")) chunks.push(chunk);
    expect(chunks).toHaveLength(streamUsage ? 3 : 1);
    expect(chunks[0].content).toBe("Hello");
    if (streamUsage) {
      expect(chunks[1].usage_metadata).toMatchObject({
        input_tokens: 0,
        output_tokens: 2,
        total_tokens: 2,
      });
      expect(chunks[2].usage_metadata).toMatchObject({
        input_tokens: 0,
        output_tokens: 1,
        total_tokens: 1,
      });
      expect(chunks.reduce((a, b) => a.concat(b)).usage_metadata).toMatchObject(
        { input_tokens: 5, output_tokens: 4, total_tokens: 9 }
      );
    } else {
      expect(chunks[0].usage_metadata).toBeUndefined();
    }
  }
);

describe("Section 3 handler invocationParams & response metadata", () => {
  test("GenerateContentApiHandler nests imageConfig and passes new GenContent parameters", () => {
    const llm = new ChatGoogle({
      model: "gemini-nano-banana-3",
      apiKey: "test-key",
      imageConfig: {
        aspect_ratio: "16:9",
        image_size: "4K",
        background: "transparent",
        task: "upscale",
        delivery: "inline",
        mime_type: "image/png",
      },
      responseMimeType: "text/plain",
      responseFormat: {
        image: {
          aspectRatio: "16:9",
          imageSize: "2k",
          mimeType: "image/png",
          background: "transparent",
        },
      },
      thinkingConfig: { includeThoughts: true, thinkingLevel: "HIGH" },
      audioTranscriptionConfig: { mode: "SMART", diarization: false },
      enableAffectiveDialog: true,
      translationConfig: {
        sourceLanguageCode: "en",
        targetLanguageCode: "es",
      },
      labels: { env: "test" },
      cacheControl: { mode: "OFF" },
      store: false,
    });

    const params = llm.invocationParams();
    expect(params).toMatchObject({
      labels: { env: "test" },
      cacheControl: { mode: "OFF" },
      store: false,
      generationConfig: {
        responseMimeType: "text/plain",
        responseFormat: {
          image: {
            aspectRatio: "ASPECT_RATIO_SIXTEEN_BY_NINE",
            imageSize: "IMAGE_SIZE_TWO_K",
            mimeType: "IMAGE_PNG",
          },
        },
        thinkingConfig: { includeThoughts: true, thinkingLevel: "HIGH" },
        audioTranscriptionConfig: { mode: "SMART", diarization: false },
        enableAffectiveDialog: true,
        translationConfig: {
          sourceLanguageCode: "en",
          targetLanguageCode: "es",
        },
        imageConfig: {
          aspectRatio: "16:9",
          imageSize: "4K",
          background: "TRANSPARENT",
          task: "UPSCALE",
        },
      },
    });
    // Ensure imageConfig fields are nested under generationConfig.imageConfig, not top-level generationConfig
    expect(params.generationConfig).not.toHaveProperty("aspectRatio");
    expect(params.generationConfig).not.toHaveProperty("background");
  });

  test("InteractionsApiHandler sends structured_speech_config and new Interactions parameters", () => {
    const llm = new ChatGoogle({
      model: "gemini-nano-banana-3",
      apiKey: "test-key",
      apiHandler: "interactions",
      speechConfig: {
        languageCode: "en-US",
        textNormalization: "ENABLED",
        voiceConfig: { voice: "Kore" },
      },
      responseFormat: {
        image: {
          aspectRatio: "1:1",
          imageSize: "2k",
          mimeType: "IMAGE/PNG",
          background: "TRANSPARENT",
        },
      },
      imageConfig: { task: "UPSCALE" },
      streamFunctionCallArguments: true,
      transcriptionConfig: { mode: "smart" },
      videoConfig: { task: "text_to_video" },
      labels: { team: "ml" },
      maxTotalTokens: "10000",
      store: true,
    });

    const params = llm.invocationParams();
    expect(params).toMatchObject({
      model: "gemini-nano-banana-3",
      labels: { team: "ml" },
      max_total_tokens: "10000",
      store: true,
      response_format: {
        type: "image",
        aspect_ratio: "1:1",
        image_size: "2K",
        mime_type: "image/png",
        background: "transparent",
      },
      generation_config: {
        image_config: { task: "upscale" },
        structured_speech_config: {
          speakers: [{ voice: "Kore", language: "en-US" }],
          text_normalization: "enabled",
        },
        stream_function_call_arguments: true,
        transcription_config: { mode: "smart" },
        video_config: { task: "text_to_video" },
      },
    });
    expect(params.generation_config).not.toHaveProperty("speech_config");
  });
});
