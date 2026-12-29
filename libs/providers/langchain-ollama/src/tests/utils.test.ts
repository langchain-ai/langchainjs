import { test, expect } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { ChatModelStream } from "@langchain/core/language_models/stream";
import {
  convertOllamaMessagesToLangChain,
  convertToOllamaMessages,
} from "../utils.js";
import { convertOllamaStream } from "../utils/stream_events.js";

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
    additional_kwargs: { reasoning_content: "I should check the weather." },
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
  expect(toolCallMsg?.thinking).toBe("I should check the weather.");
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
  expect(result[0]).not.toHaveProperty("thinking");
});

test.each(["The tool returned sunny weather.", ""])(
  "convertToOllamaMessages replays reasoning_content %j as thinking",
  (thinking) => {
    const message = new AIMessage({
      content: "It is sunny.",
      additional_kwargs: { reasoning_content: thinking },
    });

    expect(convertToOllamaMessages([message])).toEqual([
      { role: "assistant", content: "It is sunny.", thinking },
    ]);
  }
);

test("convertToOllamaMessages replays thinking once for array content with tool calls", () => {
  const message = new AIMessage({
    content: [
      { type: "text", text: "Let me search." },
      { type: "tool_use", id: "call_1", name: "search", input: {} },
    ],
    additional_kwargs: { reasoning_content: "I need more information." },
    tool_calls: [{ id: "call_1", name: "search", args: {} }],
  });

  expect(convertToOllamaMessages([message])).toEqual([
    {
      role: "assistant",
      content: "Let me search.",
      thinking: "I need more information.",
    },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "search", arguments: {} },
        },
      ],
    },
  ]);
});

test("convertToOllamaMessages replays reasoning and tool calls from streamed v1 output", async () => {
  async function* chunks() {
    yield { message: { thinking: "I need more information." } };
    yield {
      message: {
        tool_calls: [{ function: { name: "search", arguments: {} } }],
      },
    };
  }
  const message = await new ChatModelStream(
    convertOllamaStream(chunks(), { think: true })
  );

  expect(convertToOllamaMessages([message])).toEqual([
    {
      role: "assistant",
      content: "",
      thinking: "I need more information.",
      tool_calls: [
        { type: "function", function: { name: "search", arguments: {} } },
      ],
    },
  ]);
});

test.each([
  { model_provider: undefined, expected: { thinking: "Plan." } },
  { model_provider: "anthropic", expected: {} },
])(
  "convertToOllamaMessages replays v1 reasoning based on provider $model_provider",
  ({ model_provider, expected }) => {
    const message = new AIMessage({
      content: [
        { type: "reasoning", reasoning: "Plan." },
        { type: "text", text: "Answer." },
      ],
      additional_kwargs: model_provider ? { reasoning_content: "Plan." } : {},
      response_metadata: { output_version: "v1", model_provider },
    });

    expect(convertToOllamaMessages([message])).toEqual([
      { role: "assistant", content: "Answer.", ...expected },
    ]);
  }
);
