import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { tool } from "@langchain/core/tools";
import { Command } from "@langchain/langgraph";
import { MemorySaver } from "@langchain/langgraph-checkpoint";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v3";
import { createAgent, createMiddleware } from "../../index.js";
import { FakeToolCallingModel } from "../../tests/utils.js";
import { humanInTheLoopMiddleware } from "../hitl.js";
import { piiMiddleware, toolSearchMiddleware } from "../index.js";

const lookupOrder = tool(({ id }) => `Order ${id}`, {
  name: "lookup_order",
  description: "Look up an order by ID",
  schema: z.object({ id: z.string() }),
});
const lookupUser = tool(({ email }) => `User ${email}`, {
  name: "lookup_user",
  description: "Look up a user account by email",
  schema: z.object({ email: z.string() }),
});

function dispatch(id: string, name: string, args: Record<string, unknown>) {
  return { id, name: "call_tool", args: { name, arguments: args } };
}

describe("toolSearchMiddleware", () => {
  it("hides the catalog, returns the best match's schema, and runs the target through middleware", async () => {
    const observeModel = vi.fn();
    const observeTool = vi.fn();
    const observer = createMiddleware({
      name: "Observer",
      wrapModelCall(request, handler) {
        observeModel(
          request.tools.map(({ name }) => name),
          request.messages.flatMap((message) =>
            AIMessage.isInstance(message) ? (message.tool_calls ?? []) : []
          )
        );
        return handler(request);
      },
      wrapToolCall(request, handler) {
        observeTool(request.toolCall.name);
        return handler(request);
      },
    });
    const call = dispatch("d1", "lookup_order", { id: "123" });
    const agent = createAgent({
      model: new FakeToolCallingModel({
        toolCalls: [
          [{ id: "s1", name: "tool_search", args: { query: "lookup order" } }],
          [call],
          [],
        ],
      }),
      tools: [
        tool(() => "ready", {
          name: "health",
          description: "Check health",
          schema: z.object({}),
        }),
      ],
      middleware: [
        toolSearchMiddleware({
          searchableTools: [lookupUser, lookupOrder],
          limit: 1,
        }),
        observer,
      ],
    });

    const result = await agent.invoke({
      messages: [{ role: "user", content: "Look up my order" }],
    });
    for (const [names] of observeModel.mock.calls) {
      expect(names).toEqual(["health", "tool_search", "call_tool"]);
    }
    expect(observeModel.mock.lastCall?.[1]).toContainEqual(
      expect.objectContaining(call)
    );
    expect(observeTool).toHaveBeenCalledWith("lookup_order");
    const [search, output] = result.messages.filter(ToolMessage.isInstance);
    expect(JSON.parse(String(search.content))).toEqual([
      expect.objectContaining({
        name: "lookup_order",
        parameters: expect.objectContaining({
          properties: { id: { type: "string" } },
        }),
      }),
    ]);
    expect(output).toMatchObject({
      name: "lookup_order",
      tool_call_id: "d1",
      content: "Order 123",
    });
  });

  it("approves the real target and replays the dispatcher after resuming a checkpoint", async () => {
    const run = vi.fn(({ id }: { id: string }) => `Order ${id}`);
    const target = tool(run, {
      name: "lookup_order",
      description: "Look up an order by ID",
      schema: z.object({ id: z.string() }),
    });
    const call = {
      ...dispatch("d1", target.name, { id: "123" }),
      type: "tool_call" as const,
    };
    const model = fakeModel()
      .respond(
        new AIMessage({
          content: [call],
          response_metadata: { output_version: "v1" },
        })
      )
      .respond((messages) => {
        const ai = messages.find(AIMessage.isInstance);
        expect(ai?.tool_calls).toEqual([call]);
        expect(ai?.content).toEqual([call]);
        expect(messages.find(ToolMessage.isInstance)).toMatchObject({
          name: "call_tool",
          tool_call_id: "d1",
          content: "Order 123",
        });
        return new AIMessage("Done");
      });
    const agent = createAgent({
      model,
      checkpointer: new MemorySaver(),
      middleware: [
        toolSearchMiddleware({ searchableTools: [target] }),
        humanInTheLoopMiddleware({ interruptOn: { lookup_order: true } }),
      ],
    });
    const config = { configurable: { thread_id: "deferred-approval" } };
    await agent.invoke(
      { messages: [{ role: "user", content: "Look up order 123" }] },
      config
    );
    expect(run).not.toHaveBeenCalled();
    const state = await agent.graph.getState(config);
    expect(state.tasks[0]?.interrupts[0]?.value).toMatchObject({
      actionRequests: [
        expect.objectContaining({ name: "lookup_order", args: { id: "123" } }),
      ],
    });
    await agent.invoke(
      new Command({ resume: { decisions: [{ type: "approve" }] } }),
      config
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("replays the dispatcher after PII middleware rewrites the AI message", async () => {
    const call = {
      ...dispatch("d1", lookupOrder.name, { id: "123" }),
      type: "tool_call" as const,
    };
    const model = fakeModel()
      .respond(
        new AIMessage({ content: "Contact ai@example.com", tool_calls: [call] })
      )
      .respond((messages) => {
        expect(messages.find(AIMessage.isInstance)).toMatchObject({
          content: "Contact [REDACTED_EMAIL]",
          tool_calls: [call],
        });
        expect(messages.find(ToolMessage.isInstance)).toMatchObject({
          name: "call_tool",
          tool_call_id: "d1",
          content: "Order 123",
        });
        return new AIMessage("Done");
      });
    const agent = createAgent({
      model,
      middleware: [
        toolSearchMiddleware({ searchableTools: [lookupOrder] }),
        piiMiddleware("email", { strategy: "redact", applyToOutput: true }),
      ],
    });

    await agent.invoke({
      messages: [{ role: "user", content: "Look up order 123" }],
    });
  });

  it("rejects dispatch outside the catalog and applies the target tool's input validation", async () => {
    const visible = vi.fn(() => "ready");
    const agent = createAgent({
      model: new FakeToolCallingModel({
        toolCalls: [
          [
            dispatch("d1", "health", {}),
            dispatch("d2", "lookup_order", { id: 123 }),
          ],
          [],
        ],
      }),
      tools: [
        tool(visible, {
          name: "health",
          description: "Check health",
          schema: z.object({}),
        }),
      ],
      middleware: [toolSearchMiddleware({ searchableTools: [lookupOrder] })],
    });

    const result = await agent.invoke({
      messages: [{ role: "user", content: "Run these tools" }],
    });
    const outputs = result.messages.filter(ToolMessage.isInstance);
    expect(
      outputs.find(({ tool_call_id }) => tool_call_id === "d1")
    ).toMatchObject({
      name: "call_tool",
      content: expect.stringContaining("could not be dispatched"),
    });
    expect(
      outputs.find(({ tool_call_id }) => tool_call_id === "d2")
    ).toMatchObject({ status: "error" });
    expect(visible).not.toHaveBeenCalled();
  });
});
