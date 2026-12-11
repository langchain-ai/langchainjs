import { test, expect } from "vitest";

import { AIMessage } from "../ai.js";

const toolCall = {
  id: "tooluse_1",
  name: "get_weather",
  args: { city: "SF" },
  type: "tool_call" as const,
};

const expected = { type: "tool_call" as const, ...toolCall };

test("bedrock-converse contentBlocks include tool calls next to text", () => {
  const message = new AIMessage({
    content: [{ type: "text", text: "Let me check." }],
    tool_calls: [toolCall],
    response_metadata: { model_provider: "bedrock-converse" },
  });

  expect(message.contentBlocks).toEqual([
    { type: "text", text: "Let me check." },
    expected,
  ]);
});

test("bedrock-converse contentBlocks of a tool-only message omit empty text", () => {
  const message = new AIMessage({
    content: "",
    tool_calls: [toolCall],
    response_metadata: { model_provider: "bedrock-converse" },
  });

  expect(message.contentBlocks).toEqual([expected]);
});
