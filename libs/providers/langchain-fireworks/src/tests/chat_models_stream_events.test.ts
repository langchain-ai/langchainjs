import { describe, expect, test, vi } from "vitest";
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";
import {
  openAIReasoningTextChunks,
  openAITextOnlyChunks,
  openAIToolCallChunks,
  sseResponseFromOpenAIChunks,
} from "@langchain/core/testing";
import { OpenAIClient } from "@langchain/openai";
import { ChatFireworks } from "../chat_models.js";

type RawChunk = OpenAIClient.Chat.Completions.ChatCompletionChunk;

function toFireworksChunks(
  chunks: ReturnType<typeof openAITextOnlyChunks>
): RawChunk[] {
  return chunks.map((chunk) => ({
    ...chunk,
    id: chunk.id ?? "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: chunk.model ?? "accounts/fireworks/models/llama-v3p1-8b-instruct",
    service_tier: null,
    system_fingerprint: chunk.system_fingerprint ?? undefined,
    usage: chunk.usage
      ? {
          prompt_tokens: chunk.usage.prompt_tokens ?? 0,
          completion_tokens: chunk.usage.completion_tokens ?? 0,
          total_tokens: chunk.usage.total_tokens ?? 0,
        }
      : chunk.usage,
    choices: (chunk.choices ?? []).map((choice) => ({
      ...choice,
      delta: choice.delta ?? {},
    })) as RawChunk["choices"],
  }));
}

class MockStreamChatFireworks extends ChatFireworks {
  constructor(private readonly chunks: RawChunk[]) {
    super({
      apiKey: "fake-key",
      model: "accounts/fireworks/models/llama-v3p1-8b-instruct",
      streaming: true,
    });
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
    const chunks = this.chunks;
    return {
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) {
          yield chunk;
        }
      },
    };
  }
}

describe("ChatFireworks.streamEvents", () => {
  test("streams text", async () => {
    await expect(
      new MockStreamChatFireworks(
        toFireworksChunks(openAITextOnlyChunks())
      ).streamEvents("Hello")
    ).toHaveStreamText("Hello world");
  });

  test("streams reasoning", async () => {
    await expect(
      new MockStreamChatFireworks(
        toFireworksChunks(openAIReasoningTextChunks())
      ).streamEvents("Hello")
    ).toHaveStreamReasoning("Let me reason...");
  });

  test("streams tool calls", async () => {
    await expect(
      new MockStreamChatFireworks(
        toFireworksChunks(openAIToolCallChunks())
      ).streamEvents("Hello")
    ).toHaveStreamToolCalls([
      { name: "web_search", args: { query: "weather" } },
    ]);
  });
});

test.each(["invoke", "stream", "streamEvents"] as const)(
  "%s replays reasoning in a tool loop",
  async (method) => {
    const modelName = "accounts/fireworks/models/deepseek-v3p2";
    const toolCall = {
      id: "call_abc",
      type: "function",
      function: { name: "web_search", arguments: '{"query":"weather"}' },
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () =>
        method === "invoke"
          ? Response.json({
              id: "chatcmpl-tools",
              model: modelName,
              choices: [
                {
                  index: 0,
                  finish_reason: "tool_calls",
                  message: {
                    role: "assistant",
                    content: "Let me search.",
                    reasoning_content: "Need weather.",
                    tool_calls: [toolCall],
                  },
                },
              ],
            })
          : sseResponseFromOpenAIChunks([
              ...["Need ", "weather."].map((reasoning_content) => ({
                id: "chatcmpl-tools",
                model: modelName,
                choices: [
                  {
                    index: 0,
                    delta: { role: "assistant" as const, reasoning_content },
                    finish_reason: null,
                  },
                ],
              })),
              ...openAIToolCallChunks(modelName),
            ])
      );
    const model = new ChatFireworks({
      apiKey: "fake-key",
      model: modelName,
      configuration: { fetch },
    });
    const options = {
      tools: [
        {
          type: "function" as const,
          function: { name: "web_search", parameters: { type: "object" } },
        },
      ],
    };
    const runTurn = async (messages: BaseMessage[]) => {
      if (method === "invoke") return model.invoke(messages, options);
      if (method === "streamEvents")
        return model.streamEvents(messages, options);
      let reply: AIMessageChunk | undefined;
      for await (const chunk of await model.stream(messages, options)) {
        reply = reply ? reply.concat(chunk) : chunk;
      }
      if (!reply) throw new Error("Expected an assistant response");
      return reply;
    };

    const history = [new HumanMessage("What is the weather?")];
    const reply = await runTurn(history);
    expect(reply.response_metadata.model_provider).toBe("fireworks");
    expect(reply.tool_calls?.[0]?.id).toBe(toolCall.id);
    expect(reply.contentBlocks).toContainEqual({
      type: "tool_call",
      id: toolCall.id,
      name: "web_search",
      args: { query: "weather" },
    });
    if (method === "streamEvents") {
      expect(reply.contentBlocks).toContainEqual({
        type: "reasoning",
        reasoning: "Need weather.",
      });
    } else {
      expect(reply.additional_kwargs.reasoning_content).toBe("Need weather.");
    }

    await runTurn([
      ...history,
      new AIMessage({
        content: "Foreign answer",
        response_metadata: { model_provider: "openai" },
        additional_kwargs: { reasoning_content: "Foreign reasoning" },
      }),
      reply,
      new ToolMessage({ content: "Sunny", tool_call_id: toolCall.id }),
    ]);
    const body = fetch.mock.calls[1]?.[1]?.body;
    const request: unknown = JSON.parse(
      typeof body === "string" ? body : "null"
    );
    expect(request).toMatchObject({
      messages: [
        { role: "user" },
        { role: "assistant", content: "Foreign answer" },
        {
          role: "assistant",
          reasoning_content: "Need weather.",
          tool_calls: [toolCall],
        },
        { role: "tool", tool_call_id: toolCall.id },
      ],
    });
    expect(request).not.toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({ reasoning_content: "Foreign reasoning" }),
      ]),
    });
  }
);
