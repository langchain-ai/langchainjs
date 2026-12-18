import { describe, test, expect, vi } from "vitest";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import type { Stream } from "@anthropic-ai/sdk/streaming";
import { ChatAnthropic } from "../chat_models.js";
import type { AnthropicMessageStreamEvent } from "../types.js";

const TOOL_CALLS = 1_000;

function* parallelToolUseEvents() {
  yield {
    type: "message_start",
    message: {
      id: "msg_01",
      type: "message",
      role: "assistant",
      content: [],
      model: "claude-sonnet-4-20250514",
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 5, output_tokens: 0 },
    },
  };
  for (let i = 0; i < TOOL_CALLS; i += 1) {
    yield {
      type: "content_block_start",
      index: i,
      content_block: {
        type: "tool_use",
        id: `toolu_${i}`,
        name: "lookup",
        input: {},
      },
    };
    yield {
      type: "content_block_delta",
      index: i,
      delta: { type: "input_json_delta", partial_json: `{"id": ${i}}` },
    };
    yield { type: "content_block_stop", index: i };
  }
  yield {
    type: "message_delta",
    delta: { stop_reason: "tool_use", stop_sequence: null },
    usage: { output_tokens: 2 },
  };
  yield { type: "message_stop" };
}

function makeModel() {
  const model = new ChatAnthropic({
    apiKey: "fake-key",
    model: "claude-sonnet-4-20250514",
    streaming: true,
  });
  vi.spyOn(
    model as unknown as { createStreamWithRetry: () => Promise<unknown> },
    "createStreamWithRetry"
  ).mockImplementation(
    async () =>
      ({
        controller: { abort: () => {} },
        async *[Symbol.asyncIterator]() {
          for (const event of parallelToolUseEvents()) {
            yield event as AnthropicMessageStreamEvent;
          }
        },
      }) as unknown as Stream<AnthropicMessageStreamEvent>
  );
  return model;
}

// What `_generate` returned when it folded the stream with `concat`.
async function concatFold() {
  let folded: ChatGenerationChunk | undefined;
  for await (const chunk of makeModel()._streamResponseChunks(
    [new HumanMessage("hi")],
    {}
  )) {
    folded = folded?.concat(chunk) ?? chunk;
  }
  return folded!;
}

describe("_generate with streaming", () => {
  test("aggregates many parallel tool calls without folding concat", async () => {
    const expected = await concatFold();
    const generationConcat = vi.spyOn(ChatGenerationChunk.prototype, "concat");
    const messageConcat = vi.spyOn(AIMessageChunk.prototype, "concat");
    try {
      const result = await makeModel()._generate(
        [new HumanMessage("hi")],
        {} as ChatAnthropic["ParsedCallOptions"]
      );

      expect(generationConcat).not.toHaveBeenCalled();
      expect(messageConcat).not.toHaveBeenCalled();
      const [generation] = result.generations;
      expect(generation.message).toEqual(expected.message);
      expect(generation.text).toEqual(expected.text);
      const toolCalls = (generation.message as AIMessageChunk).tool_calls;
      expect(toolCalls).toHaveLength(TOOL_CALLS);
      expect(toolCalls?.[TOOL_CALLS - 1]).toMatchObject({
        id: `toolu_${TOOL_CALLS - 1}`,
        name: "lookup",
        args: { id: TOOL_CALLS - 1 },
      });
    } finally {
      generationConcat.mockRestore();
      messageConcat.mockRestore();
    }
  });
});
