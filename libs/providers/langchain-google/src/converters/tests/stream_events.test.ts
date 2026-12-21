import { describe, test, expect } from "vitest";
import { ModelRefusalError } from "@langchain/core/errors";
import { ChatModelStream } from "@langchain/core/language_models/stream";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import { convertGoogleGeminiStream } from "../generate_content/stream_events.js";
import { convertGeminiGenerateContentResponseToUsageMetadata } from "../generate_content/messages.js";
import type { Gemini } from "../../chat_models/types.js";

async function collectEvents(
  chunks: Record<string, unknown>[]
): Promise<ChatModelStreamEvent[]> {
  const out: ChatModelStreamEvent[] = [];
  async function* source() {
    for (const chunk of chunks) {
      yield chunk;
    }
  }
  for await (const event of convertGoogleGeminiStream(source())) {
    out.push(event);
  }
  return out;
}

describe("convertGoogleGeminiStream", () => {
  test("text-only streaming", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: { parts: [{ text: "Hello" }] },
          },
        ],
      },
      {
        candidates: [
          {
            content: { parts: [{ text: " world" }] },
          },
        ],
      },
    ]);

    const textDeltas = events.filter(
      (e) =>
        e.event === "content-block-delta" &&
        (e as { delta: { type: string } }).delta.type === "text-delta"
    );
    expect(textDeltas).toHaveLength(2);

    expect(
      events.find((e) => e.event === "content-block-finish")
    ).toMatchObject({
      content: { text: "Hello world" },
    });
  });

  test.each(["MALFORMED_FUNCTION_CALL", "malformed_response"])(
    "maps %s to error",
    async (finishReason) => {
      const events = await collectEvents([
        {
          candidates: [{ content: { parts: [{ text: "" }] }, finishReason }],
        },
      ]);
      expect(events.find((e) => e.event === "message-finish")).toMatchObject({
        finishReason,
        normalizedFinishReason: "error",
        reason: undefined,
      });
    }
  );

  test("maps unknown Gemini finish reasons to other", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: { parts: [{ text: "" }] },
            finishReason: "SOMETHING_NEW",
          },
        ],
      },
    ]);
    expect(events.find((e) => e.event === "message-finish")).toMatchObject({
      finishReason: "SOMETHING_NEW",
      normalizedFinishReason: "other",
    });
  });

  test("maps STOP to tool_call when the function call came in an earlier chunk", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: "search", args: { q: "x" } } }],
            },
          },
        ],
      },
      { candidates: [{ content: { parts: [] }, finishReason: "STOP" }] },
    ]);
    expect(events.find((e) => e.event === "message-finish")).toMatchObject({
      finishReason: "STOP",
      normalizedFinishReason: "tool_call",
    });
  });

  test("maps STOP with a function call to tool_call", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: "search", args: { q: "x" } } }],
            },
            finishReason: "STOP",
          },
        ],
      },
    ]);
    expect(events.find((e) => e.event === "message-finish")).toMatchObject({
      finishReason: "STOP",
      normalizedFinishReason: "tool_call",
      reason: "tool_use",
    });
  });

  test("maps Gemini finish reasons", async () => {
    const lengthEvents = await collectEvents([
      {
        candidates: [
          {
            content: { parts: [{ text: "Hello" }] },
            finishReason: "MAX_TOKENS",
          },
        ],
      },
    ]);
    const lengthFinish = lengthEvents.find((e) => e.event === "message-finish");
    expect(lengthFinish).toMatchObject({
      finishReason: "MAX_TOKENS",
      normalizedFinishReason: "length",
    });

    const filterEvents = await collectEvents([
      {
        candidates: [
          {
            content: { parts: [{ text: "Hello" }] },
            finishReason: "SAFETY",
          },
        ],
      },
    ]);
    const filterFinish = filterEvents.find((e) => e.event === "message-finish");
    expect(filterFinish).toMatchObject({
      normalizedFinishReason: "refusal",
    });
  });

  test("thinking parts map to reasoning", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [{ text: "Let me think", thought: true }],
            },
          },
        ],
      },
    ]);

    expect(
      events.find(
        (e) =>
          e.event === "content-block-finish" && e.content.type === "reasoning"
      )
    ).toMatchObject({
      content: { reasoning: "Let me think" },
    });
  });

  test("usage snapshots", async () => {
    const events = await collectEvents([
      {
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 4,
          totalTokenCount: 14,
        },
        candidates: [{ content: { parts: [{ text: "Hi" }] } }],
      },
    ]);

    expect(events.filter((e) => e.event === "usage").length).toBe(1);
  });

  test("usage snapshots match the usage of a response", async () => {
    const usageMetadata = {
      promptTokenCount: 9349,
      cachedContentTokenCount: 7301,
      candidatesTokenCount: 16,
      thoughtsTokenCount: 53,
      totalTokenCount: 9418,
      promptTokensDetails: [{ modality: "TEXT", tokenCount: 9349 }],
      candidatesTokensDetails: [{ modality: "TEXT", tokenCount: 16 }],
    } as Gemini.UsageMetadata;
    const events = await collectEvents([
      { candidates: [{ content: { parts: [{ text: "Hi" }] } }] },
      {
        usageMetadata,
        candidates: [
          { content: { parts: [{ text: "!" }] }, finishReason: "STOP" },
        ],
      },
    ]);

    const expected = convertGeminiGenerateContentResponseToUsageMetadata({
      usageMetadata,
    });
    expect(expected).toEqual({
      input_tokens: 9349,
      output_tokens: 69,
      total_tokens: 9418,
      input_token_details: { text: 9349, cache_read: 7301 },
      output_token_details: { text: 16, reasoning: 53 },
    });
    expect(events.filter((e) => e.event === "usage").at(-1)).toEqual({
      event: "usage",
      usage: expected,
    });
    expect(events.at(-1)).toMatchObject({
      event: "message-finish",
      usage: expected,
    });
  });

  test("threads a model-provided tool call id through start, delta, and finish", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    id: "server-id-1",
                    name: "web_search",
                    args: { query: "weather" },
                  },
                  thoughtSignature: "sig-1",
                },
              ],
            },
          },
        ],
      },
    ]);

    expect(events.find((e) => e.event === "content-block-start")).toMatchObject(
      { content: { id: "server-id-1" } }
    );
    expect(events.find((e) => e.event === "content-block-delta")).toMatchObject(
      { delta: { fields: { id: "server-id-1" } } }
    );
    expect(
      events.find((e) => e.event === "content-block-finish")
    ).toMatchObject({
      content: { id: "server-id-1", thoughtSignature: "sig-1" },
    });
  });

  test("generates a fallback id when Gemini omits it", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                { functionCall: { name: "web_search", args: { query: "x" } } },
              ],
            },
          },
        ],
      },
    ]);

    const start = events.find((e) => e.event === "content-block-start");
    expect((start as { content: { id: string } }).content.id).toMatch(
      /^lc-tool-call-/
    );
  });

  test("keeps the same id across chunks for the same tool call", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                { functionCall: { name: "web_search", args: { query: "w" } } },
              ],
            },
          },
        ],
      },
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    id: "late-server-id",
                    name: "web_search",
                    args: { query: "weather" },
                  },
                },
              ],
            },
          },
        ],
      },
    ]);

    const deltaIds = events
      .filter((e) => e.event === "content-block-delta")
      .map(
        (e) =>
          (e as unknown as { delta: { fields: { id: string } } }).delta.fields
            .id
      );
    const startId = (
      events.find((e) => e.event === "content-block-start") as {
        content: { id: string };
      }
    ).content.id;
    const finishId = (
      events.find((e) => e.event === "content-block-finish") as {
        content: { id: string };
      }
    ).content.id;

    expect(new Set(deltaIds).size).toBe(1);
    expect(deltaIds[0]).toBe(startId);
    expect(finishId).toBe(startId);
    expect(finishId).not.toBe("late-server-id");
  });

  test("generates distinct ids for concurrent tool calls", async () => {
    const events = await collectEvents([
      {
        candidates: [
          {
            content: {
              parts: [
                { functionCall: { name: "first_tool", args: {} } },
                { functionCall: { name: "second_tool", args: {} } },
              ],
            },
          },
        ],
      },
    ]);

    const ids = events
      .filter((e) => e.event === "content-block-start")
      .map((e) => (e as { content: { id: string } }).content.id);

    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/^lc-tool-call-/);
    expect(ids[1]).toMatch(/^lc-tool-call-/);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("refusals", () => {
  test("throws a refusal for a blocked prompt", async () => {
    const error = await collectEvents([
      { promptFeedback: { blockReason: "SAFETY" } },
    ]).catch((e: unknown) => e);
    expect(ModelRefusalError.isInstance(error)).toBe(true);
  });

  test("ends a streamed safety stop with a refusal block", async () => {
    async function* source() {
      yield { candidates: [{ content: { parts: [{ text: "Partial" }] } }] };
      yield {
        candidates: [{ finishReason: "SAFETY", finishMessage: "Blocked." }],
      };
    }
    const message = await new ChatModelStream(
      convertGoogleGeminiStream(source() as never)
    );

    expect(message.response_metadata.finishReason).toBe("SAFETY");
    expect(message.contentBlocks).toEqual([
      { type: "text", text: "Partial" },
      {
        type: "refusal",
        refusal: "Blocked.",
        extras: { finishReason: "SAFETY" },
      },
    ]);
  });
});
