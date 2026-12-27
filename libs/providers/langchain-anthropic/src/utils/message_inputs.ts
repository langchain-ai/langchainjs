/**
 * This util file contains functions for converting LangChain messages to Anthropic messages.
 */
import type Anthropic from "@anthropic-ai/sdk";
import {
  type BaseMessage,
  HumanMessage,
  ToolMessage,
  MessageContentComplex,
  isDataContentBlock,
  convertToProviderContentBlock,
  parseBase64DataUrl,
  ContentBlock,
  AIMessage,
} from "@langchain/core/messages";
import { ToolCall } from "@langchain/core/messages/tool";
import {
  AnthropicMessageCreateParams,
  AnthropicTextBlockParam,
  AnthropicThinkingBlockParam,
  AnthropicRedactedThinkingBlockParam,
  AnthropicSearchResultBlockParam,
  AnthropicToolResponse,
  AnthropicContainerUploadBlockParam,
  AnthropicCompactionBlockParam,
} from "../types.js";
import {
  _isAnthropicImageBlockParam,
  _isAnthropicRedactedThinkingBlock,
  _isAnthropicSearchResultBlock,
  _isAnthropicThinkingBlock,
  _isAnthropicCompactionBlock,
  standardContentBlockConverter,
} from "./content.js";
import { _formatStandardContent } from "./standard.js";

function _formatImage(imageUrl: string) {
  const parsed = parseBase64DataUrl({ dataUrl: imageUrl });
  if (parsed) {
    return {
      type: "base64",
      media_type: parsed.mime_type,
      data: parsed.data,
    };
  }
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(imageUrl);
  } catch {
    throw new Error(
      [
        `Malformed image URL: ${JSON.stringify(
          imageUrl
        )}. Content blocks of type 'image_url' must be a valid http, https, or base64-encoded data URL.`,
        "Example: data:image/png;base64,/9j/4AAQSk...",
        "Example: https://example.com/image.jpg",
      ].join("\n\n")
    );
  }

  if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
    return {
      type: "url",
      url: imageUrl,
    };
  }

  throw new Error(
    [
      `Invalid image URL protocol: ${JSON.stringify(
        parsedUrl.protocol
      )}. Anthropic only supports images as http, https, or base64-encoded data URLs on 'image_url' content blocks.`,
      "Example: data:image/png;base64,/9j/4AAQSk...",
      "Example: https://example.com/image.jpg",
    ].join("\n\n")
  );
}

function _ensureMessageContents(messages: BaseMessage[]): BaseMessage[] {
  // Merge runs of human/tool messages into single human messages with content blocks.
  const updatedMsgs = [];
  for (const message of messages) {
    if (message._getType() === "tool") {
      if (typeof message.content === "string") {
        const previousMessage = updatedMsgs[updatedMsgs.length - 1];
        if (
          previousMessage?._getType() === "human" &&
          Array.isArray(previousMessage.content) &&
          "type" in previousMessage.content[0] &&
          previousMessage.content[0].type === "tool_result"
        ) {
          // If the previous message was a tool result, we merge this tool message into it.
          (previousMessage.content as MessageContentComplex[]).push({
            type: "tool_result",
            content: message.content,
            tool_use_id: (message as ToolMessage).tool_call_id,
          });
        } else {
          // If not, we create a new human message with the tool result.
          updatedMsgs.push(
            new HumanMessage({
              content: [
                {
                  type: "tool_result",
                  content: message.content,
                  tool_use_id: (message as ToolMessage).tool_call_id,
                },
              ],
            })
          );
        }
      } else {
        updatedMsgs.push(
          new HumanMessage({
            content: [
              {
                type: "tool_result",
                // rare case: message.content could be undefined
                ...(message.content != null
                  ? { content: _formatContent(message) }
                  : {}),
                tool_use_id: (message as ToolMessage).tool_call_id,
              },
            ],
          })
        );
      }
    } else {
      updatedMsgs.push(message);
    }
  }
  return updatedMsgs;
}

export function _convertLangChainToolCallToAnthropic(
  toolCall: ToolCall
): AnthropicToolResponse {
  if (toolCall.id === undefined) {
    throw new Error(`Anthropic requires all tool calls to have an "id".`);
  }
  return {
    type: "tool_use",
    id: toolCall.id,
    name: toolCall.name,
    input: toolCall.args,
  };
}

function* _formatContentBlocks(
  content: ContentBlock[],
  toolCalls?: ToolCall[]
): Generator<Anthropic.Beta.BetaContentBlockParam> {
  const toolTypes = [
    "bash_code_execution_tool_result",
    "code_execution_tool_result",
    "input_json_delta",
    "mcp_tool_result",
    "mcp_tool_use",
    "server_tool_use",
    "text_editor_code_execution_tool_result",
    "tool_result",
    "tool_search_tool_result",
    "tool_search_tool_bm25_tool_result",
    "tool_search_tool_regex_tool_result",
    "tool_use",
    "web_fetch_tool_result",
    "web_search_result",
    "web_search_tool_result",
  ];
  const textTypes = ["text", "text_delta"];
  for (const contentPart of content) {
    if (isDataContentBlock(contentPart)) {
      yield convertToProviderContentBlock(
        contentPart,
        standardContentBlockConverter
      );
    }

    const cacheControl =
      "cache_control" in contentPart
        ? (contentPart.cache_control as Anthropic.Beta.BetaCacheControlEphemeral)
        : undefined;

    if (contentPart.type === "image_url") {
      let source;
      if (typeof contentPart.image_url === "string") {
        source = _formatImage(contentPart.image_url);
      } else if (
        typeof contentPart.image_url === "object" &&
        contentPart.image_url !== null &&
        "url" in contentPart.image_url &&
        typeof contentPart.image_url.url === "string"
      ) {
        source = _formatImage(contentPart.image_url.url);
      }
      if (source) {
        yield {
          type: "image" as const, // Explicitly setting the type as "image"
          source,
          ...(cacheControl ? { cache_control: cacheControl } : {}),
        } as Anthropic.Messages.ImageBlockParam;
      }
    } else if (_isAnthropicImageBlockParam(contentPart)) {
      yield contentPart;
    } else if (contentPart.type === "image") {
      // Handle new ContentBlock.Multimodal.Image format
      let source;

      if ("url" in contentPart && typeof contentPart.url === "string") {
        // URL-based image
        source = _formatImage(contentPart.url);
      } else if (
        "data" in contentPart &&
        (typeof contentPart.data === "string" ||
          // oxlint-disable-next-line no-instanceof/no-instanceof
          contentPart.data instanceof Uint8Array)
      ) {
        // Base64-based image
        const mimeType =
          "mimeType" in contentPart && typeof contentPart.mimeType === "string"
            ? contentPart.mimeType
            : "image/jpeg";
        const data =
          typeof contentPart.data === "string"
            ? contentPart.data
            : Buffer.from(contentPart.data).toString("base64");
        source = {
          type: "base64" as const,
          media_type: mimeType as
            | "image/jpeg"
            | "image/png"
            | "image/gif"
            | "image/webp",
          data,
        };
      } else if (
        "fileId" in contentPart &&
        typeof contentPart.fileId === "string"
      ) {
        // File ID-based image
        // Note: Anthropic supports file IDs for images that have been uploaded
        // to their servers via the Files API
        source = {
          type: "file" as const,
          file_id: contentPart.fileId,
        };
      }

      if (source) {
        yield {
          type: "image" as const,
          source,
          ...(cacheControl ? { cache_control: cacheControl } : {}),
        } as Anthropic.Messages.ImageBlockParam;
      }
    } else if (contentPart.type === "file") {
      // Handle new ContentBlock.Multimodal.File format
      let source:
        | { type: "url"; url: string }
        | { type: "base64"; media_type: string; data: string }
        | { type: "text"; media_type: string; data: string }
        | { type: "file"; file_id: string }
        | undefined;

      if ("url" in contentPart && typeof contentPart.url === "string") {
        // File with URL
        source = {
          type: "url" as const,
          url: contentPart.url,
        };
      } else if (
        "data" in contentPart &&
        (typeof contentPart.data === "string" ||
          // oxlint-disable-next-line no-instanceof/no-instanceof
          contentPart.data instanceof Uint8Array)
      ) {
        // File with base64 data (string or Uint8Array).
        //
        // Anthropic's document content block is strict about its source: a
        // base64 source must be a PDF, and plain text uses a dedicated text
        // source. Passing any other MIME type straight through as `media_type`
        // yields a request the API rejects with
        // `...document.source.base64.media_type: Input should be
        // 'application/pdf'`. Mirror the standard-content converter (see
        // ./standard.ts): map PDF and text/plain to their proper sources and
        // throw on anything else instead of emitting an invalid request.
        const mimeType =
          "mimeType" in contentPart && typeof contentPart.mimeType === "string"
            ? contentPart.mimeType
            : "";
        const data =
          typeof contentPart.data === "string"
            ? contentPart.data
            : Buffer.from(contentPart.data).toString("base64");

        if (mimeType === "" || mimeType === "application/pdf") {
          source = {
            type: "base64" as const,
            media_type: "application/pdf",
            data,
          };
        } else if (mimeType === "text/plain") {
          source = {
            type: "text" as const,
            media_type: "text/plain",
            data,
          };
        } else {
          throw new Error(
            `Unsupported file mime type for Anthropic base64 source: ${mimeType}`
          );
        }
      } else if (
        "fileId" in contentPart &&
        typeof contentPart.fileId === "string"
      ) {
        // File ID from Anthropic Files API
        // https://platform.claude.com/docs/en/build-with-claude/pdf-support#option-3-files-api
        source = {
          type: "file" as const,
          file_id: contentPart.fileId,
        };
      }

      if (source) {
        yield {
          type: "document" as const,
          source,
          ...(cacheControl ? { cache_control: cacheControl } : {}),
        } as Anthropic.Messages.DocumentBlockParam;
      }
    } else if (contentPart.type === "document") {
      // PDF
      yield {
        ...contentPart,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
      } as Anthropic.Messages.DocumentBlockParam;
    } else if (_isAnthropicThinkingBlock(contentPart)) {
      const block: AnthropicThinkingBlockParam = {
        type: "thinking" as const, // Explicitly setting the type as "thinking"
        thinking: contentPart.thinking,
        signature: contentPart.signature,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
      };
      yield block;
    } else if (_isAnthropicRedactedThinkingBlock(contentPart)) {
      const block: AnthropicRedactedThinkingBlockParam = {
        type: "redacted_thinking" as const, // Explicitly setting the type as "redacted_thinking"
        data: contentPart.data,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
      };
      yield block;
    } else if (_isAnthropicCompactionBlock(contentPart)) {
      const block: AnthropicCompactionBlockParam = {
        type: "compaction" as const,
        content: contentPart.content,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
      };
      yield block;
    } else if (_isAnthropicSearchResultBlock(contentPart)) {
      const block: AnthropicSearchResultBlockParam = {
        type: "search_result" as const, // Explicitly setting the type as "search_result"
        title: contentPart.title,
        source: contentPart.source,
        ...("cache_control" in contentPart && contentPart.cache_control
          ? { cache_control: contentPart.cache_control }
          : {}),
        ...("citations" in contentPart && contentPart.citations
          ? { citations: contentPart.citations }
          : {}),
        content: contentPart.content,
      };
      yield block as Anthropic.Beta.BetaSearchResultBlockParam;
    } else if (
      textTypes.find((t) => t === contentPart.type) &&
      "text" in contentPart
    ) {
      // Assuming contentPart is of type MessageContentText here
      yield {
        type: "text" as const, // Explicitly setting the type as "text"
        text: contentPart.text,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
        ...("citations" in contentPart && contentPart.citations
          ? { citations: contentPart.citations }
          : {}),
      } as Anthropic.Messages.TextBlockParam;
    } else if (toolTypes.find((t) => t === contentPart.type)) {
      const contentPartCopy = { ...contentPart };

      if (contentPartCopy.type === "input_json_delta") {
        // `input_json_delta` type only represents yielding partial tool inputs
        // and is not a valid type for Anthropic messages.
        // These blocks appear in streaming responses and should be skipped
        // as their input data is already captured in tool_calls.
        continue;
      }

      if (
        (contentPartCopy.type === "tool_use" ||
          contentPartCopy.type === "server_tool_use" ||
          contentPartCopy.type === "mcp_tool_use") &&
        typeof contentPartCopy.input === "string"
      ) {
        // First, try to get the input from the corresponding tool_call.
        // This is the most reliable source since tool_calls are properly
        // consolidated from tool_call_chunks during streaming.
        // `server_tool_use` blocks have no tool_call, so they always take
        // the fallback below.
        const matchingToolCall = toolCalls?.find(
          (tc) => tc.id === contentPartCopy.id
        );
        if (matchingToolCall) {
          contentPartCopy.input = matchingToolCall.args;
        } else {
          // Fallback: `tool_use` and `server_tool_use` content parts may be
          // followed by `input_json_delta` content parts which are chunks of
          // a stringified JSON input, so we need to collect them and merge
          // their inputs.
          const inputDeltas = content.filter(
            (nestedContentPart) =>
              nestedContentPart.index === contentPartCopy.index &&
              nestedContentPart.type === "input_json_delta" &&
              typeof nestedContentPart.input === "string"
          );
          // If no `input_json_delta` parts are found, this line will just
          // return `contentPartCopy.input`, so no additional check is needed
          contentPartCopy.input = inputDeltas.reduce(
            (accumulator, nestedContentPart) =>
              accumulator + nestedContentPart.input,
            contentPartCopy.input
          );
        }
      }

      if ("index" in contentPartCopy) {
        // Anthropic does not support passing the index field here, so we remove it.
        delete contentPartCopy.index;
      }

      if ("input" in contentPartCopy) {
        // Anthropic tool use inputs should be valid objects, when applicable.
        if (typeof contentPartCopy.input === "string") {
          try {
            contentPartCopy.input = JSON.parse(contentPartCopy.input);
          } catch {
            contentPartCopy.input = {};
          }
        }
      }
      // TODO: Fix when SDK types are fixed
      yield {
        ...contentPartCopy,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
        // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
    } else if (contentPart.type === "container_upload") {
      yield {
        ...contentPart,
        ...(cacheControl ? { cache_control: cacheControl } : {}),
      } as AnthropicContainerUploadBlockParam;
    }

    // Note that we are intentionally dropping any blocks that we don't
    // recognize. This is to allow for cross-compatibility between different
    // providers that may have different block types. Ie if we take a message
    // output from OpenAI and send it to Anthropic, we want to drop any blocks
    // that Anthropic doesn't understand.
  }
}

function _formatContent(message: BaseMessage, toolCalls?: ToolCall[]) {
  const { content } = message;

  if (typeof content === "string") {
    return content;
  } else {
    return Array.from(_formatContentBlocks(content, toolCalls));
  }
}

type AnthropicToolChangeBlockParam =
  | Anthropic.Beta.BetaRequestToolAdditionBlock
  | Anthropic.Beta.BetaRequestToolRemovalBlock;

type AnthropicSystemContentBlockParam =
  | Anthropic.Messages.ContentBlockParam
  | AnthropicToolChangeBlockParam;

const TOOL_CHANGE_BLOCK_TYPES = ["tool_addition", "tool_removal"];

/**
 * Returns the provider payload a block carries: the `value` of a
 * `non_standard` wrapper, or the block itself.
 */
function _unwrapNonStandard(
  block: MessageContentComplex
): MessageContentComplex {
  if (
    block.type === "non_standard" &&
    "value" in block &&
    typeof block.value === "object" &&
    block.value !== null
  ) {
    return block.value as MessageContentComplex;
  }
  return block;
}

/**
 * Normalizes the content of a system message for the wire.
 *
 * Shared by the hoisted top-level `system` field and by in-place
 * `role: "system"` entries, so both strip the same framework-internal fields.
 *
 * Blocks wrapped in core's `non_standard` escape hatch are unwrapped first, so
 * a provider-native block behaves the same whichever way it was written.
 */
function _formatSystemContent(
  content: BaseMessage["content"]
): string | AnthropicSystemContentBlockParam[] {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    // rare case: message.content could be undefined
    return [];
  }
  return content.flatMap((rawBlock): AnthropicSystemContentBlockParam[] => {
    if (typeof rawBlock !== "object" || rawBlock === null) {
      return [{ type: "text" as const, text: String(rawBlock) }];
    }
    const block = _unwrapNonStandard(rawBlock);
    if (TOOL_CHANGE_BLOCK_TYPES.includes(block.type as string)) {
      return [block as AnthropicToolChangeBlockParam];
    }
    if (block.type === "text" && typeof block.text === "string") {
      return [
        {
          type: "text" as const,
          text: block.text,
          ...("cache_control" in block && block.cache_control
            ? {
                cache_control:
                  block.cache_control as AnthropicTextBlockParam["cache_control"],
              }
            : {}),
          ...("citations" in block && block.citations
            ? {
                citations:
                  block.citations as AnthropicTextBlockParam["citations"],
              }
            : {}),
        },
      ];
    }
    // Anthropic accepts a closed set of system content blocks, and rejects
    // the whole request for anything else.
    // Consider warning about the dropped block once we have a proper logging solution
    return [];
  });
}

/**
 * Formats messages as a prompt for the model.
 * Used in LangSmith, export is important here.
 * @param messages The base messages to format as a prompt.
 * @returns The formatted prompt.
 */
export function _convertMessagesToAnthropicPayload(
  messages: BaseMessage[]
): AnthropicMessageCreateParams {
  const mergedMessages = _ensureMessageContents(messages);

  // The contiguous run of system messages starting at index 0 is hoisted into
  // the top-level `system` field. Every other system message keeps its
  // position and is sent as a `role: "system"` entry, which the provider
  // applies from that point in the conversation onwards. The run is identified
  // after tool-message folding, because that is the sequence the provider sees.
  let leadingSystemCount = 0;
  while (
    leadingSystemCount < mergedMessages.length &&
    mergedMessages[leadingSystemCount]._getType() === "system"
  ) {
    leadingSystemCount += 1;
  }

  let system: string | AnthropicSystemContentBlockParam[] | undefined;
  if (leadingSystemCount === 1) {
    system = _formatSystemContent(mergedMessages[0].content);
  } else if (leadingSystemCount > 1) {
    system = mergedMessages.slice(0, leadingSystemCount).flatMap((message) => {
      const content = _formatSystemContent(message.content);
      return typeof content === "string"
        ? [{ type: "text" as const, text: content }]
        : content;
    });
  }
  // The provider rejects empty system content, so system content that narrowed
  // to nothing is omitted rather than sent.
  if (Array.isArray(system) && system.length === 0) {
    system = undefined;
  }

  const conversationMessages = mergedMessages.slice(leadingSystemCount);
  const formattedMessages = conversationMessages.map((message) => {
    let role;
    if (message._getType() === "human") {
      role = "user" as const;
    } else if (message._getType() === "ai") {
      role = "assistant" as const;
    } else if (message._getType() === "tool") {
      role = "user" as const;
    } else if (message._getType() === "system") {
      role = "system" as const;
    } else {
      throw new Error(`Message type "${message.type}" is not supported.`);
    }
    if (
      AIMessage.isInstance(message) &&
      message.response_metadata?.output_version === "v1"
    ) {
      return {
        role,
        content: _formatStandardContent(message),
      };
    }
    if (AIMessage.isInstance(message) && !!message.tool_calls?.length) {
      if (typeof message.content === "string") {
        if (message.content === "") {
          return {
            role,
            content: message.tool_calls.map(
              _convertLangChainToolCallToAnthropic
            ),
          };
        } else {
          return {
            role,
            content: [
              { type: "text", text: message.content },
              ...message.tool_calls.map(_convertLangChainToolCallToAnthropic),
            ],
          };
        }
      } else {
        const { content } = message;
        const formattedContent = _formatContent(message, message.tool_calls);
        const formattedContentArr = Array.isArray(formattedContent)
          ? formattedContent
          : [{ type: "text" as const, text: formattedContent }];
        const missingToolCalls = message.tool_calls.filter(
          (toolCall) =>
            !content.find(
              (contentPart) =>
                (contentPart.type === "tool_use" ||
                  contentPart.type === "input_json_delta" ||
                  contentPart.type === "server_tool_use") &&
                contentPart.id === toolCall.id
            )
        );
        return {
          role,
          content: [
            ...formattedContentArr,
            ...missingToolCalls.map(_convertLangChainToolCallToAnthropic),
          ],
        };
      }
    } else if (role === "system") {
      const content = _formatSystemContent(message.content);
      return Array.isArray(content) && content.length === 0
        ? undefined
        : { role, content };
    } else {
      return {
        role,
        content: _formatContent(
          message,
          AIMessage.isInstance(message) ? message.tool_calls : undefined
        ),
      };
    }
  });
  return {
    messages: mergeMessages(
      formattedMessages.filter(
        (message) => message !== undefined
      ) as AnthropicMessageCreateParams["messages"]
    ),
    system,
  } as AnthropicMessageCreateParams;
}

/**
 * Describes the tool changes in the system content of a converted payload:
 * `"inline"` if any `tool_addition` block defines a tool by value,
 * `"reference"` if tool changes only name tools declared elsewhere, or
 * `undefined` if there are none. The provider requires a different beta for
 * each.
 *
 * Reads the converted payload rather than the input messages, so a block that
 * was dropped during conversion never enables a beta.
 */
export function _getToolChangeKind(
  payload: AnthropicMessageCreateParams
): "inline" | "reference" | undefined {
  const systemContents: unknown[] = [
    payload.system,
    ...payload.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content),
  ];
  const toolChanges = systemContents.flatMap((content) =>
    Array.isArray(content)
      ? content.filter((block) => TOOL_CHANGE_BLOCK_TYPES.includes(block.type))
      : []
  );
  if (toolChanges.some((block) => block.tool?.type === "tool_definition")) {
    return "inline";
  }
  return toolChanges.length > 0 ? "reference" : undefined;
}

function mergeMessages(messages: AnthropicMessageCreateParams["messages"]) {
  if (!messages || messages.length <= 1) {
    return messages;
  }

  const result: AnthropicMessageCreateParams["messages"] = [];
  let currentMessage = messages[0];

  const normalizeContent = (
    content: string | Array<Anthropic.Messages.ContentBlockParam>
  ): Array<Anthropic.Messages.ContentBlockParam> => {
    if (typeof content === "string") {
      return [
        {
          type: "text",
          text: content,
        },
      ];
    }
    return content;
  };

  const isToolResultMessage = (msg: (typeof messages)[0]) => {
    if (msg.role !== "user") return false;

    if (typeof msg.content === "string") {
      return false;
    }

    return (
      Array.isArray(msg.content) &&
      msg.content.every((item) => item.type === "tool_result")
    );
  };

  for (let i = 1; i < messages.length; i += 1) {
    const nextMessage = messages[i];

    if (
      isToolResultMessage(currentMessage) &&
      isToolResultMessage(nextMessage)
    ) {
      // Merge the messages by combining their content arrays
      currentMessage = {
        ...currentMessage,
        content: [
          ...normalizeContent(currentMessage.content),
          ...normalizeContent(nextMessage.content),
        ],
      };
    } else {
      result.push(currentMessage);
      currentMessage = nextMessage;
    }
  }

  result.push(currentMessage);
  return result;
}
