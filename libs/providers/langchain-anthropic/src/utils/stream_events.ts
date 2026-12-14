/**
 * Converts a raw Anthropic SSE event stream into LangChain ChatModelStreamEvents.
 *
 * @module
 */

import type {
  ChatModelStreamEvent,
  ContentBlockDelta,
  FinishReason,
  MessageFinishEvent,
} from "@langchain/core/language_models/event";
import type { ContentBlock, UsageMetadata } from "@langchain/core/messages";
import type { AnthropicMessageStreamEvent } from "../types.js";
import { _mergeStreamUsage, buildUsageMetadata } from "./message_outputs.js";
import { mapAnthropicStopReason } from "./finish_reason.js";

// ─── Public API ─────────────────────────────────────────────────

export interface ConvertAnthropicStreamOptions {
  streamUsage?: boolean;
}

/**
 * Convert an async iterable of raw Anthropic stream events into
 * LangChain `ChatModelStreamEvent`s with typed deltas.
 */
export async function* convertAnthropicStream(
  source: AsyncIterable<AnthropicMessageStreamEvent>,
  options: ConvertAnthropicStreamOptions = {}
): AsyncGenerator<ChatModelStreamEvent> {
  const shouldStreamUsage = options.streamUsage ?? true;

  // Track accumulated state per content block (for finalization)
  const blockAccumulators = new Map<
    number,
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    Record<string, any>
  >();
  let startUsage: object | undefined;
  let usageSnapshot: UsageMetadata | undefined;
  let responseMetadata: Record<string, unknown> = {};
  let stopReason: string | null = null;
  let stopDetails: unknown;
  let nextIndex = 0;
  let finished = false;

  // Native stream messages skip the block translator, so the refusal block
  // that `invoke` gets from stop_details has to be emitted here.
  function* finishMessage(): Generator<ChatModelStreamEvent> {
    finished = true;
    if (stopReason === "refusal") {
      const content = refusalFromStopDetails(stopDetails);
      yield {
        event: "content-block-start" as const,
        index: nextIndex,
        content,
      };
      yield {
        event: "content-block-finish" as const,
        index: nextIndex,
        content,
      };
    }
    // `metadata` is not part of the event type. It stays on the event for
    // consumers that already read `model_provider` from it.
    const legacyMetadata = { metadata: { model_provider: "anthropic" } };
    yield {
      event: "message-finish" as const,
      ...mapStopReason(stopReason),
      ...(usageSnapshot ? { usage: usageSnapshot } : {}),
      ...legacyMetadata,
      responseMetadata: {
        ...responseMetadata,
        model_provider: "anthropic",
      },
    };
  }

  for await (const data of source) {
    switch (data.type) {
      // ── Message lifecycle ──────────────────────────────────
      case "message_start": {
        const { usage, id, model } = data.message;
        startUsage = usage;
        if (usage && shouldStreamUsage) {
          usageSnapshot = buildUsageMetadata(usage);
        }
        yield {
          event: "message-start" as const,
          id,
          ...(usageSnapshot ? { usage: usageSnapshot } : {}),
        };
        yield {
          event: "provider" as const,
          provider: "anthropic",
          name: "message_start",
          payload: { model, id },
        };
        break;
      }

      case "message_delta": {
        stopReason = data.delta.stop_reason;
        if ("stop_details" in data.delta) {
          stopDetails = data.delta.stop_details;
        }
        // Some gateway providers add additional usage values to the final usage object
        if (
          "usage" in data &&
          "cost" in data.usage &&
          typeof data.usage.cost === "number"
        ) {
          responseMetadata = { usage: { cost: data.usage.cost } };
        }
        if (shouldStreamUsage && data.usage) {
          // Delta usage is cumulative for the whole request, so it replaces
          // the snapshot.
          usageSnapshot = buildUsageMetadata(
            _mergeStreamUsage(startUsage, data.usage)
          );
          yield { event: "usage" as const, usage: usageSnapshot };
        }
        // A field of the beta `message_delta` event itself, not of its `delta`.
        if ("context_management" in data && data.context_management) {
          yield {
            event: "provider" as const,
            provider: "anthropic",
            name: "context_management",
            payload: data.context_management,
          };
        }
        break;
      }

      case "message_stop": {
        yield* finishMessage();
        break;
      }

      // ── Content block lifecycle ───────────────────────────
      case "content_block_start": {
        const { index, content_block } = data;
        const mapped = mapBlockToContentBlock(content_block, index);
        nextIndex = Math.max(nextIndex, index + 1);
        blockAccumulators.set(index, { ...mapped });
        yield {
          event: "content-block-start" as const,
          index,
          content: mapped,
        };
        break;
      }

      case "content_block_delta": {
        const { index, delta } = data;
        const acc = blockAccumulators.get(index);
        if (!acc) break;

        const { contentDelta, accumulated } = applyAnthropicDelta(acc, delta);
        blockAccumulators.set(index, accumulated);

        if (contentDelta) {
          yield {
            event: "content-block-delta" as const,
            index,
            delta: contentDelta,
          };
        }
        break;
      }

      case "content_block_stop": {
        const { index } = data;
        const acc = blockAccumulators.get(index);
        if (!acc) break;

        const finalized = finalizeBlock(acc);
        yield {
          event: "content-block-finish" as const,
          index,
          content: finalized,
        };
        blockAccumulators.delete(index);
        break;
      }

      // ── Unhandled → provider passthrough ───────────────────
      default: {
        // The cases above cover every stream event type the SDK declares, so
        // `data` is `never` here; this forwards anything else the stream yields.
        const unknownEvent: { type: string } = data;
        yield {
          event: "provider" as const,
          provider: "anthropic",
          name: unknownEvent.type,
          payload: unknownEvent,
        };
        break;
      }
    }
  }

  // `message_delta` carries the stop reason, so a stream that loses only the
  // closing `message_stop` after it still finished.
  if (!finished && stopReason !== null) {
    yield* finishMessage();
  }
}

// ─── Internal helpers ───────────────────────────────────────────

function mapStopReason(
  stopReason: string | null | undefined
): Pick<
  MessageFinishEvent,
  "finishReason" | "normalizedFinishReason" | "finishState" | "reason"
> {
  const info = mapAnthropicStopReason(stopReason);
  if (!info) return {};
  return {
    ...info,
    reason: toLegacyReason(info.normalizedFinishReason),
  };
}

function refusalFromStopDetails(details: unknown): ContentBlock.Refusal {
  const { explanation, category } = (details ?? {}) as Record<string, unknown>;
  return {
    type: "refusal",
    refusal: typeof explanation === "string" ? explanation : "",
    ...(typeof category === "string" ? { extras: { category } } : {}),
  };
}

function mapBlockToContentBlock(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  block: any,
  index: number
): ContentBlock {
  switch (block.type) {
    case "text":
      return { type: "text" as const, text: block.text ?? "", index };
    case "thinking":
      return {
        type: "reasoning" as const,
        reasoning: block.thinking ?? "",
        index,
      };
    case "redacted_thinking":
      return { type: "non_standard" as const, value: { ...block }, index };
    case "tool_use":
      return {
        type: "tool_call_chunk" as const,
        id: block.id,
        name: block.name,
        args: "",
        index,
      };
    case "server_tool_use":
      return {
        type: "server_tool_call_chunk" as const,
        id: block.id,
        name: block.name,
        args: "",
        index,
      };
    default:
      return { type: "non_standard" as const, value: { ...block }, index };
  }
}

/**
 * Map an Anthropic content_block_delta to a content block delta
 * and update the accumulated state. `contentDelta` is undefined when
 * there's nothing new to send.
 */
function applyAnthropicDelta(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  accumulated: Record<string, any>,
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  delta: any
): {
  contentDelta: ContentBlockDelta | undefined;
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  accumulated: Record<string, any>;
} {
  switch (delta.type) {
    case "text_delta":
      return {
        contentDelta: { type: "text-delta" as const, text: delta.text },
        accumulated: {
          ...accumulated,
          text: (accumulated.text ?? "") + delta.text,
        },
      };

    case "thinking_delta":
      return {
        contentDelta: {
          type: "reasoning-delta" as const,
          reasoning: delta.thinking,
        },
        accumulated: {
          ...accumulated,
          reasoning: (accumulated.reasoning ?? "") + delta.thinking,
        },
      };

    case "input_json_delta": {
      // `tool-call-delta` is for tool calls only. Other blocks that stream
      // JSON input, such as `mcp_tool_use`, keep sending `block-delta`.
      if (
        accumulated.type !== "tool_call_chunk" &&
        accumulated.type !== "server_tool_call_chunk"
      ) {
        const newArgs = (accumulated.args ?? "") + delta.partial_json;
        return {
          contentDelta: {
            type: "block-delta" as const,
            fields: { type: accumulated.type, args: newArgs },
          },
          accumulated: { ...accumulated, args: newArgs },
        };
      }
      if (!delta.partial_json) {
        return { contentDelta: undefined, accumulated };
      }
      return {
        contentDelta: {
          type: "tool-call-delta" as const,
          args: delta.partial_json,
        },
        accumulated: {
          ...accumulated,
          args: (accumulated.args ?? "") + delta.partial_json,
        },
      };
    }

    case "citations_delta": {
      const annotations = [...(accumulated.annotations ?? []), delta.citation];
      return {
        contentDelta: {
          type: "block-delta" as const,
          fields: {
            type: accumulated.type,
            annotations,
          },
        },
        accumulated: {
          ...accumulated,
          annotations,
        },
      };
    }

    case "signature_delta":
      return {
        contentDelta: {
          type: "block-delta" as const,
          fields: { type: accumulated.type, signature: delta.signature },
        },
        accumulated: { ...accumulated, signature: delta.signature },
      };

    case "compaction_delta":
      return {
        contentDelta: {
          type: "block-delta" as const,
          fields: {
            type: "non_standard",
            value: { ...(accumulated.value ?? {}), compaction: delta },
          },
        },
        accumulated: {
          ...accumulated,
          value: { ...(accumulated.value ?? {}), compaction: delta },
        },
      };

    default:
      return {
        contentDelta: {
          type: "block-delta" as const,
          fields: { type: accumulated.type, ...delta },
        },
        accumulated,
      };
  }
}

function finalizeBlock(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  accumulated: Record<string, any>
): ContentBlock {
  if (
    accumulated.type === "tool_call_chunk" ||
    accumulated.type === "server_tool_call_chunk"
  ) {
    const finalType =
      accumulated.type === "tool_call_chunk"
        ? ("tool_call" as const)
        : ("server_tool_call" as const);
    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(accumulated.args || "{}");
    } catch {
      return {
        type: "invalid_tool_call" as const,
        id: accumulated.id,
        name: accumulated.name,
        args: accumulated.args,
        error: "Failed to parse tool call arguments as JSON",
      } as ContentBlock.Tools.InvalidToolCall;
    }
    return {
      type: finalType,
      id: accumulated.id,
      name: accumulated.name,
      args: parsedArgs,
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  const { index: _index, ...rest } = accumulated;
  return rest as ContentBlock;
}

// Keeps the deprecated `reason` populated with its old values.
function toLegacyReason(reason: FinishReason): MessageFinishEvent["reason"] {
  if (reason === "tool_call") return "tool_use";
  if (reason === "refusal") return "content_filter";
  if (reason === "context_exceeded") return "length";
  return reason === "other" || reason === "error" ? undefined : reason;
}
