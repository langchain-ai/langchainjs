import { describe, expect, it } from "vitest";
import { z } from "zod/v3";

import { AIMessage } from "@langchain/core/messages";

import { createAgent, toolStrategy } from "../index.js";
import { StructuredOutputParsingError } from "../errors.js";
import { FakeToolCallingModel } from "./utils.js";

describe("toolStrategy errors with handleError: false", () => {
  it("attaches the model response to StructuredOutputParsingError", async () => {
    const model = new FakeToolCallingModel({
      toolCalls: [[{ name: "extract-1", args: { title: 1 }, id: "call_1" }]],
    });
    const agent = createAgent({
      model,
      tools: [],
      responseFormat: toolStrategy(z.object({ title: z.string() }), {
        handleError: false,
      }),
    });

    let caught: unknown;
    try {
      await agent.invoke({ messages: [{ role: "user", content: "title?" }] });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StructuredOutputParsingError);
    const parsingError = caught as StructuredOutputParsingError;
    expect(parsingError.toolName).toBe("extract-1");
    expect(parsingError.aiMessage).toBeInstanceOf(AIMessage);
    expect(parsingError.aiMessage?.tool_calls?.[0]).toMatchObject({
      id: "call_1",
      name: "extract-1",
      args: { title: 1 },
    });
  });
});
