import { describe, expect, test } from "vitest";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { convertToConverseMessages } from "../message_inputs.js";

function rolesOf(messages: Array<{ role?: string }>): string[] {
  return messages.map((message) => message.role ?? "");
}

function rolesAlternate(roles: string[]): boolean {
  return roles.every((role, index) => index === 0 || role !== roles[index - 1]);
}

describe("convertToConverseMessages same-role merging", () => {
  test("merges a human follow-up into the preceding tool-result user turn", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("weather?"),
      new AIMessage({
        content: "",
        tool_calls: [{ id: "toolu_1", name: "get_weather", args: {} }],
      }),
      new ToolMessage({ content: "sunny", tool_call_id: "toolu_1" }),
      new HumanMessage("and tomorrow?"),
    ]);

    const roles = rolesOf(converseMessages);
    expect(roles).toEqual(["user", "assistant", "user"]);
    expect(rolesAlternate(roles)).toBe(true);
    expect(converseMessages[2]?.content).toEqual([
      {
        toolResult: {
          toolUseId: "toolu_1",
          content: [{ text: "sunny" }],
        },
      },
      { text: "and tomorrow?" },
    ]);
  });

  test("merges parallel tool results and a following human note into one user turn", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("weather?"),
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "toolu_1", name: "get_weather", args: { day: "today" } },
          { id: "toolu_2", name: "get_weather", args: { day: "tomorrow" } },
        ],
      }),
      new ToolMessage({ content: "sunny", tool_call_id: "toolu_1" }),
      new ToolMessage({ content: "rainy", tool_call_id: "toolu_2" }),
      new HumanMessage("thanks"),
    ]);

    const roles = rolesOf(converseMessages);
    expect(roles).toEqual(["user", "assistant", "user"]);
    expect(rolesAlternate(roles)).toBe(true);
    expect(converseMessages[2]?.content).toEqual([
      {
        toolResult: {
          toolUseId: "toolu_1",
          content: [{ text: "sunny" }],
        },
      },
      {
        toolResult: {
          toolUseId: "toolu_2",
          content: [{ text: "rainy" }],
        },
      },
      { text: "thanks" },
    ]);
  });

  test("merges consecutive human messages into one user turn", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("first"),
      new HumanMessage("second"),
      new AIMessage("ok"),
      new HumanMessage("third"),
    ]);

    const roles = rolesOf(converseMessages);
    expect(roles).toEqual(["user", "assistant", "user"]);
    expect(rolesAlternate(roles)).toBe(true);
    expect(converseMessages[0]?.content).toEqual([
      { text: "first" },
      { text: "second" },
    ]);
    expect(converseMessages[2]?.content).toEqual([{ text: "third" }]);
  });

  test("merges user turns that are only separated by a system message", () => {
    const { converseMessages, converseSystem } = convertToConverseMessages([
      new HumanMessage("first"),
      new SystemMessage("be brief"),
      new HumanMessage("second"),
    ]);

    expect(converseSystem).toEqual([{ text: "be brief" }]);
    expect(rolesOf(converseMessages)).toEqual(["user"]);
    expect(rolesAlternate(rolesOf(converseMessages))).toBe(true);
    expect(converseMessages[0]?.content).toEqual([
      { text: "first" },
      { text: "second" },
    ]);
  });

  test("merges consecutive assistant messages without dropping tool use blocks", () => {
    const { converseMessages } = convertToConverseMessages([
      new HumanMessage("go"),
      new AIMessage({
        content: "checking",
        tool_calls: [{ id: "call_1", name: "lookup", args: { q: "a" } }],
      }),
      new AIMessage("done"),
    ]);

    const roles = rolesOf(converseMessages);
    expect(roles).toEqual(["user", "assistant"]);
    expect(rolesAlternate(roles)).toBe(true);
    expect(converseMessages[1]?.content).toEqual([
      { text: "checking" },
      {
        toolUse: {
          toolUseId: "call_1",
          name: "lookup",
          input: { q: "a" },
        },
      },
      { text: "done" },
    ]);
  });
});
