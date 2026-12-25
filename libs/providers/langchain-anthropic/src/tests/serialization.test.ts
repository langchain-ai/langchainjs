import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { load } from "@langchain/core/load";
import type { Serialized } from "@langchain/core/load/serializable";
import { ChatAnthropic, type ChatAnthropicInput } from "../chat_models.js";

const secret = (id: string) => ({ lc: 1, type: "secret", id: [id] });

const kwargsOf = (fields: ChatAnthropicInput) =>
  JSON.parse(JSON.stringify(new ChatAnthropic(fields))).kwargs;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  vi.stubEnv("LANGSMITH_GATEWAY", "false");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("credentials in clientOptions are serialized as secrets that load() resolves", async () => {
  const clientOptions = {
    apiKey: "test-key",
    authToken: "test-token",
    timeout: 1234,
  };
  const json = JSON.stringify(
    new ChatAnthropic({ apiKey: "test-key", clientOptions })
  );
  expect(json).not.toContain("test-key");
  expect(json).not.toContain("test-token");
  expect(JSON.parse(json).kwargs.client_options).toEqual({
    apiKey: secret("ANTHROPIC_API_KEY"),
    authToken: secret("ANTHROPIC_AUTH_TOKEN"),
    timeout: 1234,
  });

  const loaded = await load<ChatAnthropic>(json, {
    secretsMap: {
      ANTHROPIC_API_KEY: "test-key",
      ANTHROPIC_AUTH_TOKEN: "test-token",
    },
    importMap: { chat_models__anthropic: { ChatAnthropic } },
  });
  expect(loaded.clientOptions).toEqual(clientOptions);
});

test("a model without credentials in clientOptions gets no extra secret", () => {
  expect(kwargsOf({ apiKey: "test-key" })).not.toHaveProperty("client_options");

  const clientOptions = { apiKey: null, authToken: null, timeout: 1234 };
  expect(
    kwargsOf({ apiKey: "test-key", clientOptions }).client_options
  ).toEqual(clientOptions);
});

test("callbacks do not receive clientOptions.authToken", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-haiku-4-5",
      content: [{ type: "text", text: "Hi" }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    })
  );
  const serialized: Serialized[] = [];
  const model = new ChatAnthropic({
    model: "claude-haiku-4-5",
    // Frozen, because serialization must not write to the caller's object.
    clientOptions: Object.freeze({ authToken: "test-token", fetch }),
    createClient: (options) => new Anthropic(options),
  });
  await model.invoke("Hello", {
    callbacks: [
      {
        handleChatModelStart(llm: Serialized) {
          serialized.push(llm);
        },
      },
    ],
  });

  const headers = new Headers(fetch.mock.calls[0][1]?.headers);
  expect(headers.get("authorization")).toBe("Bearer test-token");
  expect(serialized).toHaveLength(1);
  expect(JSON.stringify(serialized)).not.toContain("test-token");
});
