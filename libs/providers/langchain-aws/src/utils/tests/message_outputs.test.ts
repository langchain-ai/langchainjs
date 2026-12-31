import { describe, expect, test } from "vitest";
import type * as Bedrock from "@aws-sdk/client-bedrock-runtime";
import { AIMessageChunk } from "@langchain/core/messages";
import { concat } from "@langchain/core/utils/stream";
import {
  convertConverseMessageToLangChainMessage,
  handleConverseStreamContentBlockDelta,
  handleConverseStreamMetadata,
} from "../message_outputs.js";

describe("reasoning output conversion", () => {
  test("uses standard reasoning content by default", () => {
    const result = convertConverseMessageToLangChainMessage(
      {
        role: "assistant",
        content: [
          {
            reasoningContent: {
              reasoningText: {
                text: "Reasoning summary",
                signature: "opaque-signature",
              },
            },
          },
        ],
      },
      {
        stopReason: "end_turn",
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
        },
        metrics: { latencyMs: 0 },
      }
    );

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Reasoning summary",
        signature: "opaque-signature",
      },
    ]);
    expect(result.response_metadata).not.toHaveProperty("output_version");
  });

  test("merges streaming reasoning and signature into a standard block", () => {
    const reasoning = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: { reasoningContent: { text: "Reasoning summary" } },
    });
    const signature = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: { reasoningContent: { signature: "opaque-signature" } },
    });

    const result = concat(reasoning.message, signature.message);

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Reasoning summary",
        signature: "opaque-signature",
        index: 0,
      },
    ]);
    expect(result.response_metadata).not.toHaveProperty("output_version");
  });

  test("merges streaming text deltas after a reasoning block", () => {
    const reasoning = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: { reasoningContent: { text: "Reasoning summary" } },
    });
    const firstText = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 1,
      delta: { text: "Hello" },
    });
    const secondText = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 1,
      delta: { text: " world" },
    });

    const result = concat(
      concat(reasoning.message, firstText.message),
      secondText.message
    );

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Reasoning summary",
        index: 0,
      },
      {
        type: "text",
        text: "Hello world",
        index: 1,
      },
    ]);
  });

  test("preserves a reasoning signature after streamed text", () => {
    const reasoning = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: { reasoningContent: { text: "Reasoning summary" } },
    });
    const signature = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: { reasoningContent: { signature: "opaque-signature" } },
    });
    const text = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 1,
      delta: { text: "Answer" },
    });

    const result = concat(
      concat(reasoning.message, signature.message),
      text.message
    );

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Reasoning summary",
        signature: "opaque-signature",
        index: 0,
      },
      {
        type: "text",
        text: "Answer",
        index: 1,
      },
    ]);
  });

  test("converts $unknown reasoning_content blocks alongside text blocks", () => {
    const result = convertConverseMessageToLangChainMessage(
      {
        role: "assistant",
        content: [
          {
            $unknown: [
              "reasoning_content",
              {
                reasoningText: {
                  text: 'The user asks "How are you?"',
                },
              },
            ],
          },
          { text: "I'm doing great!" },
        ],
      },
      {
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        metrics: { latencyMs: 0 },
      }
    );

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: 'The user asks "How are you?"',
      },
      {
        type: "text",
        text: "I'm doing great!",
      },
    ]);
  });

  test("converts $unknown reasoning_content blocks with signature, redacted bytes, or nested wrapper", () => {
    const redactedBytes = Buffer.from("secret-reasoning");
    const result = convertConverseMessageToLangChainMessage(
      {
        role: "assistant",
        content: [
          {
            $unknown: [
              "reasoning_content",
              {
                reasoningText: {
                  text: "Signed reasoning",
                  signature: "sig-123",
                },
              },
            ],
          },
          {
            $unknown: ["reasoning_content", { redactedContent: redactedBytes }],
          },
          {
            $unknown: [
              "reasoning_content",
              {
                reasoningContent: {
                  reasoningText: { text: "Nested reasoning" },
                },
              },
            ],
          },
          { text: "Done" },
        ],
      },
      {
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        metrics: { latencyMs: 0 },
      }
    );

    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Signed reasoning",
        signature: "sig-123",
      },
      {
        type: "reasoning_content",
        redactedContent: redactedBytes.toString("base64"),
      },
      {
        type: "reasoning",
        reasoning: "Nested reasoning",
      },
      {
        type: "text",
        text: "Done",
      },
    ]);
  });

  test("ignores unrecognized or malformed $unknown content blocks without throwing", () => {
    const result = convertConverseMessageToLangChainMessage(
      {
        role: "assistant",
        content: [
          { $unknown: ["future_unknown_block", { foo: "bar" }] },
          { $unknown: ["reasoning_content", { unexpected: true }] },
          { $unknown: ["reasoning_content", { redactedContent: "not-bytes" }] },
          { text: "Still works" },
        ],
      },
      {
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
        metrics: { latencyMs: 0 },
      }
    );

    expect(result.content).toEqual([{ type: "text", text: "Still works" }]);
  });

  test("converts streaming $unknown reasoning_content deltas", () => {
    const reasoning = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 0,
      delta: {
        $unknown: ["reasoning_content", { text: "Thinking..." }],
      },
    });
    const text = handleConverseStreamContentBlockDelta({
      contentBlockIndex: 1,
      delta: { text: "Answer" },
    });

    const result = concat(reasoning.message, text.message);
    expect(result.content).toEqual([
      {
        type: "reasoning",
        reasoning: "Thinking...",
        index: 0,
      },
      {
        type: "text",
        text: "Answer",
        index: 1,
      },
    ]);
  });
});

describe("message output usage metadata conversion", () => {
  test("maps Bedrock prompt cache tokens for non-stream responses", () => {
    const message: Bedrock.Message = {
      role: "assistant",
      content: [{ text: "Hello" }],
    };
    const responseMetadata = {
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 25,
        cacheReadInputTokens: 7,
        cacheWriteInputTokens: 3,
      },
    } as Omit<Bedrock.ConverseResponse, "output">;

    const result = convertConverseMessageToLangChainMessage(
      message,
      responseMetadata
    );

    expect(result.usage_metadata).toEqual({
      input_tokens: 20,
      output_tokens: 5,
      total_tokens: 25,
      input_token_details: {
        cache_read: 7,
        cache_creation: 3,
      },
    });
  });

  test("does not add input_token_details when Bedrock cache fields are absent", () => {
    const message: Bedrock.Message = {
      role: "assistant",
      content: [{ text: "Hello" }],
    };
    const responseMetadata = {
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      },
    } as Omit<Bedrock.ConverseResponse, "output">;

    const result = convertConverseMessageToLangChainMessage(
      message,
      responseMetadata
    );

    expect(result.usage_metadata?.input_token_details).toBeUndefined();
  });

  test("maps Bedrock prompt cache tokens for stream metadata", () => {
    const result = handleConverseStreamMetadata(
      {
        usage: {
          inputTokens: 20,
          outputTokens: 4,
          totalTokens: 39,
          cacheReadInputTokens: 9,
          cacheWriteInputTokens: 6,
        },
        metrics: { latencyMs: 0 },
      },
      { streamUsage: true }
    );

    const { message } = result;
    if (!AIMessageChunk.isInstance(message)) {
      throw new Error("Message is not an AIMessageChunk");
    }
    expect(message.usage_metadata).toEqual({
      input_tokens: 35,
      output_tokens: 4,
      total_tokens: 39,
      input_token_details: {
        cache_read: 9,
        cache_creation: 6,
      },
    });
  });
});

describe("thinking token usage conversion", () => {
  const nativeUsage = {
    usage: {
      output_tokens: 565,
      output_tokens_details: { thinking_tokens: 562 },
    },
  };

  test("maps thinking tokens from additionalModelResponseFields for non-stream responses", () => {
    const result = convertConverseMessageToLangChainMessage(
      { role: "assistant", content: [{ text: "Hello" }] },
      {
        stopReason: "end_turn",
        usage: { inputTokens: 20, outputTokens: 565, totalTokens: 585 },
        metrics: { latencyMs: 0 },
        additionalModelResponseFields: nativeUsage,
      } as Omit<Bedrock.ConverseResponse, "output">
    );

    expect(result.usage_metadata).toEqual({
      input_tokens: 20,
      output_tokens: 565,
      total_tokens: 585,
      output_token_details: { reasoning: 562 },
    });
  });

  test("does not add output_token_details when thinking tokens are absent", () => {
    const result = convertConverseMessageToLangChainMessage(
      { role: "assistant", content: [{ text: "Hello" }] },
      {
        stopReason: "end_turn",
        usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
        metrics: { latencyMs: 0 },
        additionalModelResponseFields: { usage: { output_tokens: 5 } },
      } as Omit<Bedrock.ConverseResponse, "output">
    );

    expect(result.usage_metadata?.output_token_details).toBeUndefined();
  });

  test("maps thinking tokens for stream metadata", () => {
    const result = handleConverseStreamMetadata(
      {
        usage: { inputTokens: 20, outputTokens: 565, totalTokens: 585 },
        metrics: { latencyMs: 0 },
      },
      { streamUsage: true, reasoningTokens: 562 }
    );

    const { message } = result;
    if (!AIMessageChunk.isInstance(message)) {
      throw new Error("Message is not an AIMessageChunk");
    }
    expect(message.usage_metadata).toEqual({
      input_tokens: 20,
      output_tokens: 565,
      total_tokens: 585,
      output_token_details: { reasoning: 562 },
    });
  });
});
