import { test, expect, describe } from "vitest";
import { ChatModelStream } from "@langchain/core/language_models/stream";
import { HumanMessage } from "@langchain/core/messages";
import { convertAnthropicStream } from "../stream_events.js";
import { _convertMessagesToAnthropicPayload } from "../message_inputs.js";

interface StreamOverrides {
  cost?: unknown;
  streamUsage?: boolean;
  thinkingTokens?: number;
}

/** One response's raw Anthropic events, optionally with a gateway `cost` on the terminal usage. */
function rawEvents({ cost, thinkingTokens }: StreamOverrides = {}) {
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
        ...(thinkingTokens === undefined
          ? {}
          : { output_tokens_details: { thinking_tokens: thinkingTokens } }),
      },
    },
    { type: "message_stop" as const },
  ];
}

async function convert({
  cost,
  streamUsage,
  thinkingTokens,
}: StreamOverrides = {}) {
  const source = (async function* () {
    yield* rawEvents({ cost, thinkingTokens });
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

  test("adds only the provider to the response metadata when no cost is present", async () => {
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

  test("leaves the rest of the message-finish event untouched", async () => {
    const events = await convert({ cost: 0.0123 });

    expect(messageFinish(events).normalizedFinishReason).toBe("stop");
    expect(messageFinish(events).metadata).toEqual({
      model_provider: "anthropic",
    });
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
    for (const event of events.filter((event) => event.usage)) {
      expect(event.usage).not.toHaveProperty("cost");
    }
  });

  test("an empty response metadata leaves the assembled message alone", async () => {
    const source = (async function* () {
      yield* rawEvents();
    })();
    const message = await new ChatModelStream(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      convertAnthropicStream(source as any) as any
    );

    expect(message.response_metadata).not.toHaveProperty("usage");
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

  test("a streamed thinking block is sent back as a thinking block", async () => {
    const source = (async function* () {
      for (const event of rawEvents()) {
        if (event.type === "content_block_start") {
          yield {
            type: "content_block_start",
            index: 0,
            content_block: { type: "thinking", thinking: "", signature: "" },
          };
          yield {
            type: "content_block_delta",
            index: 0,
            delta: { type: "thinking_delta", thinking: "step one" },
          };
          yield {
            type: "content_block_delta",
            index: 0,
            delta: { type: "signature_delta", signature: "sig-123" },
          };
          yield { type: "content_block_stop", index: 0 };
          yield { ...event, index: 1 };
        } else if (
          event.type === "content_block_delta" ||
          event.type === "content_block_stop"
        ) {
          yield { ...event, index: 1 };
        } else {
          yield event;
        }
      }
    })();
    const message = await new ChatModelStream(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      convertAnthropicStream(source as any) as any
    );

    expect(message.response_metadata.model_provider).toBe("anthropic");
    const payload = _convertMessagesToAnthropicPayload([
      new HumanMessage("hi"),
      message,
      new HumanMessage("and then?"),
    ]);
    expect(payload.messages[1].content).toEqual([
      { type: "thinking", thinking: "step one", signature: "sig-123" },
      expect.objectContaining({ type: "text", text: "hello" }),
    ]);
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

describe("thinking tokens in usage_metadata", () => {
  test("message-finish usage reports thinking tokens as reasoning", async () => {
    const events = await convert({ thinkingTokens: 30 });

    expect(messageFinish(events).usage.output_token_details).toEqual({
      reasoning: 30,
    });
  });

  test("assembled message reports thinking tokens as reasoning", async () => {
    const source = (async function* () {
      yield* rawEvents({ thinkingTokens: 30 });
    })();
    const message = await new ChatModelStream(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      convertAnthropicStream(source as any) as any
    );

    expect(message.usage_metadata?.output_token_details).toEqual({
      reasoning: 30,
    });
    expect(message.usage_metadata?.output_tokens).toBe(42);
  });

  test("no output_token_details without output_tokens_details", async () => {
    const events = await convert();

    expect(messageFinish(events).usage).not.toHaveProperty(
      "output_token_details"
    );
  });
});
