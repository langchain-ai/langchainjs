import { describe, expect, it } from "vitest";
import { AIMessage, AIMessageChunk } from "../../ai.js";
import { deriveFinishReason, getTranslator } from "../index.js";

describe("deriveFinishReason", () => {
  it("every registered translator derives a finish reason", () => {
    for (const [
      provider,
      translator,
    ] of globalThis.lc_block_translators_registry) {
      expect(translator.translateFinishReason, provider).toBeDefined();
    }
  });

  it.each([
    ["anthropic", { stop_reason: "end_turn" }, "stop"],
    ["anthropic", { stop_reason: "stop_sequence" }, "stop"],
    ["anthropic", { stop_reason: "max_tokens" }, "length"],
    ["anthropic", { stop_reason: "tool_use" }, "tool_call"],
    ["anthropic", { stop_reason: "refusal" }, "refusal"],
    [
      "anthropic",
      { stop_reason: "model_context_window_exceeded" },
      "context_exceeded",
    ],
    ["anthropic", { stop_reason: "schema_enforcement_failed" }, "error"],
    ["anthropic", { stop_reason: "pause_turn" }, "other"],
    ["anthropic", {}, undefined],
    ["openai", { finish_reason: "stop" }, "stop"],
    ["openai", { finish_reason: "length" }, "length"],
    ["openai", { finish_reason: "tool_calls" }, "tool_call"],
    ["openai", { finish_reason: "function_call" }, "tool_call"],
    ["openai", { finish_reason: "content_filter" }, "content_filter"],
    ["openai", { status: "completed", finish_reason: "completed" }, "stop"],
    [
      "openai",
      {
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      },
      "length",
    ],
    [
      "openai",
      {
        status: "incomplete",
        incomplete_details: { reason: "content_filter" },
      },
      "content_filter",
    ],
    ["openai", { status: "incomplete" }, "other"],
    ["openai", { status: "failed" }, "error"],
    ["openai", { status: "in_progress" }, undefined],
    ["openai", { status: "cancelled" }, "other"],
    ["groq", { finish_reason: "tool_calls" }, "tool_call"],
    ["xai", { finish_reason: "length" }, "length"],
    ["xai", { status: "completed" }, "stop"],
    [
      "xai",
      {
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
      },
      "length",
    ],
    ["deepseek", { finish_reason: "stop" }, "stop"],
    ["openrouter", { finish_reason: "content_filter" }, "content_filter"],
    ["google-genai", { finishReason: "STOP" }, "stop"],
    ["google-genai", { finish_reason: "MAX_TOKENS" }, "length"],
    ["google-genai", { finishReason: "SAFETY" }, "refusal"],
    ["google-genai", { finishReason: "PROHIBITED_CONTENT" }, "refusal"],
    ["google-genai", { finishReason: "RECITATION" }, "content_filter"],
    ["google-genai", { finishReason: "SPII" }, "content_filter"],
    ["google-genai", { finishReason: "MALFORMED_FUNCTION_CALL" }, "error"],
    ["google-genai", { finishReason: "FINISH_REASON_UNSPECIFIED" }, "other"],
    ["google", { finishReason: "ESCALATION" }, "content_filter"],
    ["google-vertexai", { finishReason: "MAX_TOKENS" }, "length"],
    ["bedrock-converse", { stopReason: "end_turn" }, "stop"],
    ["bedrock-converse", { stopReason: "tool_use" }, "tool_call"],
    [
      "bedrock-converse",
      { stopReason: "guardrail_intervened" },
      "content_filter",
    ],
    ["bedrock-converse", { stopReason: "malformed_tool_use" }, "error"],
    ["ollama", { done_reason: "stop" }, "stop"],
    ["ollama", { done_reason: "length" }, "length"],
    ["ollama", { done_reason: "load" }, "other"],
  ])("%s %j derives %s", (provider, metadata, expected) => {
    expect(deriveFinishReason({ model_provider: provider, ...metadata })).toBe(
      expected
    );
  });

  it("resolves Python provider names", () => {
    expect(
      deriveFinishReason({
        model_provider: "bedrock_converse",
        stopReason: "max_tokens",
      })
    ).toBe("length");
    expect(
      deriveFinishReason({
        model_provider: "google_genai",
        finish_reason: "STOP",
      })
    ).toBe("stop");
  });

  it.each([
    [{ finish_reason: "STOP" }, "stop"],
    [{ finishReason: "MAX_TOKENS" }, "length"],
    [{ finish_reason: "tool_calls" }, "tool_call"],
    [{ finish_reason: "model_length" }, "other"],
    [{ stop_reason: "tool_use" }, "tool_call"],
    [{ finish_reason: "end_turn" }, "stop"],
    [{ finish_reason: "tool_use" }, "tool_call"],
    [{ stopReason: "guardrail_intervened" }, "content_filter"],
    [{ done_reason: "length" }, "length"],
    [{}, undefined],
    [{ finish_reason: null }, undefined],
  ])("falls back on the raw shape of %j", (metadata, expected) => {
    expect(deriveFinishReason(metadata)).toBe(expected);
    expect(
      deriveFinishReason({ model_provider: "fireworks", ...metadata })
    ).toBe(expected);
  });

  it("ignores a non-string model_provider", () => {
    expect(
      deriveFinishReason({ model_provider: 1, finish_reason: "stop" })
    ).toBe("stop");
  });

  it("keeps the Python provider name resolution of getTranslator", () => {
    expect(getTranslator("google_genai")?.translateFinishReason).toBe(
      getTranslator("google-genai")?.translateFinishReason
    );
  });
});

describe("AIMessage.normalizedFinishReason", () => {
  it("uses the integration's value, corrected", () => {
    const message = new AIMessage({
      content: "",
      tool_calls: [{ id: "call_1", name: "search", args: {} }],
      response_metadata: {
        model_provider: "openai",
        finish_reason: "stop",
        normalized_finish_reason: "stop",
      },
    });
    expect(message.normalizedFinishReason).toBe("tool_call");
  });

  it("derives the value when the integration set none", () => {
    const message = new AIMessage({
      content: "hi",
      response_metadata: {
        model_provider: "anthropic",
        stop_reason: "max_tokens",
      },
    });
    expect(message.normalizedFinishReason).toBe("length");
  });

  it("is refusal when a refusal block is present", () => {
    const message = new AIMessage({
      content: [{ type: "refusal", refusal: "No." }],
      response_metadata: {
        model_provider: "openai",
        finish_reason: "stop",
        output_version: "v1",
      },
    });
    expect(message.normalizedFinishReason).toBe("refusal");
  });

  it("is undefined without a finish reason", () => {
    expect(new AIMessage("hi").normalizedFinishReason).toBeUndefined();
  });

  it("works on merged stream chunks", () => {
    const merged = new AIMessageChunk({
      content: "hi",
      response_metadata: { model_provider: "anthropic" },
    }).concat(
      new AIMessageChunk({
        content: "",
        response_metadata: { stop_reason: "end_turn" },
      })
    );
    expect(merged.normalizedFinishReason).toBe("stop");
  });

  it("is not serialized", () => {
    const message = new AIMessage({
      content: "hi",
      response_metadata: {
        model_provider: "anthropic",
        stop_reason: "end_turn",
      },
    });
    expect(JSON.stringify(message)).not.toContain("normalizedFinishReason");
    expect(message.response_metadata).not.toHaveProperty(
      "normalized_finish_reason"
    );
  });
});
