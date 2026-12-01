import { describe, expect, test } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { convertToConverseMessages } from "../message_inputs.js";

describe("convertToConverseMessages", () => {
  test("skips whitespace-only string content on assistant messages", () => {
    const { converseMessages } = convertToConverseMessages([
      new AIMessage({
        content: "\n\n",
        tool_calls: [{ id: "call_1", name: "get_weather", args: {} }],
      }),
      new AIMessage({ content: "   \t\n " }),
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
        content: [],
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
