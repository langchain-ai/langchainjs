import { test, expect, describe } from "vitest";
import {
  _makeMessageChunkFromAnthropicEvent,
  anthropicResponseToChatMessages,
} from "../message_outputs.js";

const fields = { streamUsage: true, coerceContentToString: false };

const endTurnMetadata = {
  finish_reason: "end_turn",
  normalized_finish_reason: "stop",
  finish_state: "complete",
};

describe("_makeMessageChunkFromAnthropicEvent", () => {
  test("message_start chunk carries no usage", () => {
    const event = {
      type: "message_start" as const,
      message: {
        id: "msg_01",
        type: "message" as const,
        role: "assistant" as const,
        content: [],
        model: "claude-3-5-haiku-latest",
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 100,
          output_tokens: 1,
          cache_creation_input_tokens: 500,
          cache_read_input_tokens: 1000,
        },
      },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();
    expect(result!.chunk.usage_metadata).toBeUndefined();
    expect(result!.chunk.response_metadata).toEqual({
      model_provider: "anthropic",
    });
  });

  test("message_delta chunk carries the cumulative usage for the request", () => {
    const event = {
      type: "message_delta" as const,
      delta: { stop_reason: "end_turn" as const, stop_sequence: null },
      usage: {
        input_tokens: 100,
        output_tokens: 42,
        cache_creation_input_tokens: 500,
        cache_read_input_tokens: 1000,
      },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();
    // input_tokens in LangChain = input_tokens + cache_creation + cache_read
    expect(result!.chunk.usage_metadata).toEqual({
      input_tokens: 1600,
      output_tokens: 42,
      total_tokens: 1642,
      input_token_details: { cache_creation: 500, cache_read: 1000 },
    });
  });

  test("message_delta chunk surfaces a gateway-provided cost on response_metadata.usage", () => {
    const event = {
      type: "message_delta" as const,
      delta: { stop_reason: "end_turn" as const, stop_sequence: null },
      usage: {
        input_tokens: 100,
        output_tokens: 42,
        cache_read_input_tokens: 1000,
        cost: 0.0123,
      },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();

    expect(result!.chunk.response_metadata).toEqual({
      usage: { cache_read_input_tokens: 1000, cost: 0.0123 },
      ...endTurnMetadata,
    });
    expect(result!.chunk.usage_metadata).toMatchObject({
      output_tokens: 42,
    });
  });

  test("message_delta with no cost only carries finish reason metadata", () => {
    const event = {
      type: "message_delta" as const,
      delta: { stop_reason: "end_turn" as const, stop_sequence: null },
      usage: { output_tokens: 42 },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();
    expect(result!.chunk.response_metadata).toEqual(endTurnMetadata);
  });

  test("message_delta cost is preserved when streamUsage is false", () => {
    const event = {
      type: "message_delta" as const,
      delta: { stop_reason: "end_turn" as const, stop_sequence: null },
      usage: { output_tokens: 42, cost: 0.0123 },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, {
      ...fields,
      streamUsage: false,
    });
    expect(result).not.toBeNull();
    expect(result!.chunk.response_metadata).toEqual({
      usage: { cost: 0.0123 },
      ...endTurnMetadata,
    });
    expect(result!.chunk.usage_metadata).toBeUndefined();
  });

  test("terminal message_delta cost survives chunk concatenation", () => {
    const messageStart = _makeMessageChunkFromAnthropicEvent(
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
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
          usage: { input_tokens: 100, output_tokens: 0 },
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      },
      fields
    )!.chunk;

    const makeDelta = (usage: Record<string, number>) =>
      _makeMessageChunkFromAnthropicEvent(
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        {
          type: "message_delta" as const,
          delta: { stop_reason: "end_turn" as const, stop_sequence: null },
          usage,
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        fields
      )!.chunk;

    const final = messageStart.concat(
      makeDelta({ output_tokens: 42, cost: 0.0123 })
    );

    expect(final.response_metadata).toEqual({
      model_provider: "anthropic",
      usage: { cost: 0.0123 },
      ...endTurnMetadata,
    });
  });

  test("merged message has the final totals when server tools add model passes", () => {
    const messageStart = _makeMessageChunkFromAnthropicEvent(
      {
        type: "message_start" as const,
        message: {
          id: "msg_01",
          content: [],
          usage: {
            input_tokens: 2800,
            output_tokens: 1,
            server_tool_use: { web_search_requests: 0 },
          },
        },
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
      fields
    )!.chunk;
    const messageDelta = _makeMessageChunkFromAnthropicEvent(
      {
        type: "message_delta" as const,
        delta: { stop_reason: "end_turn" as const, stop_sequence: null },
        usage: {
          input_tokens: 26000,
          output_tokens: 900,
          server_tool_use: { web_search_requests: 2 },
        },
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
      fields
    )!.chunk;

    const final = messageStart.concat(messageDelta);

    // The delta is cumulative, so the first pass isn't added on top.
    expect(final.usage_metadata).toMatchObject({
      input_tokens: 26000,
      output_tokens: 900,
      total_tokens: 26900,
    });
    expect(final.response_metadata.usage).toEqual({
      server_tool_use: { web_search_requests: 2 },
    });
  });

  test.each([
    {
      case: "only output_tokens",
      delta: { output_tokens: 42 },
      expected: { input_tokens: 1600, cache_creation: 500, cache_read: 1000 },
    },
    {
      case: "input_tokens but no cache fields",
      delta: { input_tokens: 300, output_tokens: 42 },
      expected: { input_tokens: 1800, cache_creation: 500, cache_read: 1000 },
    },
    {
      case: "null cache fields",
      delta: {
        input_tokens: 300,
        output_tokens: 42,
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
      },
      expected: { input_tokens: 1800, cache_creation: 500, cache_read: 1000 },
    },
  ])(
    "message_delta with $case keeps the message_start values",
    ({ delta, expected }) => {
      const startUsage = {
        input_tokens: 100,
        output_tokens: 1,
        cache_creation_input_tokens: 500,
        cache_read_input_tokens: 1000,
      };
      const result = _makeMessageChunkFromAnthropicEvent(
        {
          type: "message_delta" as const,
          delta: { stop_reason: "end_turn" as const, stop_sequence: null },
          usage: delta,
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
        { ...fields, startUsage }
      );

      expect(result!.chunk.usage_metadata).toEqual({
        input_tokens: expected.input_tokens,
        output_tokens: 42,
        total_tokens: expected.input_tokens + 42,
        input_token_details: {
          cache_creation: expected.cache_creation,
          cache_read: expected.cache_read,
        },
      });
    }
  );

  test("content_block_start keeps a web_fetch_tool_result block", () => {
    const contentBlock = {
      type: "web_fetch_tool_result" as const,
      tool_use_id: "srvtoolu_fetch",
      content: {
        type: "web_fetch_tool_result_error" as const,
        error_code: "url_not_accessible" as const,
      },
    };
    const event = {
      type: "content_block_start" as const,
      index: 2,
      content_block: contentBlock,
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();
    expect(result!.chunk.content).toEqual([
      { index: 2, ...contentBlock, input: undefined },
    ]);
  });

  test("content_block_start keeps code execution and MCP blocks", () => {
    const blocks = [
      {
        type: "code_execution_tool_result",
        tool_use_id: "srvtoolu_code",
        content: {
          type: "code_execution_tool_result_error",
          error_code: "unavailable",
        },
      },
      {
        type: "bash_code_execution_tool_result",
        tool_use_id: "srvtoolu_bash",
        content: {
          type: "bash_code_execution_result",
          stdout: "hi\n",
          stderr: "",
          return_code: 0,
          content: [],
        },
      },
      {
        type: "text_editor_code_execution_tool_result",
        tool_use_id: "srvtoolu_edit",
        content: {
          type: "text_editor_code_execution_tool_result_error",
          error_code: "file_not_found",
          error_message: null,
        },
      },
      {
        type: "mcp_tool_result",
        tool_use_id: "mcptoolu_1",
        is_error: true,
        content: [{ type: "text", text: "Tool failed" }],
      },
    ];
    for (const [index, contentBlock] of blocks.entries()) {
      const event = {
        type: "content_block_start",
        index,
        content_block: contentBlock,
      };
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
      expect(result?.chunk.content).toEqual([
        { index, ...contentBlock, input: undefined },
      ]);
    }
  });

  test("content_block_start keeps mcp_tool_use with an empty input to stream into", () => {
    const event = {
      type: "content_block_start" as const,
      index: 1,
      content_block: {
        type: "mcp_tool_use" as const,
        id: "mcptoolu_1",
        name: "echo",
        server_name: "example",
        input: {},
      },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result?.chunk.content).toEqual([
      {
        index: 1,
        type: "mcp_tool_use",
        id: "mcptoolu_1",
        name: "echo",
        server_name: "example",
        input: "",
      },
    ]);
    expect(result?.chunk.tool_call_chunks).toEqual([]);
  });
});

describe("thinking tokens in usage_metadata", () => {
  type AnthropicEvent = Parameters<
    typeof _makeMessageChunkFromAnthropicEvent
  >[0];
  const textBlock = { type: "text" as const, text: "42", citations: null };

  test("non-streaming response reports thinking tokens as reasoning", () => {
    const [generation] = anthropicResponseToChatMessages([textBlock], {
      id: "msg_01",
      usage: {
        input_tokens: 10,
        output_tokens: 565,
        output_tokens_details: { thinking_tokens: 562 },
      },
    });

    expect(generation.message.usage_metadata).toMatchObject({
      output_tokens: 565,
      output_token_details: { reasoning: 562 },
    });
  });

  test("non-streaming response without output_tokens_details has no output_token_details", () => {
    const [generation] = anthropicResponseToChatMessages([textBlock], {
      id: "msg_01",
      usage: { input_tokens: 10, output_tokens: 3 },
    });

    expect(generation.message.usage_metadata).not.toHaveProperty(
      "output_token_details"
    );
  });

  test("streamed chunks report reasoning once, from message_delta", () => {
    const messageStart = _makeMessageChunkFromAnthropicEvent(
      {
        type: "message_start" as const,
        message: {
          id: "msg_01",
          type: "message" as const,
          role: "assistant" as const,
          content: [],
          model: "claude-sonnet-4-5",
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: 10,
            output_tokens: 1,
            output_tokens_details: { thinking_tokens: 1 },
          },
        },
      } as unknown as AnthropicEvent,
      fields
    )!.chunk;
    const messageDelta = _makeMessageChunkFromAnthropicEvent(
      {
        type: "message_delta" as const,
        delta: { stop_reason: "end_turn" as const, stop_sequence: null },
        usage: {
          output_tokens: 565,
          output_tokens_details: { thinking_tokens: 562 },
        },
      } as unknown as AnthropicEvent,
      fields
    )!.chunk;

    expect(messageDelta.usage_metadata?.output_token_details).toEqual({
      reasoning: 562,
    });
    expect(
      messageStart.concat(messageDelta).usage_metadata?.output_token_details
    ).toEqual({ reasoning: 562 });
  });

  test("content_block_start with thinking type and no thinking field defaults thinking to empty string", () => {
    // Adaptive thinking on Opus 4.7 can emit a content_block_start with type "thinking"
    // but no `thinking` field. Without the fix, the accumulated block has no `thinking` key
    // and the outbound converter sends a malformed payload that Anthropic rejects with 400.
    const event = {
      type: "content_block_start" as const,
      index: 0,
      content_block: { type: "thinking" }, // no `thinking` field — adaptive thinking edge case
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();

    const contentBlocks = result!.chunk.content;
    expect(Array.isArray(contentBlocks)).toBe(true);
    const block = (
      contentBlocks as Array<{ type: string; thinking?: unknown }>
    )[0];
    expect(block.type).toBe("thinking");
    // thinking must be explicitly set to "" so the accumulated block has the key
    expect(block).toHaveProperty("thinking", "");
  });

  test("content_block_start with thinking type and a thinking field preserves the value", () => {
    const event = {
      type: "content_block_start" as const,
      index: 0,
      content_block: { type: "thinking", thinking: "Let me reason..." },
    };

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const result = _makeMessageChunkFromAnthropicEvent(event as any, fields);
    expect(result).not.toBeNull();

    const contentBlocks = result!.chunk.content;
    const block = (
      contentBlocks as Array<{ type: string; thinking?: unknown }>
    )[0];
    expect(block.thinking).toBe("Let me reason...");
  });
});
