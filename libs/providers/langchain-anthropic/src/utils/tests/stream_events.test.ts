import { test, expect, describe } from "vitest";
import { ChatModelStream } from "@langchain/core/language_models/stream";
import { convertAnthropicStream } from "../stream_events.js";

interface StreamOverrides {
  cost?: unknown;
  contextManagement?: unknown;
  streamUsage?: boolean;
}

/**
 * One response's raw Anthropic events, optionally with a gateway `cost` on the
 * terminal usage and a `context_management` on the `message_delta` event.
 */
function rawEvents({ cost, contextManagement }: StreamOverrides = {}) {
  return [
    {
      type: "message_start" as const,
      message: {
        id: "msg_01",
        type: "message" as const,
        role: "assistant" as const,
        content: [],
        model: "claude-3-5-haiku-latest",
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 1 },
      },
    },
    {
      type: "content_block_start" as const,
      index: 0,
      content_block: { type: "text" as const, text: "" },
    },
    {
      type: "content_block_delta" as const,
      index: 0,
      delta: { type: "text_delta" as const, text: "hello" },
    },
    { type: "content_block_stop" as const, index: 0 },
    {
      type: "message_delta" as const,
      delta: { stop_reason: "end_turn" as const, stop_sequence: null },
      usage: {
        input_tokens: 100,
        output_tokens: 42,
        ...(cost === undefined ? {} : { cost }),
      },
      ...(contextManagement === undefined
        ? {}
        : { context_management: contextManagement }),
    },
    { type: "message_stop" as const },
  ];
}

async function convert({
  cost,
  contextManagement,
  streamUsage,
}: StreamOverrides = {}) {
  const source = (async function* () {
    yield* rawEvents({ cost, contextManagement });
  })();
  const events = [];
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  for await (const event of convertAnthropicStream(source as any, {
    streamUsage,
  })) {
    events.push(event);
  }
  return events;
}

function messageFinish(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  events: any[]
) {
  return events.find((event) => event.event === "message-finish");
}

describe("convertAnthropicStream", () => {
  test("surfaces a gateway-provided cost on the message-finish response metadata", async () => {
    const events = await convert({ cost: 0.0123 });

    expect(messageFinish(events).responseMetadata).toEqual({
      usage: { cost: 0.0123 },
      model_provider: "anthropic",
    });
  });

  test("adds only the model provider when no cost is present", async () => {
    const events = await convert();

    expect(messageFinish(events).responseMetadata).toEqual({
      model_provider: "anthropic",
    });
  });

  test.each([
    { case: "a nonnumeric cost", cost: "0.0123" },
    { case: "a null cost", cost: null },
  ])("ignores $case", async ({ cost }) => {
    const events = await convert({ cost });

    expect(messageFinish(events).responseMetadata).toEqual({
      model_provider: "anthropic",
    });
  });

  test("forwards the message_delta event's context_management", async () => {
    const contextManagement = {
      applied_edits: [
        {
          type: "clear_tool_uses_20250919",
          cleared_tool_uses: 2,
          cleared_input_tokens: 5000,
        },
      ],
    };
    const events = await convert({ contextManagement });

    expect(
      events.filter(
        (event) =>
          event.event === "provider" && event.name === "context_management"
      )
    ).toEqual([
      {
        event: "provider",
        provider: "anthropic",
        name: "context_management",
        payload: contextManagement,
      },
    ]);
  });

  test.each([
    { case: "absent", contextManagement: undefined },
    { case: "null", contextManagement: null },
  ])(
    "forwards no context_management when it is $case",
    async ({ contextManagement }) => {
      const events = await convert({ contextManagement });

      expect(
        events.some(
          (event) =>
            event.event === "provider" && event.name === "context_management"
        )
      ).toBe(false);
    }
  );

  test("leaves the rest of the message-finish event untouched", async () => {
    const events = await convert({ cost: 0.0123 });

    expect(messageFinish(events).normalizedFinishReason).toBe("stop");
  });

  test("preserves the cost when streamUsage is false", async () => {
    const events = await convert({ cost: 0.0123, streamUsage: false });

    expect(messageFinish(events).responseMetadata).toEqual({
      usage: { cost: 0.0123 },
      model_provider: "anthropic",
    });
    expect(messageFinish(events).usage).toBeUndefined();
  });

  test("leaves token accounting untouched", async () => {
    const events = await convert({ cost: 0.0123 });

    // Cost is not token accounting, so it must not leak into the usage snapshots.
    expect(messageFinish(events).usage).toEqual({
      input_tokens: 100,
      output_tokens: 42,
      total_tokens: 142,
      input_token_details: { cache_creation: 0, cache_read: 0 },
    });
    for (const event of events) {
      if ("usage" in event && event.usage) {
        expect(event.usage).not.toHaveProperty("cost");
      }
    }
  });

  test("no cost adds no usage to the assembled message", async () => {
    const source = (async function* () {
      yield* rawEvents();
    })();
    const message = await new ChatModelStream(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      convertAnthropicStream(source as any) as any
    );

    expect(message.response_metadata).not.toHaveProperty("usage");
    expect(message.response_metadata.model_provider).toBe("anthropic");
  });

  test("the cost reaches the assembled message", async () => {
    const source = (async function* () {
      yield* rawEvents({ cost: 0.0123 });
    })();
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const message = await new ChatModelStream(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      convertAnthropicStream(source as any) as any
    );

    expect(message.response_metadata.usage).toEqual({ cost: 0.0123 });
    expect(message.usage_metadata?.output_tokens).toBe(42);
  });

  test("message-finish keeps message_start fields the delta leaves out", async () => {
    const source = (async function* () {
      for (const event of rawEvents()) {
        if (event.type === "message_start") {
          yield {
            ...event,
            message: {
              ...event.message,
              usage: { ...event.message.usage, cache_read_input_tokens: 500 },
            },
          };
        } else if (event.type === "message_delta") {
          yield { ...event, usage: { output_tokens: 42 } };
        } else {
          yield event;
        }
      }
    })();
    const events = [];
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const event of convertAnthropicStream(source as any)) {
      events.push(event);
    }

    expect(messageFinish(events).usage).toEqual({
      input_tokens: 600,
      output_tokens: 42,
      total_tokens: 642,
      input_token_details: { cache_creation: 0, cache_read: 500 },
    });
  });

  test.each([
    ["end_turn", "stop", "complete"],
    ["tool_use", "tool_call", "complete"],
    ["max_tokens", "length", "complete"],
    ["model_context_window_exceeded", "context_exceeded", "complete"],
    ["refusal", "refusal", "complete"],
    ["pause_turn", "other", "suspended"],
    ["brand_new_reason", "other", "complete"],
  ])("maps %s to %s / %s", async (raw, normalized, state) => {
    const source = (async function* () {
      for (const event of rawEvents()) {
        if (event.type === "message_delta") {
          yield { ...event, delta: { ...event.delta, stop_reason: raw } };
        } else {
          yield event;
        }
      }
    })();
    const events = [];
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const event of convertAnthropicStream(source as any)) {
      events.push(event);
    }
    expect(messageFinish(events)).toMatchObject({
      finishReason: raw,
      normalizedFinishReason: normalized,
      finishState: state,
    });
  });
});
