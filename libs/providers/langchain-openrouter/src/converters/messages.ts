import {
  AIMessage,
  BaseMessage,
  BaseMessageChunk,
  UsageMetadata,
} from "@langchain/core/messages";
import {
  convertMessagesToCompletionsMessageParams,
  convertCompletionsMessageToBaseMessage,
  convertCompletionsDeltaToBaseMessageChunk,
} from "@langchain/openai";
import type { OpenAI as OpenAIClient } from "openai";
import { REASONING_DETAIL_FORMATS, type OpenRouter } from "../api-types.js";

/**
 * The inner data shape of a streaming SSE chunk. Each parsed SSE event
 * contains this object directly (without the `data` wrapper that the
 * OpenAPI spec describes on `ChatStreamingResponseChunk`).
 */
export type StreamingChunkData = OpenRouter.ChatStreamingResponseChunk["data"];

// LangChain → OpenRouter
/**
 * Convert an array of LangChain messages to the OpenRouter request format.
 *
 * Delegates to the OpenAI completions converter since OpenRouter's chat
 * API is wire-compatible with OpenAI's. This gives us full support for
 * standard content blocks, reasoning-model developer role mapping,
 * multi-modal inputs, and all edge cases handled upstream. OpenRouter
 * reasoning is restored on its source assistant message, not on audio params.
 */
export function convertMessagesToOpenRouterParams(
  messages: BaseMessage[],
  model?: string
): OpenAIClient.Chat.Completions.ChatCompletionMessageParam[] {
  return messages.flatMap((message) => {
    const params = convertMessagesToCompletionsMessageParams({
      messages: [message],
      model,
    });
    const [assistant, ...remaining] = params;
    if (assistant?.role !== "assistant" || !AIMessage.isInstance(message)) {
      return params;
    }
    const { model_provider, output_version } = message.response_metadata;
    if (model_provider != null && model_provider !== "openrouter") {
      return params;
    }

    const { reasoning_content, reasoning_details } = message.additional_kwargs;
    const reasoning =
      typeof reasoning_content === "string"
        ? reasoning_content
        : output_version === "v1"
          ? message.contentBlocks
              .flatMap((block) =>
                block.type === "reasoning" &&
                typeof block.reasoning === "string"
                  ? [block.reasoning]
                  : []
              )
              .join("")
          : undefined;
    const details: unknown =
      reasoning_details ?? message.response_metadata.reasoning_details;
    if (!reasoning && (!Array.isArray(details) || details.length === 0)) {
      return params;
    }
    return [
      {
        ...assistant,
        ...(reasoning ? { reasoning } : {}),
        ...(Array.isArray(details) && details.length > 0
          ? {
              reasoning_details: details.map((detail: unknown) => {
                if (detail == null || typeof detail !== "object") {
                  return detail;
                }
                const repairedFormat =
                  model_provider === "openrouter" &&
                  "format" in detail &&
                  typeof detail.format === "string"
                    ? recoverRepeatedReasoningFormat(detail.format)
                    : undefined;
                if (
                  "id" in detail &&
                  typeof detail.id === "string" &&
                  detail.id.startsWith("rs_")
                ) {
                  const { id: _id, ...rest } = detail;
                  return repairedFormat
                    ? { ...rest, format: repairedFormat }
                    : rest;
                }
                return repairedFormat
                  ? { ...detail, format: repairedFormat }
                  : detail;
              }),
            }
          : {}),
      },
      ...remaining,
    ];
  });
}

function recoverRepeatedReasoningFormat(value: string): string | undefined {
  return REASONING_DETAIL_FORMATS.find((format) => {
    const copies = value.length / format.length;
    return (
      copies > 1 &&
      Number.isInteger(copies) &&
      value.startsWith(format) &&
      value === format.repeat(copies)
    );
  });
}

// Core reads `normalized_finish_reason` but no longer maps provider values.
const NORMALIZED_FINISH_REASONS: Record<string, string> = {
  stop: "stop",
  length: "length",
  max_tokens: "length",
  tool_calls: "tool_call",
  function_call: "tool_call",
  content_filter: "content_filter",
  error: "error",
};

/**
 * Raw and normalized finish reason fields for `response_metadata`.
 * Empty when the provider returned no finish reason.
 */
export function finishReasonFields(
  finishReason: string | null | undefined
): Record<string, string> {
  if (!finishReason) return {};
  return {
    finish_reason: finishReason,
    normalized_finish_reason:
      NORMALIZED_FINISH_REASONS[finishReason] ?? "other",
  };
}

// OpenRouter → LangChain (non-streaming)
/**
 * Convert a non-streaming OpenRouter response choice into a BaseMessage.
 *
 * Delegates to the OpenAI completions converter for tool call parsing,
 * multi-modal output handling, and audio support, then patches
 * response_metadata to reflect the OpenRouter provider.
 *
 * Reasoning (chain-of-thought) output is preserved on
 * `additional_kwargs.reasoning_content` (flat string, DeepSeek convention)
 * and `additional_kwargs.reasoning_details` (structured array, OpenRouter
 * native shape). Together with the `model_provider: "openrouter"` stamp,
 * this causes `AIMessage.contentBlocks` to emit standard
 * `{type: "reasoning"}` blocks via `ChatOpenRouterTranslator` from
 * `@langchain/core`.
 */
export function convertOpenRouterResponseToBaseMessage(
  choice: OpenRouter.ChatResponseChoice,
  rawResponse: OpenRouter.ChatResponse
): BaseMessage {
  const message = convertCompletionsMessageToBaseMessage({
    message:
      choice.message as unknown as OpenAIClient.Chat.Completions.ChatCompletionMessage,
    rawResponse:
      rawResponse as unknown as OpenAIClient.Chat.Completions.ChatCompletion,
  });

  // Surface reasoning fields that the OpenAI completions converter doesn't
  // know about. Both are OpenRouter-specific extensions to the Chat
  // Completions response (see `OpenRouter.AssistantMessage` in api-types.ts).
  const assistantMessage = choice.message;
  if (
    typeof assistantMessage.reasoning === "string" &&
    assistantMessage.reasoning.length > 0
  ) {
    message.additional_kwargs.reasoning_content = assistantMessage.reasoning;
  }
  if (
    Array.isArray(assistantMessage.reasoning_details) &&
    assistantMessage.reasoning_details.length > 0
  ) {
    message.additional_kwargs.reasoning_details =
      assistantMessage.reasoning_details;
  }

  message.response_metadata = {
    ...message.response_metadata,
    model: rawResponse.model,
    model_provider: "openrouter",
    model_name: rawResponse.model,
    finish_reason: choice.finish_reason,
    ...finishReasonFields(choice.finish_reason),
  };

  return message;
}

// OpenRouter → LangChain (streaming)
/**
 * Convert a streaming delta into a BaseMessageChunk.
 *
 * Delegates to the OpenAI completions converter for tool call chunk
 * parsing, audio handling, and role-specific message types, then
 * patches response_metadata to reflect the OpenRouter provider.
 *
 * Reasoning delta text (`delta.reasoning`) and structured reasoning details
 * (`delta.reasoning_details`) are copied onto `additional_kwargs` so they
 * concatenate across chunks under the standard merge rules. A repeated
 * `format` is omitted from later indexed deltas so core doesn't append it
 * like reasoning text. See `ChatOpenRouterTranslator` in `@langchain/core` for how
 * the accumulated fields become v1 `{type:"reasoning"}` content blocks.
 */
export function convertOpenRouterDeltaToBaseMessageChunk(
  delta: OpenRouter.ChatStreamingMessageChunk,
  rawChunk: StreamingChunkData,
  defaultRole?: string,
  seenReasoningFormats?: Set<string>
): BaseMessageChunk {
  const chunk = convertCompletionsDeltaToBaseMessageChunk({
    delta: delta as Record<string, unknown>,
    rawResponse:
      rawChunk as unknown as OpenAIClient.Chat.Completions.ChatCompletionChunk,
    defaultRole: (defaultRole ??
      "assistant") as OpenAIClient.Chat.ChatCompletionRole,
  });

  if (typeof delta.reasoning === "string" && delta.reasoning.length > 0) {
    chunk.additional_kwargs.reasoning_content = delta.reasoning;
  }
  if (
    Array.isArray(delta.reasoning_details) &&
    delta.reasoning_details.length > 0
  ) {
    chunk.additional_kwargs.reasoning_details = delta.reasoning_details.map(
      (detail) => {
        const { index, type, format, ...rest } = detail;
        if (index == null || format == null || !seenReasoningFormats) {
          return detail;
        }
        const key = JSON.stringify([index, type, format]);
        if (seenReasoningFormats.has(key)) return { ...rest, index, type };
        seenReasoningFormats.add(key);
        return detail;
      }
    );
  }

  chunk.response_metadata = {
    ...chunk.response_metadata,
    model_provider: "openrouter",
  };

  return chunk;
}

// Usage metadata

/**
 * Convert OpenRouter usage info to LangChain's `UsageMetadata`,
 * including prompt/completion token detail breakdowns when available.
 */
export function convertUsageMetadata(
  usage?: OpenRouter.ChatGenerationTokenUsage
): UsageMetadata | undefined {
  if (!usage) return undefined;

  const result: UsageMetadata = {
    input_tokens: usage.prompt_tokens,
    output_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
  };

  const promptDetails = usage.prompt_tokens_details;
  if (promptDetails) {
    const input_token_details: Record<string, number> = {};
    if (promptDetails.cached_tokens != null)
      input_token_details.cache_read = promptDetails.cached_tokens;
    if (promptDetails.audio_tokens != null)
      input_token_details.audio = promptDetails.audio_tokens;
    if (Object.keys(input_token_details).length > 0)
      result.input_token_details = input_token_details;
  }

  const completionDetails = usage.completion_tokens_details;
  if (completionDetails) {
    const output_token_details: Record<string, number> = {};
    if (completionDetails.reasoning_tokens != null)
      output_token_details.reasoning = completionDetails.reasoning_tokens;
    if (Object.keys(output_token_details).length > 0)
      result.output_token_details = output_token_details;
  }

  return result;
}
