import { describe, expect, test, vi } from "vitest";

import { ChatFireworks } from "../chat_models.js";

describe("ChatFireworks", () => {
  test("exposes assistant refusals in contentBlocks", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        id: "chatcmpl-refusal",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: null,
              refusal: "Cannot comply",
            },
          },
        ],
      })
    );
    const model = new ChatFireworks({
      apiKey: "fake-key",
      configuration: { fetch },
    });

    const reply = await model.invoke("Hello");

    expect(reply.contentBlocks).toEqual([
      { type: "refusal", refusal: "Cannot comply" },
    ]);
  });

  test("supports string model shorthand", () => {
    const model = new ChatFireworks(
      "accounts/fireworks/models/firefunction-v2",
      {
        apiKey: "test-api-key",
        temperature: 0.2,
      }
    );

    expect(model.model).toBe("accounts/fireworks/models/firefunction-v2");
    expect(model.temperature).toBe(0.2);
  });

  test("uses LangSmith Gateway environment configuration", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("FIREWORKS_API_BASE", "");
    vi.stubEnv("FIREWORKS_BASE_URL", "");
    vi.stubEnv("FIREWORKS_API_KEY", "provider-key");
    try {
      const model = new ChatFireworks();

      expect(model.apiKey).toBe("gateway-key");
      expect(model.clientConfig.baseURL).toBe(
        "https://gateway.smith.langchain.com/fireworks"
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("prefers the Fireworks base URL environment configuration", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("FIREWORKS_API_BASE", "");
    vi.stubEnv("FIREWORKS_BASE_URL", "https://fireworks.example.com/v1");
    vi.stubEnv("FIREWORKS_API_KEY", "provider-key");
    try {
      const model = new ChatFireworks();

      expect(model.apiKey).toBe("provider-key");
      expect(model.clientConfig.baseURL).toBe(
        "https://fireworks.example.com/v1"
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("serializes with Fireworks secret aliases", () => {
    const model = new ChatFireworks({
      apiKey: "test-api-key",
      model: "accounts/fireworks/models/firefunction-v2",
    });

    expect(JSON.stringify(model)).toContain(
      '"id":["langchain","chat_models","fireworks","ChatFireworks"]'
    );
    expect(JSON.stringify(model)).toContain('"FIREWORKS_API_KEY"');
    expect(JSON.stringify(model)).not.toContain("test-api-key");
  });

  test("completionWithRetry strips unsupported parameters", async () => {
    const model = new ChatFireworks({
      apiKey: "test-api-key",
    });

    const parentPrototype = Object.getPrototypeOf(
      Object.getPrototypeOf(model)
    ) as {
      completionWithRetry: (
        request: Record<string, unknown>,
        options?: unknown
      ) => Promise<unknown>;
    };

    const spy = vi
      .spyOn(parentPrototype, "completionWithRetry")
      .mockResolvedValue({} as never);

    await model.completionWithRetry({
      model: "accounts/fireworks/models/firefunction-v2",
      messages: [],
      stream: false,
      frequency_penalty: 1,
      presence_penalty: 1,
      logit_bias: { "1": 1 },
      functions: [],
    });

    const capturedRequest = spy.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined;

    expect(capturedRequest?.frequency_penalty).toBeUndefined();
    expect(capturedRequest?.presence_penalty).toBeUndefined();
    expect(capturedRequest?.logit_bias).toBeUndefined();
    expect(capturedRequest?.functions).toBeUndefined();
  });
});
