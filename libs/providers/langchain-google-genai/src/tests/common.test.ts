import { describe, test, expect } from "vitest";
import {
  convertResponseContentToChatGenerationChunk,
  convertMessageContentToParts,
  convertUsageMetadata,
  mapGenerateContentResultToChatResult,
  omitRejectedThinkingBudget,
} from "../utils/common.js";
import { EmptyContentError } from "../utils/errors.js";
import { AIMessage } from "@langchain/core/messages";
import type {
  EnhancedGenerateContentResponse,
  FinishReason,
  GenerateContentCandidate,
} from "@google/generative-ai";
import type { GoogleGenerativeAIPart } from "../types.js";

type ThinkingBlock = { type: "thinking"; thinking: string; signature?: string };
type TextBlock = { type: "text"; text: string };

function createMockResponse(
  candidates: GenerateContentCandidate[]
): EnhancedGenerateContentResponse {
  return {
    candidates,
    text: () => {
      const parts = candidates[0]?.content?.parts ?? [];
      return parts
        .filter((p): p is { text: string } => "text" in p)
        .map((p) => p.text)
        .join("");
    },
    functionCall: () => undefined,
    functionCalls: () => undefined,
  };
}

// https://github.com/langchain-ai/langchainjs/issues/9724
describe("Thinking content handling", () => {
  test("should separate thinking and text content blocks", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Let me think about this...",
              thought: true,
              thoughtSignature: "abc123",
            },
            {
              text: "The answer is 4.",
            },
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = mapGenerateContentResultToChatResult(mockResponse);

    expect(result.generations).toHaveLength(1);
    const content = result.generations[0].message.content;

    // Content should be an array
    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    expect(content.length).toBe(2);

    // First block should be thinking type
    const thinkingBlock = content[0] as ThinkingBlock;
    expect(thinkingBlock.type).toBe("thinking");
    expect(thinkingBlock.thinking).toBe("Let me think about this...");
    expect(thinkingBlock.signature).toBe("abc123");

    // Second block should be text type
    const textBlock = content[1] as TextBlock;
    expect(textBlock.type).toBe("text");
    expect(textBlock.text).toBe("The answer is 4.");
  });

  test("should handle thinking blocks without signatures", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Thinking content",
              thought: true,
            },
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = mapGenerateContentResultToChatResult(mockResponse);
    const content = result.generations[0].message.content;

    if (!Array.isArray(content)) return;
    const thinkingBlock = content[0] as ThinkingBlock;
    expect(thinkingBlock.type).toBe("thinking");
    expect(thinkingBlock.thinking).toBe("Thinking content");
    expect(thinkingBlock.signature).toBeUndefined();
  });

  test("should handle regular text without thought flag", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Regular response",
            },
          ],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = mapGenerateContentResultToChatResult(mockResponse);

    // When there's only one text part, it should be a string
    expect(typeof result.generations[0].message.content).toBe("string");
    expect(result.generations[0].message.content).toBe("Regular response");
  });

  test("should filter out empty parts from response", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              functionCall: { name: "get_weather", args: { city: "NYC" } },
            },
            {} as GoogleGenerativeAIPart,
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = mapGenerateContentResultToChatResult(mockResponse);
    const content = result.generations[0].message.content;

    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    // Empty {} part should be filtered out, leaving only the functionCall
    expect(content.length).toBe(1);
    expect(content[0]).toHaveProperty("type", "functionCall");
  });

  test("should filter out empty parts while keeping valid parts", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Let me think...",
              thought: true,
            },
            {} as GoogleGenerativeAIPart,
            {
              text: "Here is the answer.",
            },
            {} as GoogleGenerativeAIPart,
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = mapGenerateContentResultToChatResult(mockResponse);
    const content = result.generations[0].message.content;

    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    expect(content.length).toBe(2);
    expect((content[0] as ThinkingBlock).type).toBe("thinking");
    expect((content[1] as TextBlock).type).toBe("text");
  });
});

describe("Streaming thinking content handling", () => {
  test("should separate thinking and text content blocks in streaming", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Let me think about this...",
              thought: true,
              thoughtSignature: "abc123",
            },
            {
              text: "The answer is 4.",
            },
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    const content = result!.message.content;

    // Content should be an array with separate blocks
    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    expect(content.length).toBe(2);

    // First block should be thinking type
    const thinkingBlock = content[0] as ThinkingBlock;
    expect(thinkingBlock.type).toBe("thinking");
    expect(thinkingBlock.thinking).toBe("Let me think about this...");
    expect(thinkingBlock.signature).toBe("abc123");

    // Second block should be text type
    const textBlock = content[1] as TextBlock;
    expect(textBlock.type).toBe("text");
    expect(textBlock.text).toBe("The answer is 4.");
  });

  test("should handle thinking blocks without signatures in streaming", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Thinking content",
              thought: true,
            },
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    const content = result!.message.content;

    if (!Array.isArray(content)) return;
    const thinkingBlock = content[0] as ThinkingBlock;
    expect(thinkingBlock.type).toBe("thinking");
    expect(thinkingBlock.thinking).toBe("Thinking content");
    expect(thinkingBlock.signature).toBeUndefined();
  });

  test("should handle regular text without thought flag in streaming", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Regular response",
            },
          ],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    // When all parts are plain text (no thought flag), it should be a string
    expect(typeof result!.message.content).toBe("string");
    expect(result!.message.content).toBe("Regular response");
  });

  test("should not concatenate thinking and text into string in streaming", () => {
    // This test verifies the fix for the bug where thinking+text was concatenated
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Thinking...",
              thought: true,
            },
            {
              text: "Answer",
            },
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    const content = result!.message.content;

    // Should NOT be a concatenated string like "Thinking...Answer"
    expect(typeof content).not.toBe("string");
    expect(Array.isArray(content)).toBe(true);
  });

  test("should filter out empty parts from streaming response", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              functionCall: { name: "get_weather", args: { city: "NYC" } },
            },
            {} as GoogleGenerativeAIPart,
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    const content = result!.message.content;

    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    // Empty {} part should be filtered out
    expect(content.length).toBe(1);
    expect(content[0]).toHaveProperty("type", "functionCall");
  });

  test("should filter empty parts while keeping valid parts in streaming", () => {
    const mockResponse = createMockResponse([
      {
        content: {
          role: "model",
          parts: [
            {
              text: "Thinking...",
              thought: true,
            },
            {} as GoogleGenerativeAIPart,
            {
              text: "The result is 42.",
            },
            {} as GoogleGenerativeAIPart,
          ] as GoogleGenerativeAIPart[],
        },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const result = convertResponseContentToChatGenerationChunk(mockResponse, {
      index: 0,
    });

    expect(result).not.toBeNull();
    const content = result!.message.content;

    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) return;
    expect(content.length).toBe(2);
    expect((content[0] as ThinkingBlock).type).toBe("thinking");
    expect((content[1] as TextBlock).type).toBe("text");
    expect((content[1] as TextBlock).text).toBe("The result is 42.");
  });
});

// https://github.com/langchain-ai/langchainjs/issues/10103
describe("Round-trip thinking content handling", () => {
  test("thinking block with signature converts back to Gemini part", () => {
    const message = new AIMessage({
      content: [
        {
          type: "thinking",
          thinking: "Let me reason about this...",
          signature: "sig123",
        },
        { type: "text", text: "The answer is 42." },
      ],
    });

    const parts = convertMessageContentToParts(message, true, []);

    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({
      text: "Let me reason about this...",
      thought: true,
      thoughtSignature: "sig123",
    });
    expect(parts[1]).toEqual({ text: "The answer is 42." });
  });

  test("thinking block without signature converts back without thoughtSignature", () => {
    const message = new AIMessage({
      content: [
        { type: "thinking", thinking: "Some thinking" },
        { type: "text", text: "Some answer" },
      ],
    });

    const parts = convertMessageContentToParts(message, true, []);

    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({
      text: "Some thinking",
      thought: true,
    });
    expect(parts[0]).not.toHaveProperty("thoughtSignature");
    expect(parts[1]).toEqual({ text: "Some answer" });
  });

  test("thinking-only content (no text block) works", () => {
    const message = new AIMessage({
      content: [
        {
          type: "thinking",
          thinking: "Only thinking, no answer",
          signature: "sigABC",
        },
      ],
    });

    const parts = convertMessageContentToParts(message, true, []);

    expect(parts).toHaveLength(1);
    expect(parts[0]).toEqual({
      text: "Only thinking, no answer",
      thought: true,
      thoughtSignature: "sigABC",
    });
  });

  test("full round-trip: Gemini response -> LangChain -> Gemini parts", () => {
    const originalParts = [
      {
        text: "Let me think step by step...",
        thought: true,
        thoughtSignature: "roundtrip-sig",
      },
      {
        text: "The final answer is 7.",
      },
    ] as GoogleGenerativeAIPart[];

    // Gemini response -> LangChain AIMessage
    const mockResponse = createMockResponse([
      {
        content: { role: "model", parts: originalParts },
        finishReason: "STOP" as FinishReason,
        index: 0,
        safetyRatings: [],
      },
    ]);

    const chatResult = mapGenerateContentResultToChatResult(mockResponse);
    const aiMessage = chatResult.generations[0].message;

    // LangChain AIMessage -> Gemini parts (outgoing direction)
    const roundTrippedParts = convertMessageContentToParts(aiMessage, true, []);

    expect(roundTrippedParts).toHaveLength(2);
    expect(roundTrippedParts[0]).toEqual({
      text: "Let me think step by step...",
      thought: true,
      thoughtSignature: "roundtrip-sig",
    });
    expect(roundTrippedParts[1]).toEqual({
      text: "The final answer is 7.",
    });
  });
});

describe("Missing candidate content", () => {
  test("mapGenerateContentResultToChatResult throws when a candidate has no content", () => {
    const mockResponse = createMockResponse([
      {
        // Real Gemini responses omit `content` entirely when generation is
        // cut short (e.g. a malformed function call); the SDK's type says
        // it's required, but at runtime it isn't.
        finishReason: "MALFORMED_FUNCTION_CALL" as FinishReason,
        index: 0,
        safetyRatings: [],
      } as unknown as GenerateContentCandidate,
    ]);

    try {
      mapGenerateContentResultToChatResult(mockResponse);
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(EmptyContentError);
      expect((e as EmptyContentError).finishReason).toBe(
        "MALFORMED_FUNCTION_CALL"
      );
    }
  });

  test("mapGenerateContentResultToChatResult throws when there are no candidates at all", () => {
    const mockResponse: EnhancedGenerateContentResponse = {
      candidates: [],
      promptFeedback: { blockReason: "SAFETY" } as never,
      text: () => "",
      functionCall: () => undefined,
      functionCalls: () => undefined,
    };

    try {
      mapGenerateContentResultToChatResult(mockResponse);
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(EmptyContentError);
      expect((e as EmptyContentError).blockReason).toBe("SAFETY");
    }
  });

  test("convertResponseContentToChatGenerationChunk returns null when a candidate has no content (streaming)", () => {
    const mockResponse = createMockResponse([
      {
        finishReason: "SAFETY" as FinishReason,
        index: 0,
        safetyRatings: [],
      } as unknown as GenerateContentCandidate,
    ]);

    expect(() =>
      convertResponseContentToChatGenerationChunk(mockResponse, { index: 0 })
    ).not.toThrow();
    expect(
      convertResponseContentToChatGenerationChunk(mockResponse, { index: 0 })
    ).toBeNull();
  });
});

describe("finish reason metadata", () => {
  const textParts = [{ text: "hi" }] as GoogleGenerativeAIPart[];
  const callParts = [
    { functionCall: { name: "search", args: { q: "x" } } },
  ] as GoogleGenerativeAIPart[];

  test.each([
    ["STOP", textParts, "stop"],
    ["MAX_TOKENS", textParts, "length"],
    ["SAFETY", textParts, "refusal"],
    ["MALFORMED_FUNCTION_CALL", textParts, "error"],
    ["MALFORMED_RESPONSE", textParts, "error"],
    ["SOMETHING_NEW", textParts, "other"],
    ["STOP", callParts, "tool_call"],
  ])("invoke maps %s", (finishReason, parts, normalized) => {
    const result = mapGenerateContentResultToChatResult(
      createMockResponse([
        {
          content: { role: "model", parts },
          finishReason: finishReason as FinishReason,
          index: 0,
        },
      ])
    );
    expect(result.generations[0].message.response_metadata).toEqual({
      finish_reason: finishReason,
      normalized_finish_reason: normalized,
    });
  });

  test("legacy stream sets finish metadata only on the finishing chunk", () => {
    const first = convertResponseContentToChatGenerationChunk(
      createMockResponse([
        { content: { role: "model", parts: textParts }, index: 0 },
      ]),
      { index: 0 }
    );
    const last = convertResponseContentToChatGenerationChunk(
      createMockResponse([
        {
          content: { role: "model", parts: textParts },
          finishReason: "MAX_TOKENS" as FinishReason,
          index: 0,
        },
      ]),
      { index: 1 }
    );
    expect(first?.message.response_metadata).toEqual({
      model_provider: "google-genai",
    });
    expect(last?.message.response_metadata).toEqual({
      model_provider: "google-genai",
      finish_reason: "MAX_TOKENS",
      normalized_finish_reason: "length",
    });
  });
});

describe("convertUsageMetadata", () => {
  test("keeps cache_read within the prompt", () => {
    const usage = convertUsageMetadata(
      {
        promptTokenCount: 53936,
        cachedContentTokenCount: 24093,
        candidatesTokenCount: 1591,
        totalTokenCount: 55527,
      },
      "gemini-2.5-flash"
    );
    expect(usage.input_token_details?.cache_read).toBe(24093);
  });

  test("drops cache_read that exceeds the prompt", () => {
    const usage = convertUsageMetadata(
      {
        promptTokenCount: 58700,
        cachedContentTokenCount: 2916352,
        candidatesTokenCount: 3776,
        totalTokenCount: 62476,
      },
      "gemini-2.5-flash"
    );
    expect(usage.input_tokens).toBe(58700);
    expect(usage.input_token_details?.cache_read).toBeUndefined();
  });
});

describe("Gemini 2.5 reroute handling", () => {
  const toolCallMessage = () =>
    new AIMessage({
      content: "",
      tool_calls: [{ name: "get_weather", args: { city: "SF" }, id: "call_1" }],
    });

  test.each(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3-pro-preview"])(
    "adds a placeholder signature to unsigned tool calls for %s",
    (model) => {
      const parts = convertMessageContentToParts(
        toolCallMessage(),
        false,
        [],
        model
      );
      expect(parts[0]).toHaveProperty("thoughtSignature");
    }
  );

  test.each([
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash-image",
    "gemini-2.0-flash",
  ])("leaves unsigned tool calls unchanged for %s", (model) => {
    const parts = convertMessageContentToParts(
      toolCallMessage(),
      false,
      [],
      model
    );
    expect(parts[0]).not.toHaveProperty("thoughtSignature");
  });

  test("drops thinkingBudget 0 for gemini-2.5-flash", () => {
    expect(
      omitRejectedThinkingBudget("gemini-2.5-flash", { thinkingBudget: 0 })
    ).toBeUndefined();
    expect(
      omitRejectedThinkingBudget("gemini-2.5-flash", {
        thinkingBudget: 0,
        includeThoughts: false,
      })
    ).toEqual({ includeThoughts: false });
  });

  test.each([
    ["gemini-2.5-flash", { thinkingBudget: 1024 }],
    ["gemini-2.5-flash-lite", { thinkingBudget: 0 }],
    ["gemini-2.5-pro", { thinkingBudget: 128 }],
  ])("keeps the thinking config for %s %o", (model, config) => {
    expect(omitRejectedThinkingBudget(model, config)).toEqual(config);
  });
});
