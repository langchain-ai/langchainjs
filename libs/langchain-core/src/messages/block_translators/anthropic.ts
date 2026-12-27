import type { StandardContentBlockTranslator } from "./index.js";
import type { ContentBlock } from "../content/index.js";
import type { AIMessageChunk, AIMessage } from "../ai.js";
import type { BaseMessage, BaseMessageChunk } from "../base.js";
import type { ToolCallChunk } from "../tool.js";
import {
  _isArray,
  _isContentBlock,
  _isNumber,
  _isObject,
  _isString,
  safeParseJson,
  iife,
} from "./utils.js";

function convertAnthropicAnnotation(
  citation: ContentBlock
): ContentBlock.Citation | undefined {
  if (
    citation.type === "char_location" &&
    _isString(citation.document_title) &&
    _isNumber(citation.start_char_index) &&
    _isNumber(citation.end_char_index) &&
    _isString(citation.cited_text)
  ) {
    const {
      document_title,
      start_char_index,
      end_char_index,
      cited_text,
      ...rest
    } = citation;
    return {
      ...rest,
      type: "citation",
      source: "char",
      title: document_title ?? undefined,
      startIndex: start_char_index,
      endIndex: end_char_index,
      citedText: cited_text,
    };
  }
  if (
    citation.type === "page_location" &&
    _isString(citation.document_title) &&
    _isNumber(citation.start_page_number) &&
    _isNumber(citation.end_page_number) &&
    _isString(citation.cited_text)
  ) {
    const {
      document_title,
      start_page_number,
      end_page_number,
      cited_text,
      ...rest
    } = citation;
    return {
      ...rest,
      type: "citation",
      source: "page",
      title: document_title ?? undefined,
      startIndex: start_page_number,
      endIndex: end_page_number,
      citedText: cited_text,
    };
  }
  if (
    citation.type === "content_block_location" &&
    _isString(citation.document_title) &&
    _isNumber(citation.start_block_index) &&
    _isNumber(citation.end_block_index) &&
    _isString(citation.cited_text)
  ) {
    const {
      document_title,
      start_block_index,
      end_block_index,
      cited_text,
      ...rest
    } = citation;
    return {
      ...rest,
      type: "citation",
      source: "block",
      title: document_title ?? undefined,
      startIndex: start_block_index,
      endIndex: end_block_index,
      citedText: cited_text,
    };
  }
  if (
    citation.type === "web_search_result_location" &&
    _isString(citation.url) &&
    _isString(citation.title) &&
    _isString(citation.encrypted_index) &&
    _isString(citation.cited_text)
  ) {
    const { url, title, encrypted_index, cited_text, ...rest } = citation;
    return {
      ...rest,
      type: "citation",
      source: "url",
      url,
      title,
      startIndex: Number(encrypted_index),
      endIndex: Number(encrypted_index),
      citedText: cited_text,
    };
  }
  if (
    citation.type === "search_result_location" &&
    _isString(citation.source) &&
    _isString(citation.title) &&
    _isNumber(citation.start_block_index) &&
    _isNumber(citation.end_block_index) &&
    _isString(citation.cited_text)
  ) {
    const {
      source,
      title,
      start_block_index,
      end_block_index,
      cited_text,
      ...rest
    } = citation;
    return {
      ...rest,
      type: "citation",
      source: "search",
      url: source,
      title: title ?? undefined,
      startIndex: start_block_index,
      endIndex: end_block_index,
      citedText: cited_text,
    };
  }
  return undefined;
}

/**
 * Converts an Anthropic content block to a standard V1 content block.
 *
 * This function handles the conversion of Anthropic-specific content blocks
 * (document and image blocks) to the standardized V1 format. It supports
 * various source types including base64 data, URLs, file IDs, and text data.
 *
 * @param block - The Anthropic content block to convert
 * @returns A standard V1 content block if conversion is successful, undefined otherwise
 *
 * @example
 * ```typescript
 * const anthropicBlock = {
 *   type: "image",
 *   source: {
 *     type: "base64",
 *     media_type: "image/png",
 *     data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=="
 *   }
 * };
 *
 * const standardBlock = convertToV1FromAnthropicContentBlock(anthropicBlock);
 * // Returns: { type: "image", mimeType: "image/png", data: "..." }
 * ```
 */
export function convertToV1FromAnthropicContentBlock(
  block: ContentBlock
): ContentBlock.Standard | undefined {
  if (
    _isContentBlock(block, "document") &&
    _isObject(block.source) &&
    "type" in block.source
  ) {
    if (
      block.source.type === "base64" &&
      _isString(block.source.media_type) &&
      _isString(block.source.data)
    ) {
      return {
        type: "file",
        mimeType: block.source.media_type,
        data: block.source.data,
      };
    } else if (block.source.type === "url" && _isString(block.source.url)) {
      return {
        type: "file",
        url: block.source.url,
      };
    } else if (
      block.source.type === "file" &&
      _isString(block.source.file_id)
    ) {
      return {
        type: "file",
        fileId: block.source.file_id,
      };
    } else if (block.source.type === "text" && _isString(block.source.data)) {
      return {
        type: "file",
        mimeType: String(block.source.media_type ?? "text/plain"),
        data: block.source.data,
      };
    }
  } else if (
    _isContentBlock(block, "image") &&
    _isObject(block.source) &&
    "type" in block.source
  ) {
    if (
      block.source.type === "base64" &&
      _isString(block.source.media_type) &&
      _isString(block.source.data)
    ) {
      return {
        type: "image",
        mimeType: block.source.media_type,
        data: block.source.data,
      };
    } else if (block.source.type === "url" && _isString(block.source.url)) {
      return {
        type: "image",
        url: block.source.url,
      };
    } else if (
      block.source.type === "file" &&
      _isString(block.source.file_id)
    ) {
      return {
        type: "image",
        fileId: block.source.file_id,
      };
    }
  }
  return undefined;
}

/**
 * Converts an array of content blocks from Anthropic format to v1 standard format.
 *
 * This function processes each content block in the input array, attempting to convert
 * Anthropic-specific block formats (like image blocks with source objects, document blocks, etc.)
 * to the standardized v1 content block format. If a block cannot be converted, it is
 * passed through as-is with a type assertion to ContentBlock.Standard.
 *
 * @param content - Array of content blocks in Anthropic format to be converted
 * @returns Array of content blocks in v1 standard format
 */
export function convertToV1FromAnthropicInput(
  content: Array<ContentBlock>
): Array<ContentBlock.Standard> {
  function* iterateContent(): Iterable<ContentBlock.Standard> {
    for (const block of content) {
      const stdBlock = convertToV1FromAnthropicContentBlock(block);
      if (stdBlock) {
        yield stdBlock;
      } else {
        yield block as ContentBlock.Standard;
      }
    }
  }
  return Array.from(iterateContent());
}

/**
 * Converts an Anthropic AI message to an array of v1 standard content blocks.
 *
 * This function processes an AI message containing Anthropic-specific content blocks
 * and converts them to the standardized v1 content block format.
 *
 * @param message - The AI message containing Anthropic-formatted content blocks
 * @returns Array of content blocks in v1 standard format
 *
 * @example
 * ```typescript
 * const message = new AIMessage([
 *   { type: "text", text: "Hello world" },
 *   { type: "thinking", text: "Let me think about this..." },
 *   { type: "tool_use", id: "123", name: "calculator", input: { a: 1, b: 2 } }
 * ]);
 *
 * const standardBlocks = convertToV1FromAnthropicMessage(message);
 * // Returns:
 * // [
 * //   { type: "text", text: "Hello world" },
 * //   { type: "reasoning", reasoning: "Let me think about this..." },
 * //   { type: "tool_call", id: "123", name: "calculator", args: { a: 1, b: 2 } }
 * // ]
 * ```
 */
export function convertToV1FromAnthropicMessage(
  message: AIMessage
): Array<ContentBlock.Standard> {
  let hasRefusal = false;
  // A concatenated chunk holds both the `tool_use` frame and the
  // `input_json_delta` frames that follow it, which describe one call.
  const toolCallIndexes = new Set<unknown>();
  function* iterateContent(): Iterable<ContentBlock.Standard> {
    const content =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content;
    for (const block of content) {
      // TextBlock
      if (_isContentBlock(block, "text") && _isString(block.text)) {
        const { text, citations, ...rest } = block;
        if (_isArray(citations) && citations.length) {
          const _citations = citations.reduce<ContentBlock.Citation[]>(
            (acc, item) => {
              const citation = convertAnthropicAnnotation(item as ContentBlock);
              if (citation) {
                return [...acc, citation];
              }
              return acc;
            },
            []
          );
          yield {
            ...rest,
            type: "text",
            text,
            annotations: _citations,
          };
          continue;
        } else {
          yield {
            ...rest,
            type: "text",
            text,
          };
          continue;
        }
      }
      // ThinkingBlock
      else if (
        _isContentBlock(block, "thinking") &&
        _isString(block.thinking)
      ) {
        const { thinking, signature, ...rest } = block;
        yield {
          ...rest,
          type: "reasoning",
          reasoning: thinking,
          signature,
        };
        continue;
      }
      // RedactedThinkingBlock
      else if (_isContentBlock(block, "redacted_thinking")) {
        yield { type: "non_standard", value: block };
        continue;
      }
      // ToolUseBlock
      else if (
        _isContentBlock(block, "tool_use") &&
        _isString(block.name) &&
        _isString(block.id)
      ) {
        // A streamed tool call arrives as a `tool_use` frame with an empty
        // `input`, then as `input_json_delta` frames. The arguments are on the
        // tool call chunk, so a chunk translates to a chunk as well.
        const streamedChunk = toolCallChunkFor(message, block.index);
        if (streamedChunk) {
          toolCallIndexes.add(block.index);
          yield {
            type: "tool_call_chunk",
            id: streamedChunk.id,
            name: streamedChunk.name,
            args: streamedChunk.args,
            index: streamedChunk.index,
          };
          continue;
        }
        yield {
          type: "tool_call",
          id: block.id,
          name: block.name,
          args: block.input,
        };
        continue;
      }
      // message chunks can have input_json_delta contents
      else if (_isContentBlock(block, "input_json_delta")) {
        if (toolCallIndexes.has(block.index)) {
          // Already emitted as the tool call chunk of its `tool_use` frame.
          continue;
        }
        if (_isAIMessageChunk(message) && message.tool_call_chunks?.length) {
          const tool_call_chunk = message.tool_call_chunks[0];
          yield {
            type: "tool_call_chunk",
            id: tool_call_chunk.id,
            name: tool_call_chunk.name,
            args: tool_call_chunk.args,
            index: tool_call_chunk.index,
          };
          continue;
        }
      }
      // ServerToolUseBlock
      else if (
        _isContentBlock(block, "server_tool_use") &&
        _isString(block.name) &&
        _isString(block.id)
      ) {
        const { name, id } = block;
        if (name === "web_search") {
          const query = iife(() => {
            if (typeof block.input === "string") {
              return block.input;
            } else if (_isObject(block.input) && _isString(block.input.query)) {
              return block.input.query;
            } else if (_isString(block.partial_json)) {
              const json = safeParseJson<{ query?: string }>(
                block.partial_json
              );
              if (json?.query) {
                return json.query;
              }
            }
            return "";
          });
          yield {
            id,
            type: "server_tool_call",
            name: "web_search",
            args: { query },
          };
          continue;
        } else if (block.name === "code_execution") {
          const code = iife(() => {
            if (typeof block.input === "string") {
              return block.input;
            } else if (_isObject(block.input) && _isString(block.input.code)) {
              return block.input.code;
            } else if (_isString(block.partial_json)) {
              const json = safeParseJson<{ code?: string }>(block.partial_json);
              if (json?.code) {
                return json.code;
              }
            }
            return "";
          });
          yield {
            id,
            type: "server_tool_call",
            name: "code_execution",
            args: { code },
          };
          continue;
        } else if (block.name === "web_fetch") {
          const url = iife(() => {
            if (_isObject(block.input) && _isString(block.input.url)) {
              return block.input.url;
            }
            // Streamed chunks merge the input JSON deltas into a string `input`.
            for (const raw of [block.input, block.partial_json]) {
              if (_isString(raw)) {
                const json = safeParseJson<{ url?: string }>(raw);
                if (json?.url) {
                  return json.url;
                }
              }
            }
            return "";
          });
          yield {
            id,
            type: "server_tool_call",
            name: "web_fetch",
            args: { url },
          };
          continue;
        }
      }
      // WebSearchToolResultBlock
      else if (
        _isContentBlock(block, "web_search_tool_result") &&
        _isString(block.tool_use_id) &&
        _isArray(block.content)
      ) {
        const { content, tool_use_id } = block;
        const urls = content.reduce<string[]>((acc, content) => {
          if (_isContentBlock(content, "web_search_result")) {
            return [...acc, content.url as string];
          }
          return acc;
        }, []);
        yield {
          type: "server_tool_call_result",
          name: "web_search",
          toolCallId: tool_use_id,
          status: "success",
          output: {
            urls,
          },
        };
        continue;
      }
      // WebSearchToolResultBlock with a WebSearchToolResultError
      else if (
        _isContentBlock(block, "web_search_tool_result") &&
        _isString(block.tool_use_id) &&
        _isContentBlock(block.content, "web_search_tool_result_error")
      ) {
        yield {
          type: "server_tool_call_result",
          name: "web_search",
          toolCallId: block.tool_use_id,
          status: "error",
          output: block.content,
        };
        continue;
      }
      // WebFetchToolResultBlock
      else if (
        _isContentBlock(block, "web_fetch_tool_result") &&
        _isString(block.tool_use_id) &&
        _isObject(block.content)
      ) {
        const isError = _isContentBlock(
          block.content,
          "web_fetch_tool_result_error"
        );
        yield {
          type: "server_tool_call_result",
          name: "web_fetch",
          toolCallId: block.tool_use_id,
          status: isError ? "error" : "success",
          output: block.content,
        };
        continue;
      }
      // CodeExecutionToolResultBlock
      else if (
        _isContentBlock(block, "code_execution_tool_result") &&
        _isString(block.tool_use_id) &&
        _isObject(block.content)
      ) {
        const isError = _isContentBlock(
          block.content,
          "code_execution_tool_result_error"
        );
        yield {
          type: "server_tool_call_result",
          name: "code_execution",
          toolCallId: block.tool_use_id,
          status: isError ? "error" : "success",
          output: block.content,
        };
        continue;
      }
      // MCPToolUseBlock
      else if (_isContentBlock(block, "mcp_tool_use")) {
        yield {
          id: block.id,
          type: "server_tool_call",
          name: "mcp_tool_use",
          args: block.input,
        };
        continue;
      }
      // MCPToolResultBlock
      else if (
        _isContentBlock(block, "mcp_tool_result") &&
        _isString(block.tool_use_id) &&
        _isObject(block.content)
      ) {
        yield {
          type: "server_tool_call_result",
          name: "mcp_tool_use",
          toolCallId: block.tool_use_id,
          status: block.is_error === true ? "error" : "success",
          output: block.content,
        };
        continue;
      }
      // ContainerUploadBlock
      else if (_isContentBlock(block, "container_upload")) {
        yield {
          type: "server_tool_call",
          name: "container_upload",
          args: block.input,
        };
        continue;
      }
      // SearchResultBlockParam
      else if (_isContentBlock(block, "search_result")) {
        yield { id: block.id, type: "non_standard", value: block };
        continue;
      }
      // ToolResultBlockParam
      else if (_isContentBlock(block, "tool_result")) {
        yield { id: block.id, type: "non_standard", value: block };
        continue;
      } else {
        // Anthropic has no refusal part; this is a stored standard block.
        if (_isContentBlock(block, "refusal") && _isString(block.refusal)) {
          hasRefusal = true;
          yield block as ContentBlock.Refusal;
          continue;
        }
        // For all other blocks, we try to convert them to a standard block
        const stdBlock = convertToV1FromAnthropicContentBlock(block);
        if (stdBlock) {
          yield stdBlock;
          continue;
        }
      }
      yield { type: "non_standard", value: block };
    }
    // Streamed chunks carry `message_delta` fields in `additional_kwargs`.
    const stopFields =
      message.response_metadata.stop_reason !== undefined
        ? message.response_metadata
        : message.additional_kwargs;
    if (!hasRefusal && stopFields.stop_reason === "refusal") {
      yield refusalFromStopDetails(stopFields.stop_details);
    }
  }
  return Array.from(iterateContent());
}

function refusalFromStopDetails(details: unknown): ContentBlock.Refusal {
  const stopDetails = _isObject(details) ? details : {};
  const explanation = stopDetails.explanation;
  const category = stopDetails.category;
  return {
    type: "refusal",
    refusal: _isString(explanation) ? explanation : "",
    ...(_isString(category) ? { extras: { category } } : {}),
  };
}

/**
 * The tool call chunk a streamed `tool_use` frame belongs to, if the message is
 * a chunk. Anthropic sends the frame before the arguments exist, so its `input`
 * is empty and the arguments only live on the tool call chunk.
 */
function toolCallChunkFor(
  message: AIMessage,
  index: unknown
): ToolCallChunk | undefined {
  if (!_isAIMessageChunk(message) || !message.tool_call_chunks?.length) {
    return undefined;
  }
  const chunks = message.tool_call_chunks;
  if (typeof index === "number") {
    const matched = chunks.find((candidate) => candidate.index === index);
    if (matched) {
      return matched;
    }
  }
  return chunks[0];
}

export const ChatAnthropicTranslator: StandardContentBlockTranslator = {
  translateContent: convertToV1FromAnthropicMessage,
  translateContentChunk: convertToV1FromAnthropicMessage,
};

function _isAIMessageChunk(message: unknown): message is AIMessageChunk {
  return (
    typeof (message as BaseMessage)?._getType === "function" &&
    typeof (message as BaseMessageChunk).concat === "function" &&
    (message as BaseMessageChunk)._getType() === "ai"
  );
}
