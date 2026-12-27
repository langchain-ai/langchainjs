import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { ReducedValue, StateSchema } from "@langchain/langgraph";

import { createAgent, createMiddleware } from "../index.js";
import { modelCallLimitMiddleware } from "../middleware/modelCallLimit.js";
import { FakeToolCallingModel } from "./utils.js";

describe("middleware streaming updates", () => {
  it("emits only hook updates without replaying previous messages", async () => {
    const echo = tool(async ({ text }) => `echo:${text}`, {
      name: "echo",
      description: "Echo the input",
      schema: z.object({ text: z.string() }),
    });
    const model = new FakeToolCallingModel({
      toolCalls: [
        [{ name: "echo", args: { text: "a" }, id: "call_1" }],
        [{ name: "echo", args: { text: "b" }, id: "call_2" }],
        [],
      ],
    });
    const counter = createMiddleware({
      name: "Counter",
      stateSchema: z.object({ calls: z.number().default(0) }),
      beforeModel: () => ({}),
      afterModel: (state) => ({ calls: state.calls + 1 }),
    });
    const agent = createAgent({
      model,
      tools: [echo],
      middleware: [counter, modelCallLimitMiddleware({ runLimit: 10 })],
    });

    const updates: Record<string, unknown>[] = [];
    const stream = await agent.stream(
      { messages: [new HumanMessage("hi")] },
      { streamMode: "updates" }
    );
    for await (const chunk of stream) {
      updates.push(chunk);
    }
    const middlewareUpdates = updates.flatMap((chunk) =>
      Object.entries(chunk).filter(
        ([node]) =>
          node.startsWith("Counter.") ||
          node.startsWith("ModelCallLimitMiddleware.")
      )
    );
    expect(middlewareUpdates.length).toBeGreaterThan(0);
    for (const [, update] of middlewareUpdates) {
      expect(update).not.toHaveProperty("messages");
    }
    expect(
      middlewareUpdates
        .filter(([node]) => node === "Counter.after_model")
        .map(([, update]) => (update as { calls: number }).calls)
    ).toEqual([1, 2, 3]);
  });

  it("applies explicit message and reducer updates once", async () => {
    const middleware = createMiddleware({
      name: "Reduced",
      stateSchema: new StateSchema({
        count: new ReducedValue(z.number(), {
          inputSchema: z.number(),
          reducer: (current, update) => current + update,
        }),
      }),
      beforeModel: () => ({}),
      afterModel: () => ({
        count: 1,
        messages: [new AIMessage("middleware message")],
      }),
    });
    const agent = createAgent({
      model: new FakeToolCallingModel(),
      tools: [],
      middleware: [middleware],
    });

    const result = await agent.invoke({
      messages: [new HumanMessage("hi")],
      count: 10,
    });
    expect(result.count).toBe(11);
    expect(result.messages).toHaveLength(3);
    expect(result.messages.at(-1)?.content).toBe("middleware message");
  });
});
