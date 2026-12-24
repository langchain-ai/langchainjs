import { test, expect, beforeEach } from "vitest";

import { env } from "../../../tests/utils.js";
import { AzureChatOpenAI } from "../index.js";
import { AzureChatOpenAIResponses } from "../responses.js";
import { AzureChatOpenAICompletions } from "../completions.js";

beforeEach(() => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME;
  delete process.env.AZURE_OPENAI_BASE_PATH;
  delete process.env.AZURE_OPENAI_API_VERSION;
  delete process.env.AZURE_OPENAI_API_COMPLETIONS_DEPLOYMENT_NAME;
  delete process.env.AZURE_OPENAI_API_EMBEDDINGS_DEPLOYMENT_NAME;
});

// FIXME: when we have `AZURE_OPENAI_ENDPOINT` in the env, it overrides `azureOpenAIEndpoint` options
env.useVariable("AZURE_OPENAI_ENDPOINT", undefined);

test("Test Azure OpenAI serialization from azure endpoint", async () => {
  const chat = new AzureChatOpenAI({
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiDeploymentName: "gpt-4o",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  });
  expect(JSON.stringify(chat)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","azure_openai","AzureChatOpenAI"],"kwargs":{"azure_endpoint":"https://foobar.openai.azure.com/","deployment_name":"gpt-4o","openai_api_version":"2024-08-01-preview","azure_open_ai_api_key":{"lc":1,"type":"secret","id":["AZURE_OPENAI_API_KEY"]}}}`
  );
});

test("Test Azure OpenAI supports deployment name shorthand", async () => {
  const chat = new AzureChatOpenAI("gpt-4o", {
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  });

  expect(chat.model).toBe("gpt-4o");
  expect(JSON.stringify(chat)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","azure_openai","AzureChatOpenAI"],"kwargs":{"model":"gpt-4o","deployment_name":"gpt-4o","azure_endpoint":"https://foobar.openai.azure.com/","openai_api_version":"2024-08-01-preview","azure_open_ai_api_key":{"lc":1,"type":"secret","id":["AZURE_OPENAI_API_KEY"]}}}`
  );
});

test("Test Azure OpenAI serialization does not pass along extra params", async () => {
  const chat = new AzureChatOpenAI({
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiDeploymentName: "gpt-4o",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
    extraParam: "extra",
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  expect(JSON.stringify(chat)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","azure_openai","AzureChatOpenAI"],"kwargs":{"azure_endpoint":"https://foobar.openai.azure.com/","deployment_name":"gpt-4o","openai_api_version":"2024-08-01-preview","azure_open_ai_api_key":{"lc":1,"type":"secret","id":["AZURE_OPENAI_API_KEY"]}}}`
  );
});

test("Test Azure OpenAI serialization from base path", async () => {
  const chat = new AzureChatOpenAI({
    azureOpenAIBasePath:
      "https://foobar.openai.azure.com/openai/deployments/gpt-4o",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  });
  expect(JSON.stringify(chat)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","azure_openai","AzureChatOpenAI"],"kwargs":{"openai_api_version":"2024-08-01-preview","azure_open_ai_api_key":{"lc":1,"type":"secret","id":["AZURE_OPENAI_API_KEY"]},"azure_endpoint":"https://foobar.openai.azure.com","deployment_name":"gpt-4o"}}`
  );
});

test("Test Azure OpenAI serialization from instance name", async () => {
  const chat = new AzureChatOpenAI({
    azureOpenAIApiInstanceName: "foobar",
    azureOpenAIApiDeploymentName: "gpt-4o",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  });
  expect(JSON.stringify(chat)).toEqual(
    `{"lc":1,"type":"constructor","id":["langchain","chat_models","azure_openai","AzureChatOpenAI"],"kwargs":{"azure_open_ai_api_instance_name":"foobar","deployment_name":"gpt-4o","openai_api_version":"2024-08-01-preview","azure_open_ai_api_key":{"lc":1,"type":"secret","id":["AZURE_OPENAI_API_KEY"]},"azure_endpoint":"https://foobar.openai.azure.com/"}}`
  );
});

test("AzureChatOpenAI profile follows the Responses API setting", () => {
  const fields = {
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  };
  const completions = new AzureChatOpenAI("gpt-5.5", fields);
  const responses = new AzureChatOpenAI("gpt-5.5", {
    ...fields,
    useResponsesApi: true,
  });
  const responsesOnly = new AzureChatOpenAIResponses("gpt-5.5", fields);
  expect(completions.profile.fileMimeTypes).toBeUndefined();
  expect(responses.profile.fileMimeTypes).toContain("text/plain");
  expect(responsesOnly.profile.fileMimeTypes).toEqual(
    responses.profile.fileMimeTypes
  );
});

test("AzureChatOpenAI profile makes no claim about mid-conversation tools", () => {
  const fields = {
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
  };
  const chatModels = [
    new AzureChatOpenAI("gpt-5.5", fields),
    new AzureChatOpenAI("gpt-5.5", { ...fields, useResponsesApi: true }),
    new AzureChatOpenAIResponses("gpt-5.5", fields),
  ];
  for (const chatModel of chatModels) {
    expect(chatModel.profile.midConversationSystemMessages).toBe(true);
    expect(chatModel.profile).not.toHaveProperty("midConversationTools");
  }
  // Chat Completions can't carry `additional_tools` on any endpoint.
  const completions = new AzureChatOpenAICompletions("gpt-5.5", fields);
  expect(completions.profile.midConversationTools).toBe(false);
});

test("AzureChatOpenAIResponses configures /openai/v1 endpoint and deployment model", () => {
  const fields = {
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
    azureOpenAIApiDeploymentName: "gpt-5-mini-dep",
  };
  const responses = new AzureChatOpenAIResponses("gpt-5-mini-dep", fields);
  responses._getClientOptions(undefined);
  expect(responses.client.baseURL).toBe(
    "https://foobar.openai.azure.com/openai/v1"
  );
  const params = responses.invocationParams();
  expect(params.model).toBe("gpt-5-mini-dep");
});

test("AzureChatOpenAI with useResponsesApi routes invocationParams to deployment name", () => {
  const fields = {
    azureOpenAIEndpoint: "https://foobar.openai.azure.com/",
    azureOpenAIApiVersion: "2024-08-01-preview",
    azureOpenAIApiKey: "foo",
    azureOpenAIApiDeploymentName: "my-azure-deployment",
    useResponsesApi: true,
  };
  const chatModel = new AzureChatOpenAI("my-azure-deployment", fields);
  const params = chatModel.invocationParams();
  expect(params.model).toBe("my-azure-deployment");
});
