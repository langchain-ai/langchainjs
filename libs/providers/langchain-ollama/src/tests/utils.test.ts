import { test, expect } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import {
  convertOllamaMessagesToLangChain,
  convertToOllamaMessages,
} from "../utils.js";

test("convertOllamaMessagesToLangChain separates thinking into reasoning_content", () => {
  const msg = {
    role: "assistant",
    content: "Hello! How can I help?",
    thinking: "We should respond politely.",
  } as unknown as Parameters<typeof convertOllamaMessagesToLangChain>[0];

  const chunk = convertOllamaMessagesToLangChain(msg);

  expect(typeof chunk.content === "string" ? chunk.content : "").toBe(
    "Hello! How can I help?"
  );
  expect(chunk.additional_kwargs?.reasoning_content).toBe(
    "We should respond politely."
  );
});

test("convertToOllamaMessages preserves tool_calls when AIMessage content is a string", () => {
  const aiMsg = new AIMessage({
    content: "I'll look that up for you.",
    tool_calls: [
      {
        id: "call_123",
        name: "get_weather",
        args: { location: "San Francisco" },
      },
    ],
  });

  const result = convertToOllamaMessages([aiMsg]);

  const toolCallMsg = result.find(
    (m) => m.tool_calls && m.tool_calls.length > 0
  );
  expect(toolCallMsg).toBeDefined();
  expect(toolCallMsg!.content).toBe("I'll look that up for you.");
  // Ollama's `ToolCall` type declares only `function`; the converter also sends `id` and `type`.
  expect(toolCallMsg!.tool_calls![0]).toMatchObject({
    id: "call_123",
    type: "function",
  });
  expect(toolCallMsg!.tool_calls![0].function.name).toBe("get_weather");
  expect(toolCallMsg!.tool_calls![0].function.arguments).toEqual({
    location: "San Francisco",
  });
});

test("convertToOllamaMessages preserves tool_calls when AIMessage content is empty string", () => {
  const aiMsg = new AIMessage({
    content: "",
    tool_calls: [
      {
        id: "call_456",
        name: "search",
        args: { query: "test" },
      },
    ],
  });

  const result = convertToOllamaMessages([aiMsg]);

  expect(result).toHaveLength(1);
  expect(result[0].content).toBe("");
  expect(result[0].tool_calls).toBeDefined();
  expect(result[0].tool_calls![0].function.name).toBe("search");
});

test("convertToOllamaMessages returns string content for AIMessage without tool_calls", () => {
  const aiMsg = new AIMessage({
    content: "Hello!",
  });

  const result = convertToOllamaMessages([aiMsg]);

  expect(result).toHaveLength(1);
  expect(result[0].content).toBe("Hello!");
  expect(result[0].tool_calls).toBeUndefined();
});

test("convertToOllamaMessages keeps tool_calls of an AIMessage with v1 content blocks", () => {
  const aiMsg = new AIMessage({
    content: [
      { type: "reasoning", reasoning: "Need the weather." },
      {
        type: "tool_call",
        id: "call_1",
        name: "get_weather",
        args: { city: "Paris" },
      },
    ],
    tool_calls: [
      { id: "call_1", name: "get_weather", args: { city: "Paris" } },
    ],
    response_metadata: { output_version: "v1" },
  });

  expect(convertToOllamaMessages([aiMsg])).toEqual([
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "get_weather", arguments: { city: "Paris" } },
        },
      ],
    },
  ]);
});

test("convertToOllamaMessages keeps text and tool_calls of an AIMessage with text blocks", () => {
  const aiMsg = new AIMessage({
    content: [{ type: "text", text: "Checking the weather." }],
    tool_calls: [
      { id: "call_1", name: "get_weather", args: { city: "Paris" } },
    ],
  });

  const result = convertToOllamaMessages([aiMsg]);

  expect(result).toHaveLength(2);
  expect(result[0].content).toBe("Checking the weather.");
  expect(result[1].tool_calls![0].function.name).toBe("get_weather");
});

test("convertToOllamaMessages rejects tool_use blocks without tool_calls", () => {
  const aiMsg = new AIMessage({
    content: [
      { type: "tool_use", id: "call_1", name: "get_weather", input: {} },
    ],
  });

  expect(() => convertToOllamaMessages([aiMsg])).toThrow(
    "'tool_use' content type is not supported without tool calls."
  );
});
