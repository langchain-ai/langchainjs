import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatGrok, ChatXAI, ChatXAIResponses } from "../index.js";

const models = [
  ["ChatXAI", (fields?: { apiKey?: string }) => new ChatXAI(fields)],
  ["ChatGrok", (fields?: { apiKey?: string }) => new ChatGrok(fields)],
  [
    "ChatXAIResponses",
    (fields?: { apiKey?: string }) => new ChatXAIResponses(fields),
  ],
] as const;

beforeEach(() => {
  vi.stubEnv("XAI_API_KEY", "");
  vi.stubEnv("GROK_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(models)("%s API key", (_name, create) => {
  test("uses the apiKey field over both environment variables", () => {
    vi.stubEnv("XAI_API_KEY", "xai-env-key");
    vi.stubEnv("GROK_API_KEY", "grok-env-key");

    expect(create({ apiKey: "field-key" }).apiKey).toBe("field-key");
  });

  test("uses XAI_API_KEY over GROK_API_KEY", () => {
    vi.stubEnv("XAI_API_KEY", "xai-env-key");
    vi.stubEnv("GROK_API_KEY", "grok-env-key");

    expect(create().apiKey).toBe("xai-env-key");
  });

  test("uses GROK_API_KEY when XAI_API_KEY is not set", () => {
    vi.stubEnv("GROK_API_KEY", "grok-env-key");

    expect(create().apiKey).toBe("grok-env-key");
  });

  test("throws when no key is set", () => {
    expect(() => create()).toThrow(
      "xAI API key not found. Please set the XAI_API_KEY or GROK_API_KEY environment variable"
    );
  });

  test("does not serialize a key from either source", () => {
    vi.stubEnv("GROK_API_KEY", "grok-env-key");

    const serialized = [
      JSON.stringify(create()),
      JSON.stringify(create({ apiKey: "field-key" })),
    ].join();

    expect(serialized).not.toContain("grok-env-key");
    expect(serialized).not.toContain("field-key");
  });
});

test.each([
  ["Responses", {}, "https://api.x.ai/v1/responses"],
  [
    "Chat Completions",
    { useResponsesApi: false },
    "https://api.x.ai/v1/chat/completions",
  ],
] as const)(
  "ChatGrok sends the GROK_API_KEY value to the %s API",
  async (_api, fields, url) => {
    vi.stubEnv("GROK_API_KEY", "grok-env-key");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response("{}", { status: 400 })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      new ChatGrok({ maxRetries: 0, ...fields }).invoke("hi")
    ).rejects.toThrow();

    expect(String(fetchMock.mock.calls[0][0])).toBe(url);
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")
    ).toBe("Bearer grok-env-key");
  }
);
