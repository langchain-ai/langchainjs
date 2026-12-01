import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { describe, expect, test } from "vitest";
import { convertToConverseMessages } from "../../utils/message_inputs.js";

describe("convertAIMessageToConverseMessage whitespace-only string content", () => {
  test("does not replay whitespace-only string content as a text block", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("weather?"),
      new AIMessage({
        content: "\n\n",
        tool_calls: [{ id: "toolu_1", name: "get_weather", args: { city: "SP" } }],
      }),
      new ToolMessage({ content: "sunny", tool_call_id: "toolu_1" }),
    ]);

    expect(converseMessages[1].role).toBe("assistant");
    expect(converseMessages[1].content).toEqual([
      { toolUse: { toolUseId: "toolu_1", name: "get_weather", input: { city: "SP" } } },
    ]);
  });

  test("drops whitespace-only content the same way it drops an empty string", () => {
    const blank = convertToConverseMessages([new AIMessage({ content: " \n\t " })]);
    const empty = convertToConverseMessages([new AIMessage({ content: "" })]);
    expect(blank.converseMessages).toEqual(empty.converseMessages);
  });

  test("still keeps text that has non-whitespace characters", () => {
    const { converseMessages } = convertToConverseMessages([
      new AIMessage({
        content: " Let me check.\n",
        tool_calls: [{ id: "toolu_2", name: "get_weather", args: { city: "SP" } }],
      }),
    ]);

    expect(converseMessages[0].content).toEqual([
      { text: " Let me check.\n" },
      { toolUse: { toolUseId: "toolu_2", name: "get_weather", input: { city: "SP" } } },
    ]);
  });
});
