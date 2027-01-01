import { test, expect } from "vitest";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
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

test("convertToOllamaMessages sends tool_name with tool results", () => {
  const aiMsg = new AIMessage({
    content: "",
    tool_calls: [
      { id: "call_1", name: "get_weather", args: { city: "Tokyo" } },
      { id: "call_2", name: "get_time", args: { city: "Tokyo" } },
    ],
  });
  const result = convertToOllamaMessages([
    aiMsg,
    new ToolMessage({ content: "sunny", tool_call_id: "call_1" }),
    new ToolMessage({ content: "10:00", tool_call_id: "call_2" }),
  ]);

  expect(result.slice(1)).toEqual([
    { role: "tool", content: "sunny", tool_name: "get_weather" },
    { role: "tool", content: "10:00", tool_name: "get_time" },
  ]);
});

test("convertToOllamaMessages uses ToolMessage name when set", () => {
  const result = convertToOllamaMessages([
    new ToolMessage({
      content: "sunny",
      tool_call_id: "call_1",
      name: "get_weather",
    }),
  ]);

  expect(result).toEqual([
    { role: "tool", content: "sunny", tool_name: "get_weather" },
  ]);
});

test("convertToOllamaMessages leaves out tool_name for an unmatched tool_call_id", () => {
  const result = convertToOllamaMessages([
    new ToolMessage({ content: "sunny", tool_call_id: "call_1" }),
  ]);

  expect(result).toEqual([{ role: "tool", content: "sunny" }]);
});

test("convertToOllamaMessages does not reuse a tool name once its result is sent", () => {
  const result = convertToOllamaMessages([
    new AIMessage({
      content: "",
      tool_calls: [
        { id: "call_1", name: "get_weather", args: { city: "Tokyo" } },
      ],
    }),
    new ToolMessage({ content: "sunny", tool_call_id: "call_1" }),
    new ToolMessage({ content: "rainy", tool_call_id: "call_1" }),
  ]);

  expect(result.slice(1)).toEqual([
    { role: "tool", content: "sunny", tool_name: "get_weather" },
    { role: "tool", content: "rainy" },
  ]);
});
