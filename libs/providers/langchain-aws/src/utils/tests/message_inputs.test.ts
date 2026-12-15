import { describe, expect, test } from "vitest";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { convertToConverseMessages } from "../message_inputs.js";

describe("convertToConverseMessages", () => {
  test("drops whitespace-only assistant turns without tool blocks", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("Hello"),
      new AIMessage({ content: " \t\n " }),
      new HumanMessage("Follow up"),
    ]);

    expect(converseMessages).toEqual([
      {
        role: "user",
        content: [{ text: "Hello" }],
      },
      {
        role: "user",
        content: [{ text: "Follow up" }],
      },
    ]);
  });

  test("preserves tool-only assistant messages with empty or whitespace content", () => {
    const { converseMessages } = convertToConverseMessages([
      new AIMessage({
        content: [],
        tool_calls: [{ id: "call_1", name: "get_weather", args: {} }],
      }),
      new AIMessage({
        content: "\n\n",
        tool_calls: [{ id: "call_2", name: "get_time", args: {} }],
      }),
    ]);

    expect(converseMessages).toEqual([
      {
        role: "assistant",
        content: [
          {
            toolUse: {
              toolUseId: "call_1",
              name: "get_weather",
              input: {},
            },
          },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            toolUse: {
              toolUseId: "call_2",
              name: "get_time",
              input: {},
            },
          },
        ],
      },
    ]);
  });

  test("preserves non-empty string content on assistant messages", () => {
    const { converseMessages } = convertToConverseMessages([
      new AIMessage({ content: "  Hello world  " }),
    ]);

    expect(converseMessages).toEqual([
      {
        role: "assistant",
        content: [{ text: "  Hello world  " }],
      },
    ]);
  });
});
