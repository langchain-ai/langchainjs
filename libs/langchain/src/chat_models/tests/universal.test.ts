import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatOpenAI } from "@langchain/openai";
import type { ChatAnthropic } from "@langchain/anthropic";

import { FakeListChatModel } from "@langchain/core/utils/testing";
import { z } from "zod/v4";

import { _inferModelProvider, initChatModel } from "../universal.js";

const LANGSMITH_ENVIRONMENT_VARIABLES = [
  "LANGSMITH_GATEWAY",
  "LANGSMITH_GATEWAY_API_KEY",
  "LANGSMITH_API_KEY",
];

describe("_inferModelProvider", () => {
  it.each(["gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol"])(
    "infers openai for %s",
    (model) => {
      expect(_inferModelProvider(model)).toBe("openai");
    }
  );
});

describe("Will appropriately infer a model profiles", () => {
  it("when provided a profile", async () => {
    const model = await initChatModel("gpt-4o-mini", {
      profile: {
        maxInputTokens: 100000,
      },
    });
    expect(model.profile.maxInputTokens).toBe(100000);
  });

  it("when it should be inferred from the model instance", async () => {
    const model = await initChatModel("gpt-4o-mini", {
      temperature: 0,
    });
    expect(model.profile.maxInputTokens).toBeDefined();
  });
});

describe("initChatModel configurableFields", () => {
  const swap = {
    configurable: { model: "claude-sonnet-4-5", modelProvider: "anthropic" },
  };

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ignores runtime model overrides when configurableFields is not set", async () => {
    const model = await initChatModel("openai:gpt-4o-mini");
    const chat = (await model._getModelInstance(swap)) as ChatOpenAI;

    expect(chat._llmType()).toBe("openai");
    expect(chat.model).toBe("gpt-4o-mini");
  });

  it("applies runtime model overrides for explicit configurableFields", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      configurableFields: ["model", "modelProvider"],
    });
    const chat = (await model._getModelInstance(swap)) as ChatAnthropic;

    expect(chat._llmType()).toBe("anthropic");
    expect(chat.model).toBe("claude-sonnet-4-5");
  });
});

describe("initChatModel LangSmith provider", () => {
  beforeEach(() => {
    for (const name of LANGSMITH_ENVIRONMENT_VARIABLES) {
      vi.stubEnv(name, "");
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the default gateway and gateway API key", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3");
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.model).toBe("moonshotai/kimi-k3");
    expect(chat.clientConfig.baseURL).toBe(
      "https://gateway.smith.langchain.com/v1"
    );
    expect(chat.apiKey).toBe("gateway-key");
    expect(chat.useResponsesApi).toBe(true);
  });

  it("falls back to the LangSmith API key", async () => {
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3");
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.apiKey).toBe("langsmith-key");
  });

  it("uses a custom gateway URL and always enables the Responses API", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "https://eu.gateway.example.com/");
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("moonshotai/kimi-k3", {
      modelProvider: "langsmith",
      useResponsesApi: false,
    });
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.clientConfig.baseURL).toBe("https://eu.gateway.example.com/v1");
    expect(chat.apiKey).toBe("langsmith-key");
    expect(chat.useResponsesApi).toBe(true);
  });

  it("preserves explicit gateway configuration", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "https://eu.gateway.example.com");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3", {
      apiKey: "explicit-key",
      configuration: {
        baseURL: "https://apac.gateway.example.com/v1",
      },
    });
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.clientConfig.baseURL).toBe(
      "https://apac.gateway.example.com/v1"
    );
    expect(chat.apiKey).toBe("explicit-key");
  });
});

class RecordingChatModel extends FakeListChatModel {
  fields: Record<string, unknown>;

  constructor(fields: Record<string, unknown>) {
    super({ responses: ['{"answer":"from override"}'] });
    this.fields = fields;
  }
}

describe("initChatModel providers", () => {
  const providers = { "google-vertexai": RecordingChatModel };

  it("uses the class given for a provider prefix", async () => {
    const model = await initChatModel("google-vertexai:gemini-2.5-flash", {
      providers,
      location: "us-central1",
    });
    const chat = await model._getModelInstance();

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect((chat as RecordingChatModel).fields).toEqual({
      model: "gemini-2.5-flash",
      location: "us-central1",
    });
  });

  it("uses the class for an inferred provider", async () => {
    const model = await initChatModel("gemini-2.5-flash", { providers });

    expect(await model._getModelInstance()).toBeInstanceOf(RecordingChatModel);
  });

  it("uses the class for an explicit modelProvider", async () => {
    const model = await initChatModel("gemini-2.5-flash", {
      modelProvider: "google-vertexai",
      providers,
    });

    expect(await model._getModelInstance()).toBeInstanceOf(RecordingChatModel);
  });

  it("accepts a provider that isn't built in", async () => {
    const model = await initChatModel("acme:my-model", {
      providers: { acme: RecordingChatModel },
    });
    const chat = (await model._getModelInstance()) as RecordingChatModel;

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect(chat.fields.model).toBe("my-model");
  });

  it("keeps the built-in class for other providers", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      providers,
      apiKey: "test-key",
    });

    expect((await model._getModelInstance()).getName()).toBe("ChatOpenAI");
  });

  it("ignores inherited keys", async () => {
    await expect(
      initChatModel("toString:my-model", { providers })
    ).rejects.toThrow("Unable to infer model provider");
    await expect(
      initChatModel("my-model", { modelProvider: "toString", providers })
    ).rejects.toThrow("Unsupported { modelProvider: toString }");
  });

  it("lists custom providers in the unsupported provider error", async () => {
    await expect(
      initChatModel("my-model", {
        modelProvider: "unknown",
        providers: { acme: RecordingChatModel },
      })
    ).rejects.toThrow(/Supported model providers are: .*, acme$/);
  });

  it("copies the providers it is given", async () => {
    const mutable: Record<string, typeof RecordingChatModel> = {
      ...providers,
    };
    const model = await initChatModel("gemini-2.5-flash", {
      providers: mutable,
    });
    delete mutable["google-vertexai"];

    const result = await model.withConfig({ tags: ["test"] }).invoke("hi");

    expect(result.content).toBe('{"answer":"from override"}');
  });

  it("doesn't let a runtime value replace the classes", async () => {
    class OtherChatModel extends RecordingChatModel {}
    const model = await initChatModel("gemini-2.5-flash", {
      configurableFields: "any",
      providers,
    });
    const chat = await model._getModelInstance({
      configurable: { providers: { "google-vertexai": OtherChatModel } },
    });

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect(chat).not.toBeInstanceOf(OtherChatModel);
  });

  it("keeps the classes after bindTools, withStructuredOutput and withConfig", async () => {
    const model = await initChatModel("gemini-2.5-flash", { providers });

    const withTools = await model.bindTools([]).invoke("hi");
    const withStructuredOutput = await model
      .withStructuredOutput(z.object({ answer: z.string() }))
      .invoke("hi");
    const withConfig = await model.withConfig({ tags: ["test"] }).invoke("hi");

    expect(withStructuredOutput).toEqual({ answer: "from override" });
    expect(withTools.content).toBe('{"answer":"from override"}');
    expect(withConfig.content).toBe('{"answer":"from override"}');
  });

  it("uses the classes for a model chosen at runtime", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      configurableFields: ["model", "modelProvider"],
      apiKey: "test-key",
      providers,
    });
    const chat = await model._getModelInstance({
      configurable: {
        model: "gemini-2.5-flash",
        modelProvider: "google-vertexai",
      },
    });

    expect(chat).toBeInstanceOf(RecordingChatModel);
  });
});
