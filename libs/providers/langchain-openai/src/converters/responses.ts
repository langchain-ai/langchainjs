import { OpenAI as OpenAIClient } from "openai";
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
  type UsageMetadata,
  type BaseMessageFields,
  type MessageContent,
  type InvalidToolCall,
  MessageContentImageUrl,
  isDataContentBlock,
  convertToProviderContentBlock,
  ContentBlock,
} from "@langchain/core/messages";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import {
  makeInvalidToolCall,
  parseToolCall,
} from "@langchain/core/output_parsers/openai_tools";
import type {
  ToolCall,
  ToolCallChunk,
  ToolMessage,
} from "@langchain/core/messages/tool";
import { ResponseInputMessageContentList } from "openai/resources/responses/responses.js";
import {
  toResponseInputItems,
  type ResponseInputItemLike,
} from "openai/lib/responses/ResponseInputItems.js";
import { ChatOpenAIReasoningSummary } from "../types.js";
import {
  isComputerToolCall,
  isCustomToolCall,
  parseComputerCall,
  parseCustomToolCall,
} from "../utils/tools.js";
import {
  applyPromptCacheBreakpoint,
  assertAdditionalToolsPlacement,
  getFilenameFromMetadata,
  getRequiredFilenameFromMetadata,
  iife,
  isReasoningModel,
  messageToOpenAIRole,
  unwrapNonStandard,
} from "../utils/misc.js";
import { Converter } from "@langchain/core/utils/format";
import { completionsApiContentBlockConverter } from "./completions.js";
import {
  hasRefusalOutput,
  normalizeResponseStatus,
} from "../utils/finish_reason.js";

const _FUNCTION_CALL_IDS_MAP_KEY = "__openai_function_call_ids__";

/** Output item types returned by persistent reasoning; `openai` < 7.73 has no types for them. */
const PERSISTENT_REASONING_ITEM_TYPES: readonly string[] = [
  "reasoning_deadline",
  "current_time_reminder",
  "clock_call",
  "clock_call_output",
];

/** Like `toResponseInputItems`, but passes persistent reasoning items through unchanged. */
function toStatelessResponseInputItems(
  output: ResponseInputItemLike[]
): ResponsesInputItem[] {
  return output.flatMap((item) =>
    PERSISTENT_REASONING_ITEM_TYPES.includes(item.type as string)
      ? [item as unknown as ResponsesInputItem]
      : toResponseInputItems([item])
  );
}

const _CUSTOM_TOOL_CALL_IDS_MAP_KEY = "__openai_custom_tool_call_ids__";

/** Streaming-only marker; not part of @langchain/core ToolCallChunk. */
type OpenAICustomToolCallChunk = ToolCallChunk & { isCustomTool?: true };

type OpenAIAnnotation =
  OpenAIClient.Responses.ResponseOutputText["annotations"][number];

/**
 * Converts an OpenAI annotation to a LangChain Citation or BaseContentBlock.
 *
 * OpenAI has several annotation types:
 * - `url_citation`: Web citations with url, title, start_index, end_index
 * - `file_citation`: File citations with file_id, filename, index
 * - `container_file_citation`: Container file citations with container_id, file_id, filename, start_index, end_index
 * - `file_path`: File paths with file_id, index
 *
 * This function maps them to LangChain's Citation format or preserves them as non-standard blocks.
 */
function convertOpenAIAnnotationToLangChain(
  annotation: OpenAIAnnotation
): ContentBlock.Citation | ContentBlock.NonStandard {
  if (annotation.type === "url_citation") {
    return {
      type: "citation",
      source: "url_citation",
      url: annotation.url,
      title: annotation.title,
      startIndex: annotation.start_index,
      endIndex: annotation.end_index,
    } satisfies ContentBlock.Citation;
  }

  if (annotation.type === "file_citation") {
    return {
      type: "citation",
      source: "file_citation",
      title: annotation.filename,
      startIndex: annotation.index,
      // Store file_id in a way that can be retrieved
      file_id: annotation.file_id,
    } as ContentBlock.Citation;
  }

  if (annotation.type === "container_file_citation") {
    return {
      type: "citation",
      source: "container_file_citation",
      title: annotation.filename,
      startIndex: annotation.start_index,
      endIndex: annotation.end_index,
      // Store additional IDs
      file_id: annotation.file_id,
      container_id: annotation.container_id,
    } as ContentBlock.Citation;
  }

  if (annotation.type === "file_path") {
    return {
      type: "citation",
      source: "file_path",
      startIndex: annotation.index,
      file_id: annotation.file_id,
    } as ContentBlock.Citation;
  }

  // For unknown annotation types, preserve them as non-standard blocks
  return {
    type: "non_standard",
    value: annotation as unknown as Record<string, unknown>,
  } satisfies ContentBlock.NonStandard;
}

/**
 * Converts a LangChain Citation or BaseContentBlock back to an OpenAI annotation.
 *
 * This is the inverse of `convertOpenAIAnnotationToLangChain`. It handles all four
 * annotation types (url_citation, file_citation, container_file_citation, file_path)
 * and also passes through annotations that are already in OpenAI format.
 */
function convertLangChainAnnotationToOpenAI(
  annotation:
    | ContentBlock.Citation
    | ContentBlock.NonStandard
    | Record<string, unknown>
): OpenAIAnnotation {
  // If it's already in OpenAI format, pass through unchanged
  if (
    annotation.type === "url_citation" ||
    annotation.type === "file_citation" ||
    annotation.type === "container_file_citation" ||
    annotation.type === "file_path"
  ) {
    return annotation as unknown as OpenAIAnnotation;
  }

  // Convert from LangChain citation format back to OpenAI format
  if (annotation.type === "citation") {
    const citation = annotation as ContentBlock.Citation & {
      file_id?: string;
      container_id?: string;
    };

    if (citation.source === "url_citation") {
      return {
        type: "url_citation",
        url: citation.url ?? "",
        title: citation.title ?? "",
        start_index: citation.startIndex ?? 0,
        end_index: citation.endIndex ?? 0,
      } as OpenAIAnnotation;
    }

    if (citation.source === "file_citation") {
      return {
        type: "file_citation",
        file_id: citation.file_id ?? "",
        filename: citation.title ?? "",
        index: citation.startIndex ?? 0,
      } as OpenAIAnnotation;
    }

    if (citation.source === "container_file_citation") {
      return {
        type: "container_file_citation",
        file_id: citation.file_id ?? "",
        filename: citation.title ?? "",
        container_id: citation.container_id ?? "",
        start_index: citation.startIndex ?? 0,
        end_index: citation.endIndex ?? 0,
      } as OpenAIAnnotation;
    }

    if (citation.source === "file_path") {
      return {
        type: "file_path",
        file_id: citation.file_id ?? "",
        index: citation.startIndex ?? 0,
      } as OpenAIAnnotation;
    }
  }

  // For non_standard blocks, unwrap the value
  if (annotation.type === "non_standard") {
    return (annotation as ContentBlock.NonStandard)
      .value as unknown as OpenAIAnnotation;
  }

  // Unknown format, pass through as-is
  return annotation as unknown as OpenAIAnnotation;
}

type ExcludeController<T> = T extends { controller: unknown } ? never : T;

export type ResponsesCreate = OpenAIClient.Responses["create"];
export type ResponsesParse = OpenAIClient.Responses["parse"];

export type ResponsesCreateInvoke = ExcludeController<
  Awaited<ReturnType<ResponsesCreate>>
>;
export type ResponsesParseInvoke = ExcludeController<
  Awaited<ReturnType<ResponsesParse>>
>;

export type ResponsesInputItem = OpenAIClient.Responses.ResponseInputItem;

/**
 * Provider-native blocks that the Responses API takes as top-level input items
 * rather than as message content, keyed by block type. Each is hoisted out of
 * the message carrying it, to an item immediately preceding that message.
 */
const HOISTED_INPUT_ITEMS = new Map<
  string,
  (block: ContentBlock) => ResponsesInputItem
>([
  [
    "mcp_approval_response",
    (block) => ({
      type: "mcp_approval_response",
      approval_request_id: block.approval_request_id as string,
      approve: block.approve as boolean,
    }),
  ],
  [
    "configuration_update",
    (block) =>
      ({
        type: "configuration_update",
        reasoning: block.reasoning,
      }) as unknown as ResponsesInputItem,
  ],
  // Sent verbatim: the tool definitions are the caller's to shape.
  ["additional_tools", (block) => block as unknown as ResponsesInputItem],
]);

/**
 * Returns the top-level input item a content block is hoisted to, in either
 * spelling, or `undefined` if the block is not one the Responses API hoists.
 */
function toHoistedInputItem(
  block: ContentBlock
): ResponsesInputItem | undefined {
  const payload = unwrapNonStandard(block);
  return HOISTED_INPUT_ITEMS.get(payload.type)?.(payload);
}

/**
 * Converts OpenAI Responses API usage statistics to LangChain's UsageMetadata format.
 *
 * This converter transforms token usage information from OpenAI's Responses API into
 * the standardized UsageMetadata format used throughout LangChain. It handles both
 * basic token counts and detailed token breakdowns including cached tokens and
 * reasoning tokens.
 *
 * @param usage - The usage statistics object from OpenAI's Responses API containing
 *                token counts and optional detailed breakdowns.
 *
 * @returns A UsageMetadata object containing:
 *   - `input_tokens`: Total number of tokens in the input/prompt (defaults to 0 if not provided)
 *   - `output_tokens`: Total number of tokens in the model's output (defaults to 0 if not provided)
 *   - `total_tokens`: Combined total of input and output tokens (defaults to 0 if not provided)
 *   - `input_token_details`: Object containing detailed input token information:
 *     - `cache_read`: Number of tokens read from cache (only included if available)
 *     - `cache_creation`: Number of tokens written to cache (only included if available)
 *   - `output_token_details`: Object containing detailed output token information:
 *     - `reasoning`: Number of tokens used for reasoning (only included if available)
 *
 * @example
 * ```typescript
 * const usage = {
 *   input_tokens: 100,
 *   output_tokens: 50,
 *   total_tokens: 150,
 *   input_tokens_details: { cached_tokens: 20, cache_write_tokens: 30 },
 *   output_tokens_details: { reasoning_tokens: 10 }
 * };
 *
 * const metadata = convertResponsesUsageToUsageMetadata(usage);
 * // Returns:
 * // {
 * //   input_tokens: 100,
 * //   output_tokens: 50,
 * //   total_tokens: 150,
 * //   input_token_details: { cache_read: 20, cache_creation: 30 },
 * //   output_token_details: { reasoning: 10 }
 * // }
 * ```
 *
 * @remarks
 * - The function safely handles undefined or null values by using optional chaining
 *   and nullish coalescing operators
 * - Detailed token information (cache_read, cache_creation, reasoning) is only included
 *   in the result if the corresponding values are present in the input
 * - Token counts default to 0 if not provided in the usage object
 * - This converter is specifically designed for OpenAI's Responses API format and
 *   may differ from other OpenAI API endpoints
 */
export const convertResponsesUsageToUsageMetadata: Converter<
  OpenAIClient.Responses.ResponseUsage | undefined,
  UsageMetadata
> = (usage) => {
  const inputTokenDetails = {
    ...(usage?.input_tokens_details?.cached_tokens != null && {
      cache_read: usage?.input_tokens_details?.cached_tokens,
    }),
    ...(usage?.input_tokens_details?.cache_write_tokens != null && {
      cache_creation: usage?.input_tokens_details?.cache_write_tokens,
    }),
  };
  const outputTokenDetails = {
    ...(usage?.output_tokens_details?.reasoning_tokens != null && {
      reasoning: usage?.output_tokens_details?.reasoning_tokens,
    }),
  };
  return {
    input_tokens: usage?.input_tokens ?? 0,
    output_tokens: usage?.output_tokens ?? 0,
    total_tokens: usage?.total_tokens ?? 0,
    input_token_details: inputTokenDetails,
    output_token_details: outputTokenDetails,
  };
};

/**
 * Converts an OpenAI Responses API response to a LangChain AIMessage.
 *
 * This converter processes the output from OpenAI's Responses API (both `create` and `parse` methods)
 * and transforms it into a LangChain AIMessage object with all relevant metadata, tool calls, and content.
 *
 * @param response - The response object from OpenAI's Responses API. Can be either:
 *   - ResponsesCreateInvoke: Result from `responses.create()`
 *   - ResponsesParseInvoke: Result from `responses.parse()`
 *
 * @returns An AIMessage containing:
 *   - `id`: The message ID from the response output
 *   - `content`: Array of message content blocks (text, images, etc.)
 *   - `tool_calls`: Array of successfully parsed tool calls
 *   - `invalid_tool_calls`: Array of tool calls that failed to parse
 *   - `usage_metadata`: Token usage information converted to LangChain format
 *   - `additional_kwargs`: Extra data including:
 *     - `refusal`: Refusal text if the model refused to respond
 *     - `reasoning`: Reasoning output for reasoning models
 *     - `tool_outputs`: Results from built-in tools (web search, file search, etc.)
 *     - `parsed`: Parsed structured output when using json_schema format
 *     - Function call ID mappings for tracking
 *   - `response_metadata`: Metadata about the response including model, timestamps, status, etc.
 *
 * @throws Error if the response contains an error object. The error message and code are extracted
 *   from the response.error field.
 *
 * @example
 * ```typescript
 * const response = await client.responses.create({
 *   model: "gpt-4",
 *   input: [{ type: "message", content: "Hello" }]
 * });
 * const message = convertResponsesMessageToAIMessage(response);
 * console.log(message.content); // Message content
 * console.log(message.tool_calls); // Any tool calls made
 * ```
 *
 * @remarks
 * The converter handles multiple output item types:
 * - `message`: Text and structured content from the model
 * - `function_call`: Tool/function calls that need to be executed
 * - `reasoning`: Reasoning traces from reasoning models (o1, o3, etc.)
 * - `custom_tool_call`: Custom tool invocations
 * - Built-in tool outputs: web_search, file_search, code_interpreter, etc.
 *
 * Tool calls are parsed and validated. Invalid tool calls (malformed JSON, etc.) are captured
 * in the `invalid_tool_calls` array rather than throwing errors.
 */
export const convertResponsesMessageToAIMessage: Converter<
  ResponsesCreateInvoke | ResponsesParseInvoke,
  AIMessage
> = (response) => {
  if (response.error) {
    // TODO: add support for `addLangChainErrorFields`
    const error = new Error(response.error.message);
    error.name = response.error.code;
    throw error;
  }

  const content: MessageContent = [];
  const tool_calls: ToolCall[] = [];
  const invalid_tool_calls: InvalidToolCall[] = [];
  // Preserve the raw output items so that convertMessagesToResponsesInput can
  // return them verbatim on the fast path.  We strip `parsed_arguments` from
  // function_call items because the OpenAI SDK injects it when using
  // responses.parse(), but the API rejects it when sent back as input.
  const cleanedOutput = response.output.map((item) => {
    if (item.type === "function_call" && "parsed_arguments" in item) {
      const cleaned = { ...item };
      delete (cleaned as Record<string, unknown>).parsed_arguments;
      return cleaned;
    }
    return item;
  });

  const response_metadata: Record<string, unknown> = {
    model_provider: "openai",
    model: response.model,
    created_at: response.created_at,
    id: response.id,
    incomplete_details: response.incomplete_details,
    metadata: response.metadata,
    object: response.object,
    output: cleanedOutput,
    status: response.status,
    user: response.user,
    service_tier: response.service_tier,
    // for compatibility with chat completion calls.
    model_name: response.model,
  };

  const additional_kwargs: {
    [key: string]: unknown;
    refusal?: string;
    reasoning?: OpenAIClient.Responses.ResponseReasoningItem;
    tool_outputs?: unknown[];
    parsed?: unknown;
    [_FUNCTION_CALL_IDS_MAP_KEY]?: Record<string, string>;
    [_CUSTOM_TOOL_CALL_IDS_MAP_KEY]?: Record<string, string>;
  } = {};

  for (const item of response.output) {
    if (item.type === "message") {
      content.push(
        ...item.content.flatMap((part) => {
          if (part.type === "output_text") {
            if ("parsed" in part && part.parsed != null) {
              additional_kwargs.parsed = part.parsed;
            }
            const block: ContentBlock = {
              type: "text",
              text: part.text,
              annotations: part.annotations.map(
                convertOpenAIAnnotationToLangChain
              ),
              ...(item.phase !== null ? { phase: item.phase } : {}),
            };
            return block;
          }

          if (part.type === "refusal") {
            additional_kwargs.refusal = part.refusal;
            return [];
          }

          return part;
        })
      );
    } else if (item.type === "function_call") {
      const fnAdapter = {
        function: { name: item.name, arguments: item.arguments },
        id: item.call_id,
      };

      try {
        tool_calls.push(parseToolCall(fnAdapter, { returnId: true }));
      } catch (e: unknown) {
        let errMessage: string | undefined;
        if (
          typeof e === "object" &&
          e != null &&
          "message" in e &&
          typeof e.message === "string"
        ) {
          errMessage = e.message;
        }
        invalid_tool_calls.push(makeInvalidToolCall(fnAdapter, errMessage));
      }

      additional_kwargs[_FUNCTION_CALL_IDS_MAP_KEY] ??= {};
      if (item.id) {
        additional_kwargs[_FUNCTION_CALL_IDS_MAP_KEY][item.call_id] = item.id;
      }
    } else if (item.type === "reasoning") {
      additional_kwargs.reasoning = item;
      // Also elevate reasoning to content for UI rendering
      const reasoningText = item.summary
        ?.map((s) => s.text)
        .filter(Boolean)
        .join("");
      if (reasoningText) {
        content.push({
          type: "reasoning",
          reasoning: reasoningText,
        });
      }
    } else if (item.type === "custom_tool_call") {
      const parsed = parseCustomToolCall(item);
      if (parsed) {
        tool_calls.push(parsed);
        additional_kwargs[_CUSTOM_TOOL_CALL_IDS_MAP_KEY] ??= {};
        if (item.id && item.call_id) {
          additional_kwargs[_CUSTOM_TOOL_CALL_IDS_MAP_KEY][item.call_id] =
            item.id;
        }
      } else {
        invalid_tool_calls.push(
          makeInvalidToolCall(item, "Malformed custom tool call")
        );
      }
    } else if (item.type === "computer_call") {
      const parsed = parseComputerCall(item);
      if (parsed) {
        tool_calls.push(parsed);
      } else {
        invalid_tool_calls.push(
          makeInvalidToolCall(item, "Malformed computer call")
        );
      }
    } else if (item.type === "image_generation_call") {
      // Add image as proper content block if result is available
      if (item.result) {
        content.push({
          type: "image",
          mimeType: "image/png",
          data: item.result,
          id: item.id,
          metadata: {
            status: item.status,
          },
        } satisfies ContentBlock.Multimodal.Image);
      }
      // Also store in tool_outputs for backwards compatibility and multi-turn editing (needs id)
      additional_kwargs.tool_outputs ??= [];
      additional_kwargs.tool_outputs.push(item);
    } else {
      additional_kwargs.tool_outputs ??= [];
      additional_kwargs.tool_outputs.push(item);
    }
  }

  if (response.status) {
    response_metadata.finish_reason = response.status;
    response_metadata.normalized_finish_reason = normalizeResponseStatus(
      response.status,
      response.incomplete_details?.reason,
      {
        hasToolCalls: tool_calls.length + invalid_tool_calls.length > 0,
        hasRefusal: hasRefusalOutput(response.output),
      }
    );
  }

  return new AIMessage({
    id: response.id,
    content,
    tool_calls,
    invalid_tool_calls,
    usage_metadata: convertResponsesUsageToUsageMetadata(response.usage),
    additional_kwargs,
    response_metadata,
  });
};

/**
 * Converts a LangChain ChatOpenAI reasoning summary to an OpenAI Responses API reasoning item.
 *
 * This converter transforms reasoning summaries that have been accumulated during streaming
 * (where summary parts may arrive in multiple chunks with the same index) into the final
 * consolidated format expected by OpenAI's Responses API. It combines summary parts that
 * share the same index and removes the index field from the final output.
 *
 * @param reasoning - A ChatOpenAI reasoning summary object containing:
 *   - `id`: The reasoning item ID
 *   - `type`: The type of reasoning (typically "reasoning")
 *   - `summary`: Array of summary parts, each with:
 *     - `text`: The summary text content
 *     - `type`: The summary type (e.g., "summary_text")
 *     - `index`: The index used to group related summary parts during streaming
 *
 * @returns An OpenAI Responses API ResponseReasoningItem with:
 *   - All properties from the input reasoning object
 *   - `summary`: Consolidated array of summary objects with:
 *     - `text`: Combined text from all parts with the same index
 *     - `type`: The summary type
 *     - No `index` field (removed after consolidation)
 *
 * @example
 * ```typescript
 * // Input: Reasoning summary with multiple parts at the same index
 * const reasoning = {
 *   id: "reasoning_123",
 *   type: "reasoning",
 *   summary: [
 *     { text: "First ", type: "summary_text", index: 0 },
 *     { text: "part", type: "summary_text", index: 0 },
 *     { text: "Second part", type: "summary_text", index: 1 }
 *   ]
 * };
 *
 * const result = convertReasoningSummaryToResponsesReasoningItem(reasoning);
 * // Returns:
 * // {
 * //   id: "reasoning_123",
 * //   type: "reasoning",
 * //   summary: [
 * //     { text: "First part", type: "summary_text" },
 * //     { text: "Second part", type: "summary_text" }
 * //   ]
 * // }
 * ```
 *
 * @remarks
 * - This converter is primarily used when reconstructing complete reasoning items from
 *   streaming chunks, where summary parts may arrive incrementally with index markers
 * - Summary parts with the same index are concatenated in the order they appear
 * - If the reasoning summary contains only one part, no reduction is performed
 * - The index field is used internally during streaming to track which summary parts
 *   belong together, but is removed from the final output as it's not part of the
 *   OpenAI Responses API schema
 * - This is the inverse operation of the streaming accumulation that happens in
 *   `convertResponsesDeltaToChatGenerationChunk`
 */
export const convertReasoningSummaryToResponsesReasoningItem: Converter<
  ChatOpenAIReasoningSummary,
  OpenAIClient.Responses.ResponseReasoningItem
> = (reasoning) => {
  // combine summary parts that have the same index and then remove the indexes
  const summary = (
    reasoning.summary.length > 1
      ? reasoning.summary.reduce(
          (acc, curr) => {
            const last = acc[acc.length - 1];

            if (last!.index === curr.index) {
              last!.text += curr.text;
            } else {
              acc.push(curr);
            }
            return acc;
          },
          [{ ...reasoning.summary[0] }]
        )
      : reasoning.summary
  ).map((s) =>
    Object.fromEntries(Object.entries(s).filter(([k]) => k !== "index"))
  ) as OpenAIClient.Responses.ResponseReasoningItem.Summary[];

  return {
    ...reasoning,
    summary,
  } as OpenAIClient.Responses.ResponseReasoningItem;
};

/**
 * Converts OpenAI Responses API stream events to LangChain ChatGenerationChunk objects.
 *
 * This converter processes streaming events from OpenAI's Responses API and transforms them
 * into LangChain ChatGenerationChunk objects that can be used in streaming chat applications.
 * It handles various event types including text deltas, tool calls, reasoning, and metadata updates.
 *
 * @param event - A streaming event from OpenAI's Responses API
 *
 * @returns A ChatGenerationChunk containing:
 *   - `text`: Concatenated text content from all text parts in the event
 *   - `message`: An AIMessageChunk with:
 *     - `id`: Response ID (set on `response.created` / `response.completed`)
 *     - `content`: Array of content blocks (text with optional annotations)
 *     - `tool_call_chunks`: Incremental tool call data (name, args, id)
 *     - `usage_metadata`: Token usage information (only in completion events)
 *     - `additional_kwargs`: Extra data including:
 *       - `refusal`: Refusal text if the model refused to respond
 *       - `reasoning`: Reasoning output for reasoning models (id, type, summary)
 *       - `tool_outputs`: Results from built-in tools (web search, file search, etc.)
 *       - `parsed`: Parsed structured output when using json_schema format
 *       - Function call ID mappings for tracking
 *     - `response_metadata`: Metadata about the response (model, id, etc.)
 *   - `generationInfo`: Additional generation information (e.g., tool output status)
 *
 *   Returns `null` for events that don't produce meaningful chunks:
 *   - Partial image generation events (to avoid storing all partial images in history)
 *   - Unrecognized event types
 *
 * @example
 * ```typescript
 * const stream = await client.responses.create({
 *   model: "gpt-4",
 *   input: [{ type: "message", content: "Hello" }],
 *   stream: true
 * });
 *
 * for await (const event of stream) {
 *   const chunk = convertResponsesDeltaToChatGenerationChunk(event);
 *   if (chunk) {
 *     console.log(chunk.text); // Incremental text
 *     console.log(chunk.message.tool_call_chunks); // Tool call updates
 *   }
 * }
 * ```
 *
 * @remarks
 * - Text content is accumulated in an array with index tracking for proper ordering
 * - Tool call chunks include incremental arguments that need to be concatenated by the consumer
 * - Reasoning summaries are built incrementally across multiple events
 * - Function call IDs are tracked in `additional_kwargs` to map call_id to item id
 * - The `text` field is provided for legacy compatibility with `onLLMNewToken` callbacks
 * - Usage metadata is only available in `response.completed` events
 * - Partial images are intentionally ignored to prevent memory bloat in conversation history
 */
export const convertResponsesDeltaToChatGenerationChunk: Converter<
  OpenAIClient.Responses.ResponseStreamEvent,
  ChatGenerationChunk | null
> = (event) => {
  const content: ContentBlock[] = [];
  let generationInfo: Record<string, unknown> = {};
  let usage_metadata: UsageMetadata | undefined;
  const tool_call_chunks: ToolCallChunk[] = [];
  const response_metadata: Record<string, unknown> = {
    model_provider: "openai",
  };
  const additional_kwargs: {
    [key: string]: unknown;
    reasoning?: Partial<ChatOpenAIReasoningSummary>;
    tool_outputs?: unknown[];
  } = {};
  let id: string | undefined;
  if (event.type === "response.output_text.delta") {
    content.push({
      type: "text",
      text: event.delta,
      index: event.content_index,
    } satisfies ContentBlock.Text);
  } else if (event.type === "response.output_text.annotation.added") {
    content.push({
      type: "text",
      text: "",
      annotations: [
        convertOpenAIAnnotationToLangChain(
          event.annotation as OpenAIAnnotation
        ),
      ],
      index: event.content_index,
    } satisfies ContentBlock.Text);
  } else if (
    event.type === "response.output_item.added" &&
    event.item.type === "message"
  ) {
    const phase = "phase" in event.item ? event.item.phase : undefined;
    if (phase) {
      content.push({
        type: "text",
        text: "",
        phase,
        index: 0,
      } as ContentBlock.Text);
    }
  } else if (
    event.type === "response.output_item.added" &&
    event.item.type === "function_call"
  ) {
    tool_call_chunks.push({
      type: "tool_call_chunk",
      name: event.item.name,
      args: event.item.arguments,
      id: event.item.call_id,
      index: event.output_index,
    });

    additional_kwargs[_FUNCTION_CALL_IDS_MAP_KEY] = {
      [event.item.call_id]: event.item.id,
    };
  } else if (
    event.type === "response.output_item.added" &&
    event.item.type === "custom_tool_call"
  ) {
    tool_call_chunks.push({
      type: "tool_call_chunk",
      isCustomTool: true,
      name: event.item.name,
      args: event.item.input,
      id: event.item.call_id,
      index: event.output_index,
    } satisfies OpenAICustomToolCallChunk);

    additional_kwargs[_CUSTOM_TOOL_CALL_IDS_MAP_KEY] = {
      [event.item.call_id]: event.item.id,
    };
  } else if (
    event.type === "response.output_item.done" &&
    event.item.type === "reasoning" &&
    event.item.encrypted_content
  ) {
    // Encrypted reasoning content is only complete on the done event. Emit it
    // separately so it merges with the id and summary from output_item.added.
    additional_kwargs.reasoning = {
      encrypted_content: event.item.encrypted_content,
    };
  } else if (
    event.type === "response.output_item.done" &&
    event.item.type === "computer_call"
  ) {
    // Handle computer_call as a tool call so ToolNode can process it
    tool_call_chunks.push({
      type: "tool_call_chunk",
      name: "computer_use",
      args: JSON.stringify({ action: event.item.action }),
      id: event.item.call_id,
      index: event.output_index,
    });
    // Also store the raw item for additional context (pending_safety_checks, etc.)
    additional_kwargs.tool_outputs = [event.item];
  } else if (
    event.type === "response.output_item.done" &&
    event.item.type === "image_generation_call"
  ) {
    // Add image as proper content block if result is available
    if (event.item.result) {
      content.push({
        type: "image",
        mimeType: "image/png",
        data: event.item.result,
        id: event.item.id,
        metadata: {
          status: event.item.status,
        },
      } satisfies ContentBlock.Multimodal.Image);
    }
    // Also store in tool_outputs for backwards compatibility and multi-turn editing (needs id)
    additional_kwargs.tool_outputs = [event.item];
  } else if (
    event.type === "response.output_item.done" &&
    [
      "web_search_call",
      "file_search_call",
      "code_interpreter_call",
      "shell_call",
      "local_shell_call",
      "mcp_call",
      "mcp_list_tools",
      "mcp_approval_request",
      "custom_tool_call",
      "tool_search_call",
      "tool_search_output",
      ...PERSISTENT_REASONING_ITEM_TYPES,
    ].includes(event.item.type)
  ) {
    additional_kwargs.tool_outputs = [event.item];
  } else if (event.type === "response.created") {
    id = event.response.id;
    response_metadata.id = event.response.id;
  } else if (
    event.type === "response.completed" ||
    event.type === "response.incomplete"
  ) {
    id = event.response.id;
    const msg = convertResponsesMessageToAIMessage(event.response);
    response_metadata.model_name = event.response.model;

    usage_metadata = convertResponsesUsageToUsageMetadata(event.response.usage);

    if (event.response.text?.format?.type === "json_schema" && msg.text) {
      try {
        additional_kwargs.parsed ??= JSON.parse(msg.text);
      } catch {
        // Some models (observed with gpt-5-mini on service_tier: "auto")
        // intermittently emit trailing characters after a valid JSON object
        // in the Responses API path. Throw-on-parse kills the entire stream
        // even though msg.text is otherwise usable. Leave parsed undefined
        // and let the caller fall back to msg.text or retry. See #10894.
      }
    }
    for (const [key, value] of Object.entries(event.response)) {
      if (key === "id") continue;
      // Use the cleaned output from the converted message so that
      // SDK-only fields like parsed_arguments are not persisted.
      if (key === "output") {
        response_metadata[key] = msg.response_metadata.output;
      } else {
        response_metadata[key] = value;
      }
    }
    for (const key of ["finish_reason", "normalized_finish_reason"]) {
      if (msg.response_metadata[key] !== undefined) {
        response_metadata[key] = msg.response_metadata[key];
      }
    }
  } else if (
    event.type === "response.function_call_arguments.delta" ||
    event.type === "response.custom_tool_call_input.delta"
  ) {
    tool_call_chunks.push({
      type: "tool_call_chunk",
      args: event.delta,
      index: event.output_index,
      ...(event.type === "response.custom_tool_call_input.delta"
        ? { isCustomTool: true }
        : {}),
    });
  } else if (
    event.type === "response.web_search_call.in_progress" ||
    event.type === "response.web_search_call.searching" ||
    event.type === "response.web_search_call.completed" ||
    event.type === "response.file_search_call.in_progress" ||
    event.type === "response.file_search_call.searching" ||
    event.type === "response.file_search_call.completed" ||
    event.type === "response.image_generation_call.in_progress" ||
    event.type === "response.image_generation_call.generating" ||
    event.type === "response.image_generation_call.completed"
  ) {
    const [, type, status] = event.type.match(/^response\.(.*)\.([^.]+)$/) ?? [
      "",
      "",
      "",
    ];
    generationInfo = {
      tool_outputs: {
        id: event.item_id,
        type,
        status,
      },
    };
  } else if (event.type === "response.refusal.done") {
    additional_kwargs.refusal = event.refusal;
  } else if (
    event.type === "response.output_item.added" &&
    "item" in event &&
    event.item.type === "reasoning"
  ) {
    const summary: ChatOpenAIReasoningSummary["summary"] | undefined = event
      .item.summary
      ? event.item.summary.map((s, index) => ({
          ...s,
          index,
        }))
      : undefined;

    additional_kwargs.reasoning = {
      // We only capture ID in the first event or else the concatenated result of all chunks will
      // have an ID field that is repeated once per event. There is special handling for the `type`
      // field that prevents this, however.
      id: event.item.id,
      type: event.item.type,
      ...(summary ? { summary } : {}),
    };

    // Also elevate reasoning to content for UI rendering
    const reasoningText = event.item.summary
      ?.map((s) => s.text)
      .filter(Boolean)
      .join("");
    if (reasoningText) {
      content.push({
        type: "reasoning",
        reasoning: reasoningText,
      });
    }
  } else if (event.type === "response.reasoning_summary_part.added") {
    additional_kwargs.reasoning = {
      type: "reasoning",
      summary: [{ ...event.part, index: event.summary_index }],
    };

    // Also elevate reasoning to content for UI rendering
    if (event.part.text) {
      content.push({
        type: "reasoning",
        reasoning: event.part.text,
        index: event.summary_index,
      });
    }
  } else if (event.type === "response.reasoning_summary_text.delta") {
    additional_kwargs.reasoning = {
      type: "reasoning",
      summary: [
        {
          text: event.delta,
          type: "summary_text",
          index: event.summary_index,
        },
      ],
    };

    // Also elevate reasoning to content for UI rendering
    if (event.delta) {
      content.push({
        type: "reasoning",
        reasoning: event.delta,
        index: event.summary_index,
      });
    }
  } else if (event.type === "response.image_generation_call.partial_image") {
    // noop/fixme: retaining partial images in a message chunk means that _all_
    // partial images get kept in history, so we don't do anything here.
    return null;
  } else {
    return null;
  }

  return new ChatGenerationChunk({
    // Legacy reasons, `onLLMNewToken` should pulls this out
    text: content.map((part) => part.text).join(""),
    message: new AIMessageChunk({
      id,
      content,
      tool_call_chunks,
      usage_metadata,
      additional_kwargs,
      response_metadata,
    }),
    generationInfo,
  });
};

function resolveImageItem(
  block: ContentBlock.Multimodal.Image
): OpenAIClient.Responses.ResponseInputImage | undefined {
  const detail = iife(() => {
    const raw = block.metadata?.detail;
    if (raw === "low" || raw === "high" || raw === "auto") {
      return raw;
    }
    return "auto";
  });
  if (block.fileId) {
    return {
      type: "input_image",
      detail,
      file_id: block.fileId,
    };
  }
  if (block.url) {
    return {
      type: "input_image",
      detail,
      image_url: block.url,
    };
  }
  if (block.data) {
    const base64Data =
      typeof block.data === "string"
        ? block.data
        : Buffer.from(block.data).toString("base64");
    const mimeType = block.mimeType ?? "image/png";
    return {
      type: "input_image",
      detail,
      image_url: `data:${mimeType};base64,${base64Data}`,
    };
  }
  return undefined;
}

type ToolOutputItem =
  OpenAIClient.Responses.ResponseFunctionCallOutputItemList[number];

/** Converts tool content with images into a native `function_call_output` list. */
function convertToolContentToResponsesOutput(
  message: ToolMessage
): OpenAIClient.Responses.ResponseFunctionCallOutputItemList | undefined {
  if (!Array.isArray(message.content)) {
    return undefined;
  }
  const blocks = message.contentBlocks;
  if (!blocks.some((block) => block.type === "image")) {
    return undefined;
  }
  return blocks.map((block): ToolOutputItem => {
    if (block.type === "text") {
      return { type: "input_text", text: block.text };
    }
    if (block.type === "image") {
      const image = resolveImageItem(block);
      if (image) return image;
    }
    return { type: "input_text", text: JSON.stringify(block) };
  });
}

/**
 * Converts a single LangChain BaseMessage to OpenAI Responses API input format.
 *
 * This converter transforms a LangChain message into one or more ResponseInputItem objects
 * that can be used with OpenAI's Responses API. It handles complex message structures including
 * tool calls, reasoning blocks, multimodal content, and various content block types.
 *
 * @param message - The LangChain BaseMessage to convert. Can be any message type including
 *   HumanMessage, AIMessage, SystemMessage, ToolMessage, etc.
 *
 * @returns An array of ResponseInputItem objects.
 *
 * @example
 * Basic text message conversion:
 * ```typescript
 * const message = new HumanMessage("Hello, how are you?");
 * const items = convertStandardContentMessageToResponsesInput(message);
 * // Returns: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Hello, how are you?" }] }]
 * ```
 *
 * @example
 * AI message with tool calls:
 * ```typescript
 * const message = new AIMessage({
 *   content: "I'll check the weather for you.",
 *   tool_calls: [{
 *     id: "call_123",
 *     name: "get_weather",
 *     args: { location: "San Francisco" }
 *   }]
 * });
 * const items = convertStandardContentMessageToResponsesInput(message);
 * // Returns:
 * // [
 * //   { type: "message", role: "assistant", content: [{ type: "input_text", text: "I'll check the weather for you." }] },
 * //   { type: "function_call", call_id: "call_123", name: "get_weather", arguments: '{"location":"San Francisco"}' }
 * // ]
 * ```
 */
export const convertStandardContentMessageToResponsesInput: Converter<
  BaseMessage,
  OpenAIClient.Responses.ResponseInputItem[]
> = (message) => {
  assertAdditionalToolsPlacement(message, "responses");
  const isResponsesMessage =
    AIMessage.isInstance(message) &&
    message.response_metadata?.model_provider === "openai";

  function* iterateItems(): Generator<OpenAIClient.Responses.ResponseInputItem> {
    const messageRole = iife(() => {
      try {
        const role = messageToOpenAIRole(message);
        if (
          role === "system" ||
          role === "developer" ||
          role === "assistant" ||
          role === "user"
        ) {
          return role;
        }
        return "assistant";
      } catch {
        return "assistant";
      }
    });

    // Text parts must match the message role: assistant content uses
    // `output_text` (the Responses API rejects `input_text` for assistant
    // messages), every other role uses `input_text`.
    const withBreakpoint = <T extends object>(
      block: Record<string, unknown>,
      part: T
    ): T =>
      messageRole === "assistant"
        ? part
        : applyPromptCacheBreakpoint(block, part);

    const makeTextPart = (
      text: string
    ): ResponseInputMessageContentList[number] =>
      (messageRole === "assistant"
        ? { type: "output_text", text, annotations: [] }
        : {
            type: "input_text",
            text,
          }) as unknown as ResponseInputMessageContentList[number];

    let currentMessage: OpenAIClient.Responses.EasyInputMessage | undefined =
      undefined;

    const functionCallIdsWithBlocks = new Set<string>();
    const serverFunctionCallIdsWithBlocks = new Set<string>();

    const pendingFunctionChunks = new Map<
      string,
      { name?: string; args: string[] }
    >();
    const pendingServerFunctionChunks = new Map<
      string,
      { name?: string; args: string[] }
    >();

    function* flushMessage() {
      if (!currentMessage) return;
      const content = currentMessage.content;
      if (
        (typeof content === "string" && content.length > 0) ||
        (Array.isArray(content) && content.length > 0)
      ) {
        yield currentMessage;
      }
      currentMessage = undefined;
    }

    const pushMessageContent = (
      content: OpenAIClient.Responses.ResponseInputMessageContentList,
      phase?: OpenAIClient.Responses.EasyInputMessage["phase"]
    ) => {
      if (!currentMessage) {
        currentMessage = {
          type: "message",
          role: messageRole,
          content: [],
          ...(phase ? { phase } : {}),
        };
      }
      if (typeof currentMessage.content === "string") {
        currentMessage.content =
          currentMessage.content.length > 0
            ? [makeTextPart(currentMessage.content), ...content]
            : [...content];
      } else {
        currentMessage.content.push(...content);
      }
    };

    const toJsonString = (value: unknown) => {
      if (typeof value === "string") {
        return value;
      }
      try {
        return JSON.stringify(value ?? {});
      } catch {
        return "{}";
      }
    };

    const resolveFileItem = (
      block: ContentBlock.Multimodal.File | ContentBlock.Multimodal.Video
    ): OpenAIClient.Responses.ResponseInputFile | undefined => {
      if (block.fileId) {
        const filename = getFilenameFromMetadata(block);
        return {
          type: "input_file",
          file_id: block.fileId,
          ...(filename ? { filename } : {}),
        };
      }
      if (block.url) {
        const filename = getFilenameFromMetadata(block);
        return {
          ...(filename ? { filename } : {}),
          type: "input_file",
          file_url: block.url,
        };
      }
      if (block.data) {
        const filename = getRequiredFilenameFromMetadata(block);
        const encoded =
          typeof block.data === "string"
            ? block.data
            : Buffer.from(block.data).toString("base64");
        const mimeType = block.mimeType ?? "application/octet-stream";
        return {
          type: "input_file",
          file_data: `data:${mimeType};base64,${encoded}`,
          filename,
        };
      }
      return undefined;
    };

    const convertReasoningBlock = (
      block: ContentBlock.Reasoning
    ): OpenAIClient.Responses.ResponseReasoningItem => {
      const summaryEntries = iife(() => {
        if (Array.isArray(block.summary)) {
          const candidate = block.summary;
          const mapped =
            candidate
              ?.map((item) => item?.text)
              .filter((text): text is string => typeof text === "string") ?? [];
          if (mapped.length > 0) {
            return mapped;
          }
        }
        return block.reasoning ? [block.reasoning] : [];
      });

      const summary =
        summaryEntries.length > 0
          ? summaryEntries.map((text) => ({
              type: "summary_text" as const,
              text,
            }))
          : [{ type: "summary_text" as const, text: "" }];

      // Only include `id` when we actually have one. Reasoning blocks
      // reassembled from streaming chunks (e.g. via `streamEvents`) never
      // carry an id, since OpenAI's streaming protocol omits it. Emitting
      // `id: ""` makes the Responses API reject the turn with
      // `400 Invalid 'input[n].id': ''`, so we omit the field instead — the
      // same way the legacy reconstruction path leaves a missing id off.
      // Reasoning input items only carry `summary` — the Responses API rejects
      // a populated `content` array on input (`400 Invalid 'input[n].content':
      // array too long. Expected an array with maximum length 0`). The reasoning
      // text is already represented in `summary`, so we do not forward `content`.
      //
      // `encrypted_content` is required to replay this item under Zero Data
      // Retention, so forward it when the block carries one.
      const encryptedContent = (block as { encrypted_content?: unknown })
        .encrypted_content;
      return {
        type: "reasoning",
        ...(block.id ? { id: block.id } : {}),
        summary,
        ...(typeof encryptedContent === "string"
          ? { encrypted_content: encryptedContent }
          : {}),
      } as OpenAIClient.Responses.ResponseReasoningItem;
    };

    const convertFunctionCall = (
      block: ContentBlock.Tools.ToolCall | ContentBlock.Tools.ServerToolCall
    ): OpenAIClient.Responses.ResponseFunctionToolCall => ({
      type: "function_call",
      name: block.name ?? "",
      call_id: block.id ?? "",
      arguments: toJsonString(block.args),
    });

    const convertFunctionCallOutput = (
      block: ContentBlock.Tools.ServerToolCallResult
    ): OpenAIClient.Responses.ResponseInputItem.FunctionCallOutput => {
      const output = toJsonString(block.output);
      const status =
        block.status === "success"
          ? "completed"
          : block.status === "error"
            ? "incomplete"
            : undefined;
      return {
        type: "function_call_output",
        call_id: block.toolCallId ?? "",
        output,
        ...(status ? { status } : {}),
      };
    };

    // Built-in (server) tool calls are replayed as their native items, never
    // as `function_call`s to a function tool that doesn't exist. Prefer the
    // raw item from `response_metadata.output`, which is lossless; otherwise
    // rebuild it from the call and its result blocks (like Python's
    // `_consolidate_calls`).
    const rawOutputItems = new Map<string, Record<string, unknown>>();
    const rawOutput = (
      message.response_metadata as { output?: unknown } | undefined
    )?.output;
    if (isResponsesMessage && Array.isArray(rawOutput)) {
      for (const item of rawOutput) {
        if (typeof item?.id === "string") rawOutputItems.set(item.id, item);
      }
    }
    const serverToolResults = new Map<
      string,
      ContentBlock.Tools.ServerToolCallResult[]
    >();
    const replayedServerToolCallIds = new Set<string>();

    const convertBuiltInToolCall = (
      block: ContentBlock.Tools.ServerToolCall
    ): Record<string, unknown> | undefined => {
      const id = block.id ?? "";
      const raw = rawOutputItems.get(id);
      if (raw && raw.type !== "function_call") return raw;
      const results = serverToolResults.get(id) ?? [];
      const result = results[0];
      const args = (block.args ?? {}) as Record<string, unknown>;
      const status = result?.status === "error" ? "failed" : "completed";
      if (block.name === "web_search") {
        // OpenAI rejects `sources` on replayed web_search_call actions.
        const { sources: _sources, ...action } = (result?.output?.action ?? {
          type: "search",
          ...args,
        }) as Record<string, unknown>;
        return {
          type: "web_search_call",
          id,
          status,
          action,
        };
      }
      if (block.name === "file_search") {
        return {
          type: "file_search_call",
          id,
          status,
          queries: Array.isArray(args.queries) ? args.queries : [],
          results: result?.output?.results ?? null,
        };
      }
      if (block.name === "tool_search") {
        return {
          type: "tool_search_call",
          id,
          arguments: args,
          ...(block.extras as Record<string, unknown> | undefined),
        };
      }
      return undefined;
    };

    // Hoisted items are emitted ahead of the message rather than at their
    // position within it, matching the non-v1 branch, so a message produces the
    // same input however its content was written. Assistant content is replayed
    // model output and is never hoisted.
    const contentBlocks: ContentBlock.Standard[] = [];
    for (const block of message.contentBlocks) {
      const hoisted =
        messageRole === "assistant" ? undefined : toHoistedInputItem(block);
      if (hoisted) {
        yield hoisted;
      } else {
        contentBlocks.push(block);
      }
    }

    for (const block of contentBlocks) {
      if (block.type === "server_tool_call_result" && block.toolCallId) {
        const results = serverToolResults.get(block.toolCallId) ?? [];
        results.push(block);
        serverToolResults.set(block.toolCallId, results);
      }
    }

    for (const block of contentBlocks) {
      if (block.type === "text") {
        const phase = iife(() => {
          if (
            !(
              "extras" in block &&
              typeof block.extras === "object" &&
              block.extras !== null &&
              "phase" in block.extras
            )
          )
            return undefined;
          return block.extras
            .phase as OpenAIClient.Responses.EasyInputMessage["phase"];
        });
        pushMessageContent(
          [withBreakpoint(block, makeTextPart(block.text))],
          phase
        );
      } else if (block.type === "refusal") {
        // Only assistant messages accept refusal parts.
        if (messageRole === "assistant") {
          pushMessageContent([
            {
              type: "refusal",
              refusal: block.refusal,
            } as unknown as ResponseInputMessageContentList[number],
          ]);
        }
      } else if (block.type === "invalid_tool_call") {
        // no-op
      } else if (block.type === "reasoning") {
        yield* flushMessage();
        yield convertReasoningBlock(
          block as ContentBlock.Standard & { type: "reasoning" }
        );
      } else if (block.type === "tool_call") {
        yield* flushMessage();
        const id = block.id ?? "";
        if (id) {
          functionCallIdsWithBlocks.add(id);
          pendingFunctionChunks.delete(id);
        }
        yield convertFunctionCall(
          block as ContentBlock.Standard & { type: "tool_call" }
        );
      } else if (block.type === "tool_call_chunk") {
        if (block.id) {
          const existing = pendingFunctionChunks.get(block.id) ?? {
            name: block.name,
            args: [],
          };
          if (block.name) existing.name = block.name;
          if (block.args) existing.args.push(block.args);
          pendingFunctionChunks.set(block.id, existing);
        }
      } else if (block.type === "server_tool_call") {
        yield* flushMessage();
        const id = block.id ?? "";
        if (id) {
          serverFunctionCallIdsWithBlocks.add(id);
          pendingServerFunctionChunks.delete(id);
        }
        const builtIn = convertBuiltInToolCall(block);
        if (builtIn) {
          replayedServerToolCallIds.add(id);
          yield builtIn as unknown as ResponsesInputItem;
        } else {
          yield convertFunctionCall(block);
        }
      } else if (block.type === "server_tool_call_chunk") {
        if (block.id) {
          const existing = pendingServerFunctionChunks.get(block.id) ?? {
            name: block.name,
            args: [],
          };
          if (block.name) existing.name = block.name;
          if (block.args) existing.args.push(block.args);
          pendingServerFunctionChunks.set(block.id, existing);
        }
      } else if (block.type === "server_tool_call_result") {
        const extras = (block.extras ?? {}) as Record<string, unknown>;
        if (extras.name === "tool_search") {
          yield* flushMessage();
          const { name: _name, ...rest } = extras;
          yield (rawOutputItems.get(block.toolCallId) ?? {
            type: "tool_search_output",
            id: block.toolCallId,
            status: block.status === "error" ? "failed" : "completed",
            tools: block.output?.tools ?? [],
            ...rest,
          }) as unknown as ResponsesInputItem;
        } else if (!replayedServerToolCallIds.has(block.toolCallId)) {
          yield* flushMessage();
          yield convertFunctionCallOutput(block);
        }
      } else if (block.type === "audio") {
        // no-op
      } else if (block.type === "file") {
        const fileItem = resolveFileItem(block);
        if (fileItem) {
          pushMessageContent([withBreakpoint(block, fileItem)]);
        }
      } else if (block.type === "image") {
        const imageItem = resolveImageItem(block);
        if (imageItem) {
          pushMessageContent([withBreakpoint(block, imageItem)]);
        }
      } else if (block.type === "video") {
        const videoItem = resolveFileItem(block);
        if (videoItem) {
          pushMessageContent([withBreakpoint(block, videoItem)]);
        }
      } else if (block.type === "text-plain") {
        if (block.text) {
          pushMessageContent([withBreakpoint(block, makeTextPart(block.text))]);
        }
      } else if (block.type === "non_standard" && isResponsesMessage) {
        yield* flushMessage();
        yield block.value as ResponsesInputItem;
      }
      // Consider warning about the dropped block once we have a proper logging solution
    }
    yield* flushMessage();

    for (const [id, chunk] of pendingFunctionChunks) {
      if (!id || functionCallIdsWithBlocks.has(id)) continue;
      const args = chunk.args.join("");
      if (!chunk.name && !args) continue;
      yield {
        type: "function_call",
        call_id: id,
        name: chunk.name ?? "",
        arguments: args,
      };
    }

    for (const [id, chunk] of pendingServerFunctionChunks) {
      if (!id || serverFunctionCallIdsWithBlocks.has(id)) continue;
      const args = chunk.args.join("");
      if (!chunk.name && !args) continue;
      yield {
        type: "function_call",
        call_id: id,
        name: chunk.name ?? "",
        arguments: args,
      };
    }
  }
  return Array.from(iterateItems());
};

/**
 * - MCP (Model Context Protocol) approval responses
 * - Zero Data Retention (ZDR) mode handling
 *
 * @param params - Conversion parameters
 * @param params.messages - Array of LangChain BaseMessages to convert
 * @param params.zdrEnabled - Whether Zero Data Retention mode is enabled. When true, certain
 *   metadata like message IDs and function call IDs are omitted from the output
 * @param params.model - The model name being used. Used to determine if special role mapping
 *   is needed (e.g., "system" -> "developer" for reasoning models)
 *
 * @returns Array of ResponsesInputItem objects formatted for the OpenAI Responses API
 *
 * @throws {Error} When a function message is encountered (not supported)
 * @throws {Error} When computer call output format is invalid
 *
 * @example
 * ```typescript
 * const messages = [
 *   new HumanMessage("Hello"),
 *   new AIMessage({ content: "Hi there!", tool_calls: [...] })
 * ];
 *
 * const input = convertMessagesToResponsesInput({
 *   messages,
 *   zdrEnabled: false,
 *   model: "gpt-4"
 * });
 * ```
 */
export const convertMessagesToResponsesInput: Converter<
  { messages: BaseMessage[]; zdrEnabled: boolean; model: string },
  ResponsesInputItem[]
> = ({ messages, zdrEnabled, model }) => {
  return messages.flatMap(
    (lcMsg): ResponsesInputItem | ResponsesInputItem[] => {
      const responseMetadata = lcMsg.response_metadata as
        | Record<string, unknown>
        | undefined;
      if (responseMetadata?.output_version === "v1") {
        const items = convertStandardContentMessageToResponsesInput(lcMsg);
        // Same rule as the legacy branch below: with ZDR, reasoning items
        // aren't stored, so only replay ones that carry encrypted_content.
        return zdrEnabled
          ? items.filter(
              (item) => item.type !== "reasoning" || !!item.encrypted_content
            )
          : items;
      }
      assertAdditionalToolsPlacement(lcMsg, "responses");

      const additional_kwargs =
        lcMsg.additional_kwargs as BaseMessageFields["additional_kwargs"] & {
          [_FUNCTION_CALL_IDS_MAP_KEY]?: Record<string, string>;
          reasoning?: OpenAIClient.Responses.ResponseReasoningItem;
          type?: string;
          refusal?: string;
        };

      let role = messageToOpenAIRole(lcMsg);
      if (role === "system" && isReasoningModel(model)) role = "developer";

      if (role === "function") {
        throw new Error("Function messages are not supported in Responses API");
      }

      if (role === "tool") {
        const toolMessage = lcMsg as ToolMessage;

        // Handle computer call output
        if (additional_kwargs?.type === "computer_call_output") {
          const output = (() => {
            if (typeof toolMessage.content === "string") {
              return {
                type: "input_image" as const,
                image_url: toolMessage.content,
              };
            }

            if (Array.isArray(toolMessage.content)) {
              /**
               * Check for input_image type first (computer-use-preview format)
               */
              const inputImage = toolMessage.content.find(
                (i) => i.type === "input_image"
              ) as { type: "input_image"; image_url: string } | undefined;

              if (inputImage) return inputImage;

              /**
               * Check for computer_screenshot type (legacy format)
               */
              const oaiScreenshot = toolMessage.content.find(
                (i) => i.type === "computer_screenshot"
              ) as
                | { type: "computer_screenshot"; image_url: string }
                | undefined;

              if (oaiScreenshot) return oaiScreenshot;

              /**
               * Convert image_url content block to input_image format
               */
              const lcImage = toolMessage.content.find(
                (i) => i.type === "image_url"
              ) as MessageContentImageUrl;

              if (lcImage) {
                return {
                  type: "input_image" as const,
                  image_url:
                    typeof lcImage.image_url === "string"
                      ? lcImage.image_url
                      : lcImage.image_url.url,
                };
              }
            }

            throw new Error("Invalid computer call output");
          })();

          /**
           * Cast needed because OpenAI SDK types don't yet include input_image
           * for computer-use-preview model output format
           */
          return {
            type: "computer_call_output",
            output,
            call_id: toolMessage.tool_call_id,
          } as ResponsesInputItem;
        }

        // Handle custom tool output
        if (toolMessage.additional_kwargs?.customTool) {
          return {
            type: "custom_tool_call_output",
            call_id: toolMessage.tool_call_id,
            output: toolMessage.content as string,
          };
        }

        // Check if content contains provider-native OpenAI content blocks
        // that should be passed through without stringification
        const isProviderNativeContent =
          Array.isArray(toolMessage.content) &&
          toolMessage.content.every(
            (item) =>
              typeof item === "object" &&
              item !== null &&
              "type" in item &&
              (item.type === "input_file" ||
                item.type === "input_image" ||
                item.type === "input_text")
          );

        const attachmentOutput = isProviderNativeContent
          ? undefined
          : convertToolContentToResponsesOutput(toolMessage);

        return {
          type: "function_call_output",
          call_id: toolMessage.tool_call_id,
          id: toolMessage.id?.startsWith("fc_") ? toolMessage.id : undefined,
          output: isProviderNativeContent
            ? (toolMessage.content as OpenAIClient.Responses.ResponseFunctionCallOutputItemList)
            : (attachmentOutput ??
              (typeof toolMessage.content !== "string"
                ? JSON.stringify(toolMessage.content)
                : toolMessage.content)),
        };
      }

      if (role === "assistant") {
        // If we have the original response items, reuse their canonical order.
        // This is especially important under ZDR, where independently rebuilding
        // reasoning and tool-call items loses multiple reasoning payloads and
        // their interleaving.
        if (
          responseMetadata?.output != null &&
          Array.isArray(responseMetadata.output) &&
          responseMetadata.output.length > 0 &&
          responseMetadata.output.every(
            (item) =>
              typeof item === "object" &&
              item != null &&
              "type" in item &&
              typeof item.type === "string"
          )
        ) {
          const output = responseMetadata.output as ResponseInputItemLike[];
          return zdrEnabled
            ? toStatelessResponseInputItems(output)
            : (output as ResponsesInputItem[]);
        }

        // otherwise, try to reconstruct the response from what we have

        const input: ResponsesInputItem[] = [];

        // reasoning items
        const reasoning = additional_kwargs?.reasoning;
        const hasEncryptedContent = !!reasoning?.encrypted_content;
        /**
         * With ZDR enabled, OpenAI returns encrypted reasoning content for stateless
         * replay, so only send reasoning items when that payload is available.
         * With ZDR disabled, include reasoning item IDs so OpenAI can reference
         * the stored items.
         */
        if (reasoning && (!zdrEnabled || hasEncryptedContent)) {
          const reasoningItem =
            convertReasoningSummaryToResponsesReasoningItem(reasoning);
          input.push(reasoningItem);
        }

        const toolOutputs = (
          (responseMetadata?.output as Array<ResponsesInputItem>)?.length
            ? responseMetadata?.output
            : additional_kwargs.tool_outputs
        ) as Array<ResponsesInputItem> | undefined;

        input.push(
          ...(toolOutputs ?? []).filter((item) =>
            PERSISTENT_REASONING_ITEM_TYPES.includes(item.type ?? "")
          )
        );

        // ai content
        let { content } = lcMsg;
        const hasRefusalPart =
          Array.isArray(content) &&
          content.some(
            (item) =>
              typeof item === "object" &&
              item !== null &&
              item.type === "refusal"
          );
        if (additional_kwargs?.refusal && !hasRefusalPart) {
          if (typeof content === "string") {
            content = [{ type: "output_text", text: content, annotations: [] }];
          }
          content = [
            ...(content as ContentBlock[]),
            { type: "refusal", refusal: additional_kwargs.refusal },
          ];
        }

        if (typeof content === "string" || content.length > 0) {
          const messageItem: ResponsesInputItem = {
            type: "message",
            role: "assistant",
            ...(lcMsg.id && !zdrEnabled && lcMsg.id.startsWith("msg_")
              ? { id: lcMsg.id }
              : {}),
            content: iife(() => {
              if (typeof content === "string") {
                return content;
              }
              return content.flatMap((item) => {
                if (item.type === "text") {
                  const textItem = item as ContentBlock.Text;
                  return {
                    type: "output_text",
                    text: textItem.text,
                    annotations: (textItem.annotations ?? []).map(
                      convertLangChainAnnotationToOpenAI
                    ),
                  };
                }

                if (item.type === "refusal") {
                  return {
                    type: "refusal",
                    refusal:
                      typeof item.refusal === "string" ? item.refusal : "",
                  };
                }

                if (item.type === "output_text") {
                  return item;
                }

                return [];
              });
            }) as ResponseInputMessageContentList,
            phase: iife(() => {
              if (!Array.isArray(content)) {
                return undefined;
              }

              const phasedContent = content.find(
                (item): item is ContentBlock & { phase: string } =>
                  "phase" in item && typeof item.phase === "string"
              );
              return phasedContent?.phase as
                | OpenAIClient.Responses.EasyInputMessage["phase"]
                | undefined;
            }),
          };
          input.push(messageItem);
        }

        const functionCallIds = additional_kwargs?.[_FUNCTION_CALL_IDS_MAP_KEY];
        const customToolCallIds =
          additional_kwargs?.[_CUSTOM_TOOL_CALL_IDS_MAP_KEY];

        if (AIMessage.isInstance(lcMsg) && !!lcMsg.tool_calls?.length) {
          input.push(
            ...lcMsg.tool_calls.map((toolCall): ResponsesInputItem => {
              if (isCustomToolCall(toolCall, customToolCallIds)) {
                return {
                  type: "custom_tool_call",
                  id:
                    "call_id" in toolCall &&
                    typeof toolCall.call_id === "string"
                      ? toolCall.call_id
                      : (customToolCallIds?.[toolCall.id ?? ""] ?? ""),
                  call_id: toolCall.id ?? "",
                  input: toolCall.args.input,
                  name: toolCall.name,
                };
              }
              if (isComputerToolCall(toolCall)) {
                return {
                  type: "computer_call",
                  id: toolCall.call_id,
                  call_id: toolCall.id ?? "",
                  action: toolCall.args.action,
                } as ResponsesInputItem;
              }
              return {
                type: "function_call",
                name: toolCall.name,
                arguments: JSON.stringify(toolCall.args),
                call_id: toolCall.id!,
                ...(!zdrEnabled ? { id: functionCallIds?.[toolCall.id!] } : {}),
              };
            })
          );
        } else if (additional_kwargs?.tool_calls) {
          input.push(
            ...additional_kwargs.tool_calls.map(
              (toolCall): ResponsesInputItem => ({
                type: "function_call",
                name: toolCall.function.name,
                call_id: toolCall.id,
                arguments: toolCall.function.arguments,
                ...(!zdrEnabled ? { id: functionCallIds?.[toolCall.id] } : {}),
              })
            )
          );
        }

        const fallthroughCallTypes: ResponsesInputItem["type"][] = [
          "computer_call",
          "mcp_call",
          "code_interpreter_call",
          "image_generation_call",
          "shell_call",
          "local_shell_call",
        ];

        if (toolOutputs != null) {
          const fallthroughCalls = toolOutputs.filter((item) =>
            fallthroughCallTypes.includes(item.type)
          );
          if (fallthroughCalls.length > 0) input.push(...fallthroughCalls);
        }

        return input;
      }

      if (role === "user" || role === "system" || role === "developer") {
        if (typeof lcMsg.content === "string") {
          return { type: "message", role, content: lcMsg.content };
        }

        const messages: ResponsesInputItem[] = [];
        const content = (lcMsg.content as ContentBlock[]).flatMap((block) => {
          const hoisted = toHoistedInputItem(block);
          if (hoisted) {
            // Hoisted to a top-level item preceding the message.
            messages.push(hoisted);
            return [];
          }
          const item = unwrapNonStandard(block);
          if (isDataContentBlock(item)) {
            // The Responses API supports file URLs natively, but the Chat
            // Completions converter rejects URL file blocks. Convert standard
            // file blocks to the native `input_file` shape instead of routing
            // them through the completions converter.
            if (item.type === "file") {
              const filename = getFilenameFromMetadata(item);
              if (item.source_type === "url") {
                return applyPromptCacheBreakpoint(item, {
                  type: "input_file",
                  file_url: item.url,
                  ...(filename ? { filename } : {}),
                });
              }
              if (item.source_type === "id") {
                return applyPromptCacheBreakpoint(item, {
                  type: "input_file",
                  file_id: item.id,
                  ...(filename ? { filename } : {}),
                });
              }
              if (item.source_type === "base64") {
                const mimeType = item.mime_type ?? "";
                return applyPromptCacheBreakpoint(item, {
                  type: "input_file",
                  file_data: `data:${mimeType};base64,${item.data}`,
                  filename: getRequiredFilenameFromMetadata(item),
                });
              }
            }
            return applyPromptCacheBreakpoint(
              item,
              convertToProviderContentBlock(
                item,
                completionsApiContentBlockConverter
              )
            );
          }
          if (item.type === "text") {
            return applyPromptCacheBreakpoint(item, {
              type: "input_text",
              text: item.text,
            });
          }
          if (item.type === "image_url") {
            const imageUrl = iife(() => {
              if (typeof item.image_url === "string") {
                return item.image_url;
              } else if (
                typeof item.image_url === "object" &&
                item.image_url !== null &&
                "url" in item.image_url
              ) {
                return item.image_url.url;
              }
              return undefined;
            });
            const detail = iife(() => {
              if (typeof item.image_url === "string") {
                return "auto";
              } else if (
                typeof item.image_url === "object" &&
                item.image_url !== null &&
                "detail" in item.image_url
              ) {
                return item.image_url.detail;
              }
              return undefined;
            });
            return applyPromptCacheBreakpoint(item, {
              type: "input_image",
              image_url: imageUrl,
              detail,
            });
          }
          if (
            item.type === "input_text" ||
            item.type === "input_image" ||
            item.type === "input_file"
          ) {
            return item;
          }
          // Consider warning about the dropped block once we have a proper logging solution
          return [];
        });

        if (content.length > 0) {
          messages.push({
            type: "message",
            role,
            content: content as ResponseInputMessageContentList,
          });
        }
        return messages;
      }

      console.warn(
        `Unsupported role found when converting to OpenAI Responses API: ${role}`
      );
      return [];
    }
  );
};
