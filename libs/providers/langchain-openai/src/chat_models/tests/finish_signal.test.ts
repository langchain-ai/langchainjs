import { afterEach, describe, expect, test, vi } from "vitest";
import { IncompleteStreamError } from "@langchain/core/errors";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { OpenAI as OpenAIClient } from "openai";
import { AzureChatOpenAI } from "../../azure/chat_models/index.js";
import { ChatOpenAICompletions } from "../completions.js";
import { ChatOpenAI } from "../index.js";

type RawChunk = OpenAIClient.Chat.Completions.ChatCompletionChunk;

function chunk(content: string, finishReason: string | null = null): RawChunk {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: "gpt-5.4",
    choices: [
      {
        index: 0,
        delta: { role: "assistant", content },
        finish_reason: finishReason as RawChunk["choices"][0]["finish_reason"],
      },
    ],
  };
}

const TRUNCATED = [chunk("Hel"), chunk("lo")];
const FINISHED = [...TRUNCATED, chunk("", "stop")];

class FakeCompletions extends ChatOpenAICompletions {
  chunks: RawChunk[] = [];

  override async completionWithRetry(
    _request: OpenAIClient.Chat.ChatCompletionCreateParamsStreaming
  ): Promise<AsyncIterable<RawChunk>>;

  override async completionWithRetry(
    _request: OpenAIClient.Chat.ChatCompletionCreateParamsNonStreaming
  ): Promise<OpenAIClient.Chat.Completions.ChatCompletion>;

  override async completionWithRetry(
    _request: OpenAIClient.Chat.ChatCompletionCreateParams
  ): Promise<
    AsyncIterable<RawChunk> | OpenAIClient.Chat.Completions.ChatCompletion
  > {
    const { chunks } = this;
    return {
      async *[Symbol.asyncIterator]() {
        yield* chunks;
      },
    };
  }
}

function requiresFinishSignal(model: BaseChatModel): boolean {
  return (
    model as unknown as { _requiresFinishSignal(): boolean }
  )._requiresFinishSignal();
}

async function stream(model: BaseChatModel): Promise<string> {
  let text = "";
  for await (const part of await model.stream("hi")) text += part.text;
  return text;
}

function fakeChatOpenAI(
  chunks: RawChunk[],
  fields: ConstructorParameters<typeof ChatOpenAI>[0] = {}
) {
  const completions = new FakeCompletions({ apiKey: "fake-key", ...fields });
  completions.chunks = chunks;
  return new ChatOpenAI({ apiKey: "fake-key", ...fields, completions });
}

describe("ChatOpenAI requireFinishSignal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("is on by default only for OpenAI's own API", () => {
    vi.stubEnv("OPENAI_BASE_URL", "");
    vi.stubEnv("OPENAI_API_BASE", "");
    const customBaseURL = { baseURL: "http://localhost:8000/v1" };
    expect(requiresFinishSignal(new ChatOpenAI({ apiKey: "k" }))).toBe(true);
    expect(
      requiresFinishSignal(new ChatOpenAICompletions({ apiKey: "k" }))
    ).toBe(true);
    expect(
      requiresFinishSignal(
        new ChatOpenAI({ apiKey: "k", configuration: customBaseURL })
      )
    ).toBe(false);
    expect(
      requiresFinishSignal(
        new ChatOpenAI({ apiKey: "k", requireFinishSignal: false })
      )
    ).toBe(false);
    expect(
      requiresFinishSignal(
        new ChatOpenAI({
          apiKey: "k",
          configuration: customBaseURL,
          requireFinishSignal: true,
        })
      )
    ).toBe(true);
  });

  test("is off with a base URL from the environment", () => {
    vi.stubEnv("OPENAI_BASE_URL", "http://localhost:8000/v1");
    expect(requiresFinishSignal(new ChatOpenAI({ apiKey: "k" }))).toBe(false);
  });

  test("is off for Azure", () => {
    const model = new AzureChatOpenAI({
      azureOpenAIApiKey: "k",
      azureOpenAIApiInstanceName: "example",
      azureOpenAIApiDeploymentName: "gpt-5.4",
      azureOpenAIApiVersion: "2024-10-21",
    });
    expect(requiresFinishSignal(model)).toBe(false);
  });

  test("throws when a stream ends without a finish reason", async () => {
    await expect(stream(fakeChatOpenAI(TRUNCATED))).rejects.toThrow(
      IncompleteStreamError
    );
  });

  test("passes when a stream ends with a finish reason", async () => {
    await expect(stream(fakeChatOpenAI(FINISHED))).resolves.toBe("Hello");
  });

  test("returns a partial stream from a custom base URL", async () => {
    const model = fakeChatOpenAI(TRUNCATED, {
      configuration: { baseURL: "http://localhost:8000/v1" },
    });
    await expect(stream(model)).resolves.toBe("Hello");
  });
});
