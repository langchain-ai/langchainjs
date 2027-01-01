import { describe, expect, test } from "vitest";
import { IncompleteStreamError } from "@langchain/core/errors";
import { OpenAIClient } from "@langchain/openai";
import { ChatFireworks, type ChatFireworksInput } from "../chat_models.js";

type RawChunk = OpenAIClient.Chat.Completions.ChatCompletionChunk;

function chunk(content: string, finishReason: string | null = null): RawChunk {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: "accounts/fireworks/models/kimi-k3p1-pro",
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

class FakeChatFireworks extends ChatFireworks {
  chunks: RawChunk[] = [];

  constructor(fields: Partial<ChatFireworksInput> = {}) {
    super({
      apiKey: "fake-key",
      model: "accounts/fireworks/models/kimi-k3p1-pro",
      ...fields,
    });
  }

  requiresFinishSignal(): boolean {
    return this._requiresFinishSignal();
  }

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

async function stream(model: FakeChatFireworks, chunks: RawChunk[]) {
  model.chunks = chunks;
  let text = "";
  for await (const part of await model.stream("hi")) text += part.text;
  return text;
}

describe("ChatFireworks requireFinishSignal", () => {
  test("is on by default and can be turned off", () => {
    expect(new FakeChatFireworks().requiresFinishSignal()).toBe(true);
    expect(
      new FakeChatFireworks({
        configuration: { baseURL: "http://localhost:8000/v1" },
      }).requiresFinishSignal()
    ).toBe(true);
    expect(
      new FakeChatFireworks({
        requireFinishSignal: false,
      }).requiresFinishSignal()
    ).toBe(false);
  });

  test("throws when the stream ends without a finish reason", async () => {
    await expect(stream(new FakeChatFireworks(), TRUNCATED)).rejects.toThrow(
      IncompleteStreamError
    );
  });

  test("passes when the stream ends with a finish reason", async () => {
    await expect(stream(new FakeChatFireworks(), FINISHED)).resolves.toBe(
      "Hello"
    );
  });

  test("returns the partial stream when turned off", async () => {
    const model = new FakeChatFireworks({ requireFinishSignal: false });
    await expect(stream(model, TRUNCATED)).resolves.toBe("Hello");
  });
});
