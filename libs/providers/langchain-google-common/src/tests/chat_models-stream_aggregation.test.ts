import { describe, test, expect, vi } from "vitest";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { ChatGoogleBase, ChatGoogleBaseInput } from "../chat_models.js";
import type { GoogleAbstractedClient } from "../auth.js";
import type { GoogleAIBaseLLMInput } from "../types.js";
import { authOptions, MockClient, MockClientAuthInfo } from "./mock.js";

class TestChatGoogle extends ChatGoogleBase<MockClientAuthInfo> {
  constructor(fields?: ChatGoogleBaseInput<MockClientAuthInfo>) {
    super(fields);
  }

  buildAbstractedClient(
    fields?: GoogleAIBaseLLMInput<MockClientAuthInfo>
  ): GoogleAbstractedClient {
    return new MockClient(authOptions(fields));
  }

  buildApiKey(): string | undefined {
    return undefined;
  }
}

const TOOL_CALLS = 1_000;

// Gemini streams each function call whole, one chunk per call.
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
      text: "",
      generationInfo: { finish_reason: "STOP" },
      message: new AIMessageChunk({
        content: "",
        response_metadata: { finish_reason: "STOP" },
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
    const model = new TestChatGoogle({ streaming: true });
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
