import { afterEach, describe, expect, test, vi } from "vitest";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ChatGoogleGenerativeAI } from "../chat_models.js";

describe("ChatGoogleGenerativeAI LangSmith gateway", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("routes through the gateway Gemini path via env config", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("GOOGLE_API_KEY", "provider-key");

    const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });

    expect(model.apiKey).toBe("gateway-key");
    expect(model.baseUrl).toBe("https://gateway.smith.langchain.com/gemini");
  });

  test("supports a custom gateway root", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "https://gw.example.com/");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("GOOGLE_API_KEY", "provider-key");

    const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });

    expect(model.baseUrl).toBe("https://gw.example.com/gemini");
  });

  test("falls back to LANGSMITH_API_KEY for the gateway key", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "");
    vi.stubEnv("LANGSMITH_API_KEY", "ls-key");
    vi.stubEnv("GOOGLE_API_KEY", "provider-key");

    const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });

    expect(model.apiKey).toBe("ls-key");
  });

  test("an explicit baseUrl suppresses gateway routing", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("GOOGLE_API_KEY", "provider-key");

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-2.5-flash",
      baseUrl: "https://my.proxy.example.com",
    });

    expect(model.baseUrl).toBe("https://my.proxy.example.com");
    expect(model.apiKey).toBe("provider-key");
  });

  test("an explicit apiKey wins over the gateway key", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-2.5-flash",
      apiKey: "user-key",
    });

    expect(model.apiKey).toBe("user-key");
    expect(model.baseUrl).toBe("https://gateway.smith.langchain.com/gemini");
  });

  test("no gateway: falls back to GEMINI_API_KEY when GOOGLE_API_KEY is unset", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "gemini-env-key");

    const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });

    expect(model.apiKey).toBe("gemini-env-key");
    expect(model.baseUrl).toBeUndefined();
  });

  test("useCachedContent preserves the gateway baseUrl", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");

    const spy = vi
      .spyOn(
        GoogleGenerativeAI.prototype,
        "getGenerativeModelFromCachedContent"
      )
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .mockReturnValue({} as any);

    try {
      const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });
      model.useCachedContent({ name: "cached/abc" } as never);

      const requestOptions = spy.mock.calls[0]?.[2];
      expect(requestOptions?.baseUrl).toBe(
        "https://gateway.smith.langchain.com/gemini"
      );
      expect(requestOptions?.apiClient).toBe(
        `langchainjs-google-genai/${__PKG_VERSION__}`
      );
      expect(requestOptions?.customHeaders).toEqual({
        "User-Agent": `langchainjs-google-genai/${__PKG_VERSION__}`,
      });
      expect(requestOptions?.customHeaders).not.toHaveProperty(
        "x-goog-api-client"
      );
    } finally {
      spy.mockRestore();
    }
  });

  test("useCachedContent lets an explicit baseUrl win over the gateway", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");

    const spy = vi
      .spyOn(
        GoogleGenerativeAI.prototype,
        "getGenerativeModelFromCachedContent"
      )
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .mockReturnValue({} as any);

    try {
      const model = new ChatGoogleGenerativeAI({ model: "gemini-2.5-flash" });
      model.useCachedContent({ name: "cached/abc" } as never, undefined, {
        baseUrl: "https://explicit.example.com",
        apiClient: "custom-client/1.0",
      });

      const requestOptions = spy.mock.calls[0]?.[2];
      expect(requestOptions?.baseUrl).toBe("https://explicit.example.com");
      expect(requestOptions?.apiClient).toBe(
        `langchainjs-google-genai/${__PKG_VERSION__} custom-client/1.0`
      );
    } finally {
      spy.mockRestore();
    }
  });
});
