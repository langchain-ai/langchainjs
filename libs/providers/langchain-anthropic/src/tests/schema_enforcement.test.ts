/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from "vitest";
import { z } from "zod/v4";
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { OutputParserException } from "@langchain/core/output_parsers";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { ChatAnthropic } from "../chat_models.js";
import { finishReasonResponseMetadata } from "../utils/finish_reason.js";

const failedMetadata = {
  model_provider: "anthropic",
  stop_reason: "schema_enforcement_failed",
  ...finishReasonResponseMetadata("schema_enforcement_failed"),
};

function mockGenerate(message: AIMessage) {
  vi.spyOn(ChatAnthropic.prototype as any, "_generate").mockResolvedValue({
    generations: [{ text: message.text, message }],
  });
}

async function* chunks(
  finalStopReason: string
): AsyncGenerator<AIMessageChunk> {
  for (const text of ['{"ans', 'wer": "4', '2"}']) {
    yield new AIMessageChunk({ content: text });
  }
  yield new AIMessageChunk({
    content: "",
    response_metadata: finishReasonResponseMetadata(finalStopReason),
  });
}

describe("schema_enforcement_failed", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws from jsonSchema structured output even when the JSON parses", async () => {
    mockGenerate(
      new AIMessage({
        content: '{"answer": "42"}',
        response_metadata: failedMetadata,
      })
    );
    const model = new ChatAnthropic({
      model: "claude-opus-5-6",
      apiKey: "test",
    });
    const structured = model.withStructuredOutput(
      z.object({ answer: z.string() }),
      { method: "jsonSchema" }
    );

    const error = await structured.invoke("Hi").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OutputParserException);
    expect((error as Error).message).toContain("schema_enforcement_failed");
  });

  it("throws from functionCalling structured output even with a tool call", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGenerate(
      new AIMessage({
        content: [
          {
            type: "tool_use",
            id: "toolu_1",
            name: "extract",
            input: { answer: "42" },
          },
        ],
        tool_calls: [
          { id: "toolu_1", name: "extract", args: { answer: "42" } },
        ],
        response_metadata: failedMetadata,
      })
    );
    const model = new ChatAnthropic({
      model: "claude-sonnet-5-6",
      apiKey: "test",
    });
    const structured = model.withStructuredOutput(
      z.object({ answer: z.string() })
    );

    const error = await structured.invoke("Hi").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OutputParserException);
  });

  it.each([false, true])(
    "reports a failure with no tool call as a schema failure (includeRaw: %s)",
    async (includeRaw) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      mockGenerate(
        new AIMessage({ content: "", response_metadata: failedMetadata })
      );
      const model = new ChatAnthropic({
        model: "claude-sonnet-5-6",
        apiKey: "test",
      });
      const schema = z.object({ answer: z.string() });

      if (includeRaw) {
        const result = await model
          .withStructuredOutput(schema, { includeRaw: true })
          .invoke("Hi");
        expect(result.parsed).toBeNull();
        expect(result.raw.response_metadata.finish_reason).toBe(
          "schema_enforcement_failed"
        );
      } else {
        const error = await model
          .withStructuredOutput(schema)
          .invoke("Hi")
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(OutputParserException);
        expect((error as Error).message).toContain("schema_enforcement_failed");
      }
    }
  );

  it("reports the failure as a null parse with includeRaw", async () => {
    mockGenerate(
      new AIMessage({
        content: '{"answer": "42"}',
        response_metadata: failedMetadata,
      })
    );
    const model = new ChatAnthropic({
      model: "claude-opus-5-6",
      apiKey: "test",
    });
    const structured = model.withStructuredOutput(
      z.object({ answer: z.string() }),
      { method: "jsonSchema", includeRaw: true }
    );

    const result = await structured.invoke("Hi");
    expect(result.parsed).toBeNull();
    expect(result.raw.response_metadata.finish_reason).toBe(
      "schema_enforcement_failed"
    );
  });

  it.each([
    ["end_turn", false],
    ["schema_enforcement_failed", true],
  ])(
    "streams partial structured output with stop reason %s",
    async (stopReason, shouldThrow) => {
      vi.spyOn(
        ChatAnthropic.prototype as any,
        "_streamResponseChunks"
      ).mockImplementation(async function* () {
        for await (const message of chunks(stopReason)) {
          yield new ChatGenerationChunk({ text: message.text, message });
        }
      });
      const model = new ChatAnthropic({
        model: "claude-opus-5-6",
        apiKey: "test",
      });
      const structured = model.withStructuredOutput(
        {
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
        },
        { method: "jsonSchema" }
      );
      const outputs: unknown[] = [];

      const error = await (async () => {
        for await (const output of await structured.stream("Hi")) {
          outputs.push(output);
        }
      })().catch((e: unknown) => e);

      // Partial output streams before the last chunk carries the stop
      // reason, so streamed values are unverified until the stream ends.
      expect(outputs.length).toBeGreaterThan(1);
      if (shouldThrow) {
        expect(error).toBeInstanceOf(OutputParserException);
        expect(outputs[outputs.length - 1]).toEqual({ answer: "42" });
      } else {
        expect(error).toBeUndefined();
        expect(outputs[outputs.length - 1]).toEqual({ answer: "42" });
      }
    }
  );
});

describe("jsonSchema structured output with several text blocks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const jsonSchema = {
    type: "object",
    properties: { answer: { type: "string" } },
    required: ["answer"],
  };

  it.each([
    ["zod", z.object({ answer: z.string() })],
    ["JSON schema", jsonSchema],
  ])("parses the last text block (%s)", async (_, schema) => {
    // With server tools, Claude can write stale JSON before the tool call.
    mockGenerate(
      new AIMessage({
        content: [
          { type: "text", text: '{"answer": "stale"}' },
          {
            type: "server_tool_use",
            id: "srvtoolu_1",
            name: "web_search",
            input: { query: "6 x 7" },
          },
          { type: "web_search_tool_result", tool_use_id: "srvtoolu_1" },
          { type: "text", text: '{"answer": "42"}' },
          { type: "text", text: "" },
        ],
        response_metadata: {
          model_provider: "anthropic",
          ...finishReasonResponseMetadata("end_turn"),
        },
      })
    );
    const model = new ChatAnthropic({
      model: "claude-sonnet-5-6",
      apiKey: "test",
    });
    const structured = model.withStructuredOutput(schema, {
      method: "jsonSchema",
    });

    expect(await structured.invoke("Hi")).toEqual({ answer: "42" });
  });

  it("streams the last text block", async () => {
    vi.spyOn(
      ChatAnthropic.prototype as any,
      "_streamResponseChunks"
    ).mockImplementation(async function* () {
      const blocks = [
        { type: "text", text: '{"answer": "stale"}', index: 0 },
        { type: "text", text: '{"answer": "4', index: 1 },
        { type: "text", text: '2"}', index: 1 },
      ];
      for (const block of blocks) {
        const message = new AIMessageChunk({ content: [block] });
        yield new ChatGenerationChunk({ text: message.text, message });
      }
      const message = new AIMessageChunk({
        content: "",
        response_metadata: finishReasonResponseMetadata("end_turn"),
      });
      yield new ChatGenerationChunk({ text: "", message });
    });
    const model = new ChatAnthropic({
      model: "claude-sonnet-5-6",
      apiKey: "test",
    });
    const structured = model.withStructuredOutput(jsonSchema, {
      method: "jsonSchema",
    });
    const outputs: unknown[] = [];
    for await (const output of await structured.stream("Hi")) {
      outputs.push(output);
    }

    expect(outputs.at(-1)).toEqual({ answer: "42" });
  });
});
