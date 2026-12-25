import { describe, test, expect, vi } from "vitest";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { ChatXAIResponses } from "../responses.js";

const TOOL_CALLS = 1_000;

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
              args: `{"id": ${i}}`,
            },
          ],
        }),
      })
    );
  }
  chunks.push(
    new ChatGenerationChunk({
      text: "done",
      generationInfo: { finish_reason: "stop" },
      message: new AIMessageChunk({
        content: "done",
        usage_metadata: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
      }),
    })
  );
  return chunks;
}

function concatFold(): ChatGenerationChunk {
  let folded: ChatGenerationChunk | undefined;
  for (const chunk of makeChunks()) {
    chunk.message.response_metadata = {
      ...chunk.generationInfo,
      ...chunk.message.response_metadata,
    };
    folded = folded?.concat(chunk) ?? chunk;
  }
  return folded!;
}

describe("ChatXAIResponses _generate with streaming", () => {
  test("aggregates many parallel tool calls without folding concat", async () => {
    const model = new ChatXAIResponses({
      apiKey: "test",
      model: "grok-4",
      streaming: true,
    });
    vi.spyOn(model, "_streamResponseChunks").mockImplementation(
      async function* () {
        yield* makeChunks();
      }
    );
    const expected = concatFold();
    const generationConcat = vi.spyOn(ChatGenerationChunk.prototype, "concat");
    const messageConcat = vi.spyOn(AIMessageChunk.prototype, "concat");
    try {
      const result = await model._generate([new HumanMessage("hi")], {});

      expect(generationConcat).not.toHaveBeenCalled();
      expect(messageConcat).not.toHaveBeenCalled();
      const [generation] = result.generations;
      expect(generation.message).toEqual(expected.message);
      expect(generation.text).toEqual(expected.text);
      expect(generation.generationInfo).toEqual(expected.generationInfo);
      expect(result.llmOutput?.estimatedTokenUsage).toEqual(
        (expected.message as AIMessageChunk).usage_metadata
      );
      expect((generation.message as AIMessageChunk).tool_calls).toHaveLength(
        TOOL_CALLS
      );
    } finally {
      generationConcat.mockRestore();
      messageConcat.mockRestore();
    }
  });
});
