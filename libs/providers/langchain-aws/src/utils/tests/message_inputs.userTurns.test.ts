import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { describe, expect, test } from "vitest";
import { convertToConverseMessages } from "../../utils/message_inputs.js";

describe("convertToConverseMessages user turn alternation", () => {
  test("joins a human message that follows tool results into the same user turn", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("weather?"),
      new AIMessage({
        content: "",
        tool_calls: [{ id: "toolu_1", name: "get_weather", args: {} }],
      }),
      new ToolMessage({ content: "sunny", tool_call_id: "toolu_1" }),
      new HumanMessage("and tomorrow?"),
    ]);

    expect(converseMessages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(converseMessages[2].content).toEqual([
      { toolResult: { toolUseId: "toolu_1", content: [{ text: "sunny" }] } },
      { text: "and tomorrow?" },
    ]);
  });

  test("still merges parallel tool results of one assistant turn", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("weather in two cities?"),
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "toolu_1", name: "get_weather", args: {} },
          { id: "toolu_2", name: "get_weather", args: {} },
        ],
      }),
      new ToolMessage({ content: "sunny", tool_call_id: "toolu_1" }),
      new ToolMessage({ content: "rainy", tool_call_id: "toolu_2" }),
    ]);

    expect(converseMessages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(converseMessages[2].content).toHaveLength(2);
  });

  test("leaves two human messages alone", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("first"),
      new HumanMessage("second"),
    ]);

    expect(converseMessages.map((message) => message.role)).toEqual([
      "user",
      "user",
    ]);
  });
});
