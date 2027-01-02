import { describe, expect, test, vi, afterEach } from "vitest";
import {
  AIMessageChunk,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";
import type { OpenRouter } from "../../api-types.js";
import {
  openAIReasoningTextChunks,
  openAITextOnlyChunks,
  openAITextOnlyChunksWithUsage,
  openAIToolCallChunks,
  sseResponseFromOpenAIChunks,
} from "@langchain/core/testing";
import { ChatOpenRouter } from "../index.js";

function mockOpenRouter(chunks: ReturnType<typeof openAITextOnlyChunks>) {
  const model = new ChatOpenRouter({
    apiKey: "fake-key",
    model: "openai/gpt-4o-mini",
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    sseResponseFromOpenAIChunks(chunks)
  );
  return model;
}

function openRouterReasoningChunks(): ReturnType<typeof openAITextOnlyChunks> {
  return [
    {
      id: "gen-1",
      model: "openai/gpt-4o-mini",
      choices: [
        {
          index: 0,
          delta: { role: "assistant", reasoning: "thinking..." },
          finish_reason: null,
        },
      ],
    },
    {
      id: "gen-1",
      model: "openai/gpt-4o-mini",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ] as unknown as ReturnType<typeof openAITextOnlyChunks>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

test.each(["invoke", "stream", "streamEvents"])(
  "replays reasoning in a tool continuation after %s",
  async (method) => {
    const reasoning = "Check the weather.";
    const signedDetail = {
      type: "reasoning.text",
      text: reasoning,
      index: 0,
      format: "anthropic-claude-v1",
      signature: "signed",
    } satisfies OpenRouter.ReasoningDetail;
    const encryptedDetail = {
      type: "reasoning.encrypted",
      index: 1,
      id: "rs_ephemeral",
      data: "opaque",
    } satisfies OpenRouter.ReasoningDetail;
    const toolCall = {
      id: "call_weather",
      type: "function",
      function: { name: "weather", arguments: "{}" },
    };
    const id = "gen-weather";
    const model = new ChatOpenRouter({
      apiKey: "fake-key",
      model: "anthropic/claude-sonnet-4.5",
      maxRetries: 0,
    });
    const firstResponse =
      method === "invoke"
        ? Response.json({
            id,
            choices: [
              {
                index: 0,
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: "",
                  reasoning,
                  reasoning_details: [signedDetail, encryptedDetail],
                  tool_calls: [toolCall],
                },
              },
            ],
          })
        : sseResponseFromOpenAIChunks(
            [
              {
                role: "assistant",
                reasoning: "Check the ",
                reasoning_details: [
                  {
                    type: signedDetail.type,
                    index: 0,
                    text: "Check the ",
                    format: signedDetail.format,
                  },
                ],
              },
              {
                reasoning: "weather.",
                reasoning_details: [
                  {
                    ...signedDetail,
                    text: "weather.",
                  },
                  encryptedDetail,
                ],
              },
              { tool_calls: [{ index: 0, ...toolCall }] },
              {},
            ].map((delta, i) => ({
              id,
              choices: [
                {
                  index: 0,
                  delta,
                  finish_reason: i === 3 ? "tool_calls" : null,
                },
              ],
            }))
          );
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(firstResponse)
      .mockResolvedValueOnce(
        Response.json({
          id: "gen-answer",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: "Sunny" },
            },
          ],
        })
      );
    const user = new HumanMessage("What is the weather?");
    async function collectStream() {
      let full: AIMessageChunk | undefined;
      for await (const chunk of await model.stream([user])) {
        full = full ? full.concat(chunk) : chunk;
      }
      if (!full) throw new Error("Expected an assistant message");
      return full;
    }
    const assistant =
      method === "stream"
        ? await collectStream()
        : await model[method === "invoke" ? "invoke" : "streamEvents"]([user]);
    const reply = await model.invoke([
      user,
      assistant,
      new ToolMessage({ tool_call_id: toolCall.id, content: "Sunny" }),
    ]);
    expect(reply.content).toBe("Sunny");
    const body = fetch.mock.calls[1]?.[1]?.body;
    expect(typeof body).toBe("string");
    const request: unknown =
      typeof body === "string" ? JSON.parse(body) : undefined;
    expect(request).toMatchObject({
      messages: [
        { role: "user" },
        {
          role: "assistant",
          reasoning,
          reasoning_details: [
            signedDetail,
            { type: encryptedDetail.type, index: 1, data: "opaque" },
          ],
          tool_calls: [toolCall],
        },
        { role: "tool", tool_call_id: toolCall.id },
      ],
    });
    expect(body).not.toContain("rs_ephemeral");
  }
);

describe("ChatOpenRouter.streamEvents", () => {
  test("streams text", async () => {
    await expect(
      mockOpenRouter(openAITextOnlyChunks()).streamEvents("Hello")
    ).toHaveStreamText("Hello world");
  });

  test("streams reasoning", async () => {
    await expect(
      mockOpenRouter(openAIReasoningTextChunks()).streamEvents("Hello")
    ).toHaveStreamReasoning("Let me reason...");
  });

  test("streams OpenRouter reasoning field", async () => {
    await expect(
      mockOpenRouter(openRouterReasoningChunks()).streamEvents("Hello")
    ).toHaveStreamReasoning("thinking...");
  });

  test("streams tool calls", async () => {
    await expect(
      mockOpenRouter(openAIToolCallChunks()).streamEvents("Hello")
    ).toHaveStreamToolCalls([
      { name: "web_search", args: { query: "weather" } },
    ]);
  });

  test("streams usage", async () => {
    await expect(
      mockOpenRouter(openAITextOnlyChunksWithUsage()).streamEvents("Hello")
    ).toHaveStreamUsage({
      input_tokens: 10,
      output_tokens: 2,
      total_tokens: 12,
    });
  });
});
