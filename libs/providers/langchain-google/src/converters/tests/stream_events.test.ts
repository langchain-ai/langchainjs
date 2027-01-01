import { describe, test, expect } from "vitest";
import { ModelRefusalError } from "@langchain/core/errors";
import { ChatModelStream } from "@langchain/core/language_models/stream";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import { convertGoogleGeminiStream } from "../generate_content/stream_events.js";
import {
  convertInteractionsStream,
  convertInteractionsStreamToChunks,
} from "../interactions/stream_events.js";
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

describe("Interactions stream image thoughts and image annotations", () => {
  async function collectInteractionsChunks(
    events: Gemini.Interactions.InteractionSseEvent[]
  ) {
    async function* source() {
      for (const e of events) {
        yield e;
      }
    }
    const out = [];
    for await (const chunk of convertInteractionsStreamToChunks(source())) {
      out.push(chunk);
    }
    return out;
  }

  async function collectInteractionsStreamEvents(
    events: Gemini.Interactions.InteractionSseEvent[]
  ) {
    async function* source() {
      for (const e of events) {
        yield e;
      }
    }
    const out: ChatModelStreamEvent[] = [];
    for await (const ev of convertInteractionsStream(source())) {
      out.push(ev);
    }
    return out;
  }

  test("streams image thought_summary deltas and image_annotation_delta", async () => {
    const events: Gemini.Interactions.InteractionSseEvent[] = [
      {
        event_type: "step.delta",
        index: 0,
        delta: {
          type: "thought_summary",
          content: { type: "text", text: "Drafting image" },
        },
      },
      {
        event_type: "step.delta",
        index: 0,
        delta: {
          type: "thought_summary",
          content: {
            type: "image",
            mime_type: "image/png",
            data: "DRAFT_PNG",
          },
        },
      },
      {
        event_type: "step.delta",
        index: 1,
        delta: {
          type: "image",
          mime_type: "image/png",
          data: "FINAL_PNG",
        },
      },
      {
        event_type: "step.delta",
        index: 1,
        delta: {
          type: "image_annotation_delta",
          annotations: [
            {
              type: "url_citation",
              url: "https://example.com/source",
              title: "Source",
              image_url: "https://example.com/source.png",
            },
          ],
        },
      },
      {
        event_type: "interaction.completed",
        interaction: {
          id: "int-stream-1",
          status: "completed",
          created: "2026-12-10T00:00:00Z",
          updated: "2026-12-10T00:00:01Z",
        },
      },
    ];

    const chunks = await collectInteractionsChunks(events);
    const contentBlocks = chunks.flatMap((c) => c.message.contentBlocks);
    expect(contentBlocks).toContainEqual(
      expect.objectContaining({
        type: "reasoning",
        reasoning: "Drafting image",
      })
    );
    expect(contentBlocks).toContainEqual(
      expect.objectContaining({
        type: "reasoning",
        reasoningContentBlock: {
          type: "file",
          mimeType: "image/png",
          data: "DRAFT_PNG",
        },
      })
    );
    expect(contentBlocks).toContainEqual(
      expect.objectContaining({
        type: "file",
        mimeType: "image/png",
        data: "FINAL_PNG",
      })
    );

    const lastChunk = chunks[chunks.length - 1];
    expect(lastChunk.message.response_metadata?.citationMetadata).toEqual({
      citationSources: [{ uri: "https://example.com/source" }],
    });

    const streamEvents = await collectInteractionsStreamEvents(events);
    expect(streamEvents).toContainEqual(
      expect.objectContaining({
        event: "content-block-start",
        content: {
          type: "reasoning",
          reasoning: "",
          reasoningContentBlock: {
            type: "file",
            mimeType: "image/png",
            data: "DRAFT_PNG",
          },
        },
      })
    );
  });

  test("attaches thought_signature to image-only thought summary in convertInteractionsStream", async () => {
    const events: Gemini.Interactions.InteractionSseEvent[] = [
      { event_type: "step.start", index: 0, step: { type: "thought" } },
      {
        event_type: "step.delta",
        index: 0,
        delta: {
          type: "thought_summary",
          content: {
            type: "image",
            mime_type: "image/png",
            data: "ONLY_IMG_THOUGHT",
          },
        },
      },
      {
        event_type: "step.delta",
        index: 0,
        delta: {
          type: "thought_signature",
          signature: "sig-img-only",
        },
      },
      {
        event_type: "interaction.completed",
        interaction: {
          id: "int-stream-img-sig",
          status: "completed",
          created: "2026-12-10T00:00:00Z",
          updated: "2026-12-10T00:00:01Z",
        },
      },
    ];

    const streamEvents = await collectInteractionsStreamEvents(events);
    expect(streamEvents).toContainEqual(
      expect.objectContaining({
        event: "content-block-finish",
        content: expect.objectContaining({
          type: "reasoning",
          reasoning: "",
          reasoningContentBlock: {
            type: "file",
            mimeType: "image/png",
            data: "ONLY_IMG_THOUGHT",
          },
          thoughtSignature: "sig-img-only",
        }),
      })
    );
  });

  test("streams bash code execution, array code_execution_result, and tool_search steps", async () => {
    const events: Gemini.Interactions.InteractionSseEvent[] = [
      {
        event_type: "step.delta",
        index: 0,
        delta: {
          type: "tool_search_call",
          id: "ts-1",
          arguments: { query: "weather" },
        },
      },
      {
        event_type: "step.delta",
        index: 1,
        delta: {
          type: "tool_search_result",
          call_id: "ts-1",
          result: [{ type: "function", name: "get_weather" }],
        },
      },
      {
        event_type: "step.delta",
        index: 2,
        delta: {
          type: "code_execution_call",
          id: "ce-1",
          arguments: { language: "bash", code: "ls -la" },
        },
      },
      {
        event_type: "step.delta",
        index: 3,
        delta: {
          type: "code_execution_result",
          call_id: "ce-1",
          is_error: false,
          result: [{ type: "text", text: "file.txt" }],
        },
      },
      {
        event_type: "interaction.completed",
        interaction: {
          id: "int-code-1",
          status: "completed",
          created: "2026-12-10T00:00:00Z",
          updated: "2026-12-10T00:00:01Z",
        },
      },
    ];

    const chunks = await collectInteractionsChunks(events);
    expect(chunks[0].message.content).toEqual([
      expect.objectContaining({
        type: "executableCode",
        executableCode: { code: "ls -la", language: "BASH" },
      }),
    ]);
    expect(chunks[1].message.content).toEqual([
      expect.objectContaining({
        type: "codeExecutionResult",
        codeExecutionResult: { output: "file.txt", outcome: "OUTCOME_OK" },
      }),
    ]);

    const finalChunk = chunks[chunks.length - 1];
    expect(finalChunk.message.response_metadata?.interaction).toMatchObject({
      id: "int-code-1",
      status: "completed",
    });
    expect(
      (
        finalChunk.message.response_metadata?.interactionSteps as Array<{
          type: string;
        }>
      ).map((s) => s.type)
    ).toEqual(["tool_search_call", "tool_search_result"]);
  });

  test("maps new GenContent finishReasons (ESCALATION, PUP_LIMITED_DISABLED)", async () => {
    const escalationEvents = await collectEvents([
      { candidates: [{ finishReason: "ESCALATION" }] },
    ]);
    expect(
      escalationEvents.find((e) => e.event === "message-finish")
    ).toMatchObject({
      reason: "content_filter",
      normalizedFinishReason: "content_filter",
    });

    const pupEvents = await collectEvents([
      { candidates: [{ finishReason: "PUP_LIMITED_DISABLED" }] },
    ]);
    expect(pupEvents.find((e) => e.event === "message-finish")).toMatchObject({
      reason: "content_filter",
      normalizedFinishReason: "content_filter",
    });
  });
});
