import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { tool } from "@langchain/core/tools";
import { z } from "zod/v3";

import { createAgent } from "../../../../index.js";
import { StructuredOutputParsingError } from "../../../../errors.js";
import { createMiddleware } from "../../../../middleware.js";
import { providerStrategy, toolStrategy } from "../../../../responses.js";
import type { ModelRequest } from "../../../../nodes/types.js";
import {
  anthropicPauseTurnMiddleware,
  PauseTurnLimitExceededError,
} from "../pauseTurn.js";

const paused = (index: number) =>
  new AIMessage({
    id: `paused-${index}`,
    content: [
      { type: "text", text: "Let me search for that." },
      {
        type: "server_tool_use",
        id: `srvtoolu_${index}`,
        name: "web_search",
        input: { query: "langgraph latest release" },
      },
    ],
    response_metadata: {
      model_provider: "anthropic",
      stop_reason: "pause_turn",
      finish_state: "suspended",
    },
    usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  });

const final = () =>
  new AIMessage({
    id: "final",
    content: "The latest release is 1.2.",
    response_metadata: {
      model_provider: "anthropic",
      stop_reason: "end_turn",
      finish_state: "complete",
    },
    usage_metadata: { input_tokens: 20, output_tokens: 7, total_tokens: 27 },
  });

const webSearch = { type: "web_search_20250305", name: "web_search" };

const question = () =>
  new HumanMessage("What is the latest LangGraph release?");

describe("anthropicPauseTurnMiddleware", () => {
  it("sends the paused turn back unchanged and returns the whole turn", async () => {
    const first = paused(1);
    const model = fakeModel().respond(first).respond(final());
    const requests: ModelRequest[] = [];
    const record = createMiddleware({
      name: "record",
      wrapModelCall: (request, handler) => {
        requests.push(request as ModelRequest);
        return handler(request);
      },
    });
    const agent = createAgent({
      model,
      tools: [webSearch],
      systemPrompt: "You are a research assistant.",
      middleware: [anthropicPauseTurnMiddleware(), record],
    });

    const result = await agent.invoke({ messages: [question()] });

    expect(model.callCount).toBe(2);
    const [firstCall, continuation] = model.calls;
    expect(continuation.messages.map((m) => m.type)).toEqual([
      "system",
      "human",
      "ai",
    ]);
    expect(continuation.messages[0].content).toEqual(
      firstCall.messages[0].content
    );
    expect(continuation.messages.at(-1)?.content).toEqual(first.content);
    expect(requests).toHaveLength(2);
    expect(requests[1].tools).toEqual(requests[0].tools);
    expect(requests[1].systemPrompt).toBe(requests[0].systemPrompt);
    expect(requests[1].modelSettings).toEqual(requests[0].modelSettings);

    expect(result.messages).toHaveLength(2);
    const answer = result.messages[1] as AIMessage;
    expect(answer.id).toBe("final");
    expect(answer.content).toEqual([
      ...(first.content as unknown[]),
      { type: "text", text: "The latest release is 1.2." },
    ]);
    expect(answer.response_metadata.stop_reason).toBe("end_turn");
    expect(answer.usage_metadata).toMatchObject({
      input_tokens: 30,
      output_tokens: 12,
      total_tokens: 42,
    });
  });

  it("continues until the turn ends", async () => {
    const first = paused(1);
    const second = paused(2);
    const model = fakeModel().respond(first).respond(second).respond(final());
    const agent = createAgent({
      model,
      tools: [],
      middleware: [anthropicPauseTurnMiddleware()],
    });

    const result = await agent.invoke({ messages: [question()] });

    expect(
      model.calls.map((c) => c.messages.slice(1).map((m) => m.id))
    ).toEqual([[], ["paused-1"], ["paused-1", "paused-2"]]);
    const answer = result.messages.at(-1) as AIMessage;
    expect(answer.content).toHaveLength(5);
    expect(answer.response_metadata.finish_state).toBe("complete");
  });

  it.each([
    ["end_turn", { stop_reason: "end_turn", finish_state: "complete" }],
    ["compaction", { stop_reason: "compaction", finish_state: "complete" }],
    ["no metadata", {}],
  ])("returns a turn that is not paused as is (%s)", async (_, metadata) => {
    const reply = new AIMessage({
      content: "Done.",
      response_metadata: { model_provider: "anthropic", ...metadata },
    });
    const model = fakeModel().respond(reply).respond(final());
    const agent = createAgent({
      model,
      tools: [],
      middleware: [anthropicPauseTurnMiddleware()],
    });

    const result = await agent.invoke({ messages: [question()] });

    expect(model.callCount).toBe(1);
    expect(result.messages.at(-1)?.content).toBe("Done.");
  });

  it.each([["openai"], [undefined]])(
    "returns a pause from another provider as is (%s)",
    async (provider) => {
      const reply = new AIMessage({
        content: "Done.",
        response_metadata: {
          ...(provider ? { model_provider: provider } : {}),
          stop_reason: "pause_turn",
          finish_state: "suspended",
        },
      });
      const model = fakeModel().respond(reply).respond(final());
      const agent = createAgent({
        model,
        tools: [],
        middleware: [anthropicPauseTurnMiddleware()],
      });

      await agent.invoke({ messages: [question()] });

      expect(model.callCount).toBe(1);
    }
  );

  it("throws once the bound is spent, carrying the turn", async () => {
    const turn = [paused(1), paused(2), paused(3)];
    const model = fakeModel()
      .respond(turn[0])
      .respond(turn[1])
      .respond(turn[2])
      .respond(final());
    const agent = createAgent({
      model,
      tools: [],
      middleware: [anthropicPauseTurnMiddleware({ maxContinuations: 2 })],
    });

    const error = await agent
      .invoke({ messages: [question()] })
      .catch((e: unknown) => e);

    let cause = error;
    while (
      cause instanceof Error &&
      !(cause instanceof PauseTurnLimitExceededError)
    ) {
      cause = cause.cause;
    }
    expect(cause).toBeInstanceOf(PauseTurnLimitExceededError);
    const limitError = cause as PauseTurnLimitExceededError;
    expect(limitError.message).toContain("2 continuations");
    expect(limitError.maxContinuations).toBe(2);
    expect(limitError.messages.map((m) => m.id)).toEqual(turn.map((m) => m.id));
    expect(model.callCount).toBe(3);
  });

  it("does not throw when the turn ends on the last allowed continuation", async () => {
    const model = fakeModel()
      .respond(paused(1))
      .respond(paused(2))
      .respond(final());
    const agent = createAgent({
      model,
      tools: [],
      middleware: [anthropicPauseTurnMiddleware({ maxContinuations: 2 })],
    });

    const result = await agent.invoke({ messages: [question()] });

    expect(model.callCount).toBe(3);
    expect(result.messages.at(-1)?.id).toBe("final");
  });

  it("runs client tool calls that end a continued turn", async () => {
    const model = fakeModel()
      .respond(paused(1))
      .respondWithTools([{ name: "lookup", args: {}, id: "call_1" }])
      .respond(final());
    const agent = createAgent({
      model,
      tools: [
        tool(async () => "found", {
          name: "lookup",
          description: "Look something up.",
          schema: z.object({}),
        }),
      ],
      middleware: [anthropicPauseTurnMiddleware()],
    });

    const result = await agent.invoke({ messages: [question()] });

    expect(result.messages.map((m) => m.type)).toEqual([
      "human",
      "ai",
      "tool",
      "ai",
    ]);
    expect((result.messages[1] as AIMessage).tool_calls?.[0]?.id).toBe(
      "call_1"
    );
  });

  describe("with structured output", () => {
    const schema = z.object({ release: z.string() });
    const passThrough = createMiddleware({
      name: "PassThrough",
      wrapModelCall: (request, handler) => handler(request),
    });

    it("keeps the paused responses under toolStrategy", async () => {
      const responseFormat = toolStrategy(schema);
      const first = paused(1);
      const model = fakeModel()
        .respond(first)
        .respondWithTools([
          { name: responseFormat[0].name, args: { release: "1.2" }, id: "c1" },
        ]);
      const agent = createAgent({
        model,
        tools: [],
        responseFormat,
        middleware: [anthropicPauseTurnMiddleware()],
      });

      const result = await agent.invoke({ messages: [question()] });

      expect(model.callCount).toBe(2);
      expect(result.structuredResponse).toEqual({ release: "1.2" });
      expect(result.messages.map((m) => m.type)).toEqual([
        "human",
        "ai",
        "tool",
        "ai",
      ]);
      const answer = result.messages[1] as AIMessage;
      expect(answer.content).toEqual(
        expect.arrayContaining(first.content as unknown[])
      );
      expect(answer.tool_calls?.[0]?.id).toBe("c1");
    });

    it.each([
      ["directly", []],
      ["behind later middleware", [passThrough]],
    ])(
      "continues a paused turn under providerStrategy (%s)",
      async (_, later) => {
        const first = paused(1);
        const model = fakeModel()
          .respond(first)
          .respond(new AIMessage('{"release": "1.2"}'));
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: providerStrategy(schema),
          middleware: [anthropicPauseTurnMiddleware(), ...later],
        });

        const result = await agent.invoke({ messages: [question()] });

        expect(model.callCount).toBe(2);
        expect(result.structuredResponse).toEqual({ release: "1.2" });
        const answer = result.messages.at(-1) as AIMessage;
        expect(answer.content).toEqual([
          ...(first.content as unknown[]),
          { type: "text", text: '{"release": "1.2"}' },
        ]);
      }
    );

    it("keeps the parse error when the turn is not paused", async () => {
      const agent = createAgent({
        model: fakeModel().respond(new AIMessage("not json")),
        tools: [],
        responseFormat: providerStrategy(schema),
        middleware: [anthropicPauseTurnMiddleware()],
      });

      await expect(agent.invoke({ messages: [question()] })).rejects.toThrow(
        StructuredOutputParsingError
      );
    });
  });

  it.each([0, -1, 1.5])("rejects a bound of %s", (bound) => {
    expect(() =>
      anthropicPauseTurnMiddleware({ maxContinuations: bound })
    ).toThrow("maxContinuations");
  });
});
