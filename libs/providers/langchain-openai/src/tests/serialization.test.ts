import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { load } from "@langchain/core/load";
import {
  AzureChatOpenAI,
  AzureChatOpenAICompletions,
  AzureChatOpenAIResponses,
  AzureOpenAI,
  ChatOpenAI,
  ChatOpenAICompletions,
  ChatOpenAIResponses,
  OpenAI,
  type ClientOptions,
} from "../index.js";

const secret = (id: string) => ({ lc: 1, type: "secret", id: [id] });

const azureFields = {
  azureOpenAIEndpoint: "https://example.openai.azure.com",
  azureOpenAIApiDeploymentName: "test",
  azureOpenAIApiVersion: "2024-08-01-preview",
};

describe("API keys in serialized models", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", undefined);
    vi.stubEnv("AZURE_OPENAI_API_KEY", undefined);
    vi.stubEnv("AZURE_OPENAI_ENDPOINT", undefined);
    vi.stubEnv("LANGSMITH_GATEWAY", "false");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe.each([
    ["ChatOpenAI", ChatOpenAI, {}],
    ["ChatOpenAICompletions", ChatOpenAICompletions, {}],
    ["ChatOpenAIResponses", ChatOpenAIResponses, {}],
    ["OpenAI", OpenAI, {}],
    ["AzureChatOpenAI", AzureChatOpenAI, azureFields],
    ["AzureChatOpenAICompletions", AzureChatOpenAICompletions, azureFields],
    ["AzureChatOpenAIResponses", AzureChatOpenAIResponses, azureFields],
    ["AzureOpenAI", AzureOpenAI, azureFields],
  ])("%s", (_name, Model, fields) => {
    const serialize = (configuration?: ClientOptions) =>
      JSON.stringify(
        new Model({
          ...fields,
          apiKey: "test-key",
          ...(configuration && { configuration }),
        })
      );

    it("replaces configuration.apiKey with a secret", () => {
      const json = serialize({ apiKey: "test-key", timeout: 1234 });
      expect(json).not.toContain("test-key");
      expect(JSON.parse(json).kwargs.configuration).toEqual({
        apiKey: secret("OPENAI_API_KEY"),
        timeout: 1234,
      });
    });

    it("adds no secret for a configuration without an API key", () => {
      for (const configuration of [
        { timeout: 1234 },
        { apiKey: null, timeout: 1234 },
      ]) {
        expect(
          JSON.parse(serialize(configuration)).kwargs.configuration
        ).toEqual(configuration);
      }
      expect(JSON.parse(serialize()).kwargs).not.toHaveProperty(
        "configuration"
      );
    });
  });

  it.each([
    ["ChatOpenAI", ChatOpenAI],
    ["OpenAI", OpenAI],
  ])("%s gets configuration.apiKey back from load()", async (_name, Model) => {
    const model = new Model({ configuration: { apiKey: "test-key" } });
    const loaded = await load<ChatOpenAI | OpenAI>(JSON.stringify(model), {
      secretsMap: { OPENAI_API_KEY: "test-key" },
      importMap: {
        chat_models__openai: { ChatOpenAI },
        llms__openai: { OpenAI },
      },
    });
    expect(loaded["clientConfig"].apiKey).toBe("test-key");
  });

  it.each([
    ["AzureChatOpenAI", AzureChatOpenAI],
    ["AzureChatOpenAICompletions", AzureChatOpenAICompletions],
    ["AzureChatOpenAIResponses", AzureChatOpenAIResponses],
  ])("%s replaces openAIApiKey with a secret", async (name, Model) => {
    const json = JSON.stringify(
      new Model({ ...azureFields, openAIApiKey: "test-key" })
    );
    expect(json).not.toContain("test-key");
    expect(JSON.parse(json).kwargs.openai_api_key).toEqual(
      secret("AZURE_OPENAI_API_KEY")
    );

    const loaded = await load<AzureChatOpenAI>(json, {
      secretsMap: { AZURE_OPENAI_API_KEY: "test-key" },
      importMap: { chat_models__azure_openai: { [name]: Model } },
    });
    expect(loaded.azureOpenAIApiKey).toBe("test-key");
  });
});
