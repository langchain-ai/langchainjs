import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { load } from "@langchain/core/load";
import type { Serialized } from "@langchain/core/load/serializable";
import type { GoogleAbstractedClient } from "../auth.js";
import { ChatGoogleBase } from "../chat_models.js";
import { GoogleBaseLLM } from "../llms.js";
import type { GoogleAIBaseLLMInput } from "../types.js";
import { authOptions, MockClient, MockClientAuthInfo } from "./mock.js";

class ChatGoogle extends ChatGoogleBase<MockClientAuthInfo> {
  buildAbstractedClient(
    fields?: GoogleAIBaseLLMInput<MockClientAuthInfo>
  ): GoogleAbstractedClient {
    return new MockClient(authOptions(fields));
  }
}

class GoogleLLM extends GoogleBaseLLM<MockClientAuthInfo> {
  buildAbstractedClient(
    fields?: GoogleAIBaseLLMInput<MockClientAuthInfo>
  ): GoogleAbstractedClient {
    return new MockClient(authOptions(fields));
  }
}

const importMap = {
  chat_models__google: { ChatGoogle },
  llms__googlellm: { GoogleLLM },
};

const mockFetch = vi.fn<typeof fetch>();

describe.each([
  ["ChatGoogle", ChatGoogle],
  ["GoogleLLM", GoogleLLM],
])("%s serialization", (_name, Model) => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockImplementation(async () =>
      Response.json([
        {
          candidates: [
            {
              content: { role: "model", parts: [{ text: "Hi" }] },
              finishReason: "STOP",
            },
          ],
        },
      ])
    );
  });

  afterEach(() => {
    mockFetch.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("replaces apiKey with a secret that load() resolves", async () => {
    const json = JSON.stringify(
      new Model({ model: "gemini-2.5-pro", apiKey: "test-key" })
    );
    expect(json).not.toContain("test-key");
    expect(JSON.parse(json).kwargs.api_key).toEqual({
      lc: 1,
      type: "secret",
      id: ["GOOGLE_API_KEY"],
    });

    const loaded = await load<ChatGoogle | GoogleLLM>(json, {
      secretsMap: { GOOGLE_API_KEY: "test-key" },
      importMap,
    });
    await loaded.invoke("Hello");
    const headers = new Headers(mockFetch.mock.calls[0][1]?.headers);
    expect(headers.get("x-goog-api-key")).toBe("test-key");
  });

  test("adds no secret when apiKey is not passed", () => {
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
    const model = new Model({ model: "gemini-2.5-pro" });
    expect(JSON.parse(JSON.stringify(model)).kwargs).not.toHaveProperty(
      "api_key"
    );
  });

  test.each([
    ["the constructor", { apiKey: "test-key" }],
    ["the environment", {}],
  ])("gives callbacks no key taken from %s", async (_source, fields) => {
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
    const serialized: Serialized[] = [];
    const record = (llm: Serialized) => {
      serialized.push(llm);
    };
    const model = new Model({ model: "gemini-2.5-pro", ...fields });
    await model.invoke("Hello", {
      callbacks: [{ handleLLMStart: record, handleChatModelStart: record }],
    });
    expect(serialized.length).toBeGreaterThan(0);
    expect(JSON.stringify(serialized)).not.toContain("test-key");
  });
});
