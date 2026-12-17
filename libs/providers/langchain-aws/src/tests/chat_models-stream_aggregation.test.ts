import { describe, test, expect, vi } from "vitest";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { ChatBedrockConverse } from "../chat_models.js";

const TOOL_CALLS = 1_000;

// Bedrock Converse streams a `toolUse` start, then input deltas that name the call by index alone.
function makeChunks(): ChatGenerationChunk[] {
  const chunks: ChatGenerationChunk[] = [];
  for (let i = 0; i < TOOL_CALLS; i += 1) {
    chunks.push(
      new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: "",
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              index: i,
              id: `call_${i}`,
              name: "lookup",
            },
          ],
        }),
      }),
      new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: "",
          tool_call_chunks: [
            { type: "tool_call_chunk", index: i, args: `{"id": ${i}}` },
          ],
        }),
      })
    );
  }
  chunks.push(
    new ChatGenerationChunk({
      text: "",
      generationInfo: { finish_reason: "end_turn" },
      message: new AIMessageChunk({
        content: "",
        response_metadata: { finish_reason: "end_turn" },
      }),
    })
  );
  return chunks;
}

function stubStream(model: object) {
  vi.spyOn(
    model as {
      _streamResponseChunks: () => AsyncGenerator<ChatGenerationChunk>;
    },
    "_streamResponseChunks"
  ).mockImplementation(async function* () {
    yield* makeChunks();
  });
}

// What `_generate` returned when it folded the stream with `concat`.
function concatFold(): ChatGenerationChunk {
  let folded: ChatGenerationChunk | undefined;
  for (const chunk of makeChunks()) folded = folded?.concat(chunk) ?? chunk;
  return folded!;
}

describe("_generate with streaming", () => {
  test("aggregates many parallel tool calls without folding concat", async () => {
    const model = new ChatBedrockConverse({
      region: "us-east-1",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      streaming: true,
    });
    stubStream(model);
    const expected = concatFold();
    const generationConcat = vi.spyOn(ChatGenerationChunk.prototype, "concat");
    const messageConcat = vi.spyOn(AIMessageChunk.prototype, "concat");
    try {
      const result = await model._generate(
        [new HumanMessage("hi")],
        {} as (typeof model)["ParsedCallOptions"]
      );

      expect(generationConcat).not.toHaveBeenCalled();
      expect(messageConcat).not.toHaveBeenCalled();
      const [generation] = result.generations;
      expect(generation.message).toEqual(expected.message);
      expect(generation.text).toEqual(expected.text);
      const toolCalls = (generation.message as AIMessageChunk).tool_calls;
      expect(toolCalls).toHaveLength(TOOL_CALLS);
      expect(toolCalls?.[TOOL_CALLS - 1]).toMatchObject({
        id: `call_${TOOL_CALLS - 1}`,
        name: "lookup",
        args: { id: TOOL_CALLS - 1 },
      });
    } finally {
      generationConcat.mockRestore();
      messageConcat.mockRestore();
    }
  });
});
