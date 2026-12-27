import {
  MessageContentComplex,
  BaseMessage,
  SystemMessage,
  HumanMessage,
  StandardContentBlockConverter,
  ContentBlock,
  ChatMessage,
} from "@langchain/core/messages";
import {
  AIMessage,
  ToolMessage,
  parseBase64DataUrl,
  parseMimeType,
  convertToProviderContentBlock,
  isDataContentBlock,
} from "@langchain/core/messages";
import type * as Bedrock from "@aws-sdk/client-bedrock-runtime";
import type { DocumentType as __DocumentType } from "@smithy/types";
import {
  BedrockPromptCacheControl,
  ConverseCommandParams,
  MessageContentReasoningBlock,
  MessageContentReasoningBlockReasoningText,
} from "../types.js";
import {
  convertFromV1ToChatBedrockConverseMessage,
  toBedrockReasoningText,
} from "./compat.js";

function isDefaultCachePoint(
  block: unknown
): block is { cachePoint: Bedrock.CachePointBlock } {
  if (
    !(
      typeof block === "object" &&
      block !== null &&
      "cachePoint" in block &&
      block.cachePoint &&
      typeof block.cachePoint === "object" &&
      block.cachePoint !== null &&
      "type" in block.cachePoint &&
      block.cachePoint.type === "default"
    )
  ) {
    return false;
  }

  const { ttl } = block.cachePoint as { ttl?: unknown };
  return ttl === undefined || ttl === "5m" || ttl === "1h";
}

function convertCachePointBlock(block: {
  cachePoint: Bedrock.CachePointBlock;
}): { cachePoint: Bedrock.CachePointBlock } {
  const { ttl } = block.cachePoint;
  return {
    cachePoint: {
      type: "default",
      ...(ttl !== undefined ? { ttl } : {}),
    },
  };
}

function isConverseCachePoint(block: unknown): boolean {
  return Boolean(
    typeof block === "object" &&
    block !== null &&
    "cachePoint" in block &&
    block.cachePoint &&
    typeof block.cachePoint === "object" &&
    block.cachePoint !== null &&
    "type" in block.cachePoint
  );
}

function createConverseCachePointBlock(
  cacheControl: BedrockPromptCacheControl,
  isNovaModel: boolean
): { cachePoint: { type: "default"; ttl?: "1h" } } {
  const ttl =
    !isNovaModel && cacheControl.ttl && cacheControl.ttl !== "5m"
      ? cacheControl.ttl
      : undefined;
  return {
    cachePoint: {
      type: "default",
      ...(ttl ? { ttl } : {}),
    },
  };
}

const ANTHROPIC_CACHEABLE_DOCUMENT_FORMATS = new Set(["pdf"]);
const NOVA_CACHEABLE_DOCUMENT_FORMATS = new Set(["xlsx", "txt", "csv"]);

/**
 * Whether Bedrock would reject a cachePoint appended after the last block.
 * Claude accepts one after images and PDF documents; Nova after xlsx, txt and
 * csv documents. Every other media tail is rejected.
 */
function endsWithUncacheableMedia(
  content: Bedrock.ContentBlock[],
  modelId: string
): boolean {
  const block = content[content.length - 1];
  if (
    typeof block !== "object" ||
    block === null ||
    !(
      "document" in block ||
      "image" in block ||
      "video" in block ||
      "audio" in block
    )
  ) {
    return false;
  }
  const documentFormat = block.document?.format ?? "";
  const id = modelId.toLowerCase();
  if (id.includes("amazon.nova")) {
    return !NOVA_CACHEABLE_DOCUMENT_FORMATS.has(documentFormat);
  }
  if (id.includes("anthropic")) {
    return (
      block.image === undefined &&
      !ANTHROPIC_CACHEABLE_DOCUMENT_FORMATS.has(documentFormat)
    );
  }
  return true;
}

export function applyCachePointsToConversePayload(fields: {
  cacheControl?: BedrockPromptCacheControl;
  system: Bedrock.SystemContentBlock[];
  messages: Bedrock.Message[];
  params?: Partial<ConverseCommandParams>;
  modelId: string;
}): void {
  const { cacheControl, system, messages, params, modelId } = fields;
  if (!cacheControl) {
    return;
  }

  const isNovaModel = modelId.toLowerCase().includes("amazon.nova");
  const cacheBlock = createConverseCachePointBlock(cacheControl, isNovaModel);

  if (
    system.length > 0 &&
    !system.some((block) => isConverseCachePoint(block))
  ) {
    system.push(cacheBlock);
  }

  const lastMessage = messages[messages.length - 1];
  const lastContent = lastMessage?.content;
  if (Array.isArray(lastContent)) {
    const hasNovaToolBlock =
      isNovaModel &&
      lastContent.some(
        (block) =>
          typeof block === "object" &&
          block !== null &&
          ("toolResult" in block || "toolUse" in block)
      );
    if (
      !hasNovaToolBlock &&
      !endsWithUncacheableMedia(lastContent, modelId) &&
      !lastContent.some((block) => isConverseCachePoint(block))
    ) {
      lastContent.push(cacheBlock);
    }
  }

  const tools = params?.toolConfig?.tools;
  if (
    !isNovaModel &&
    Array.isArray(tools) &&
    !tools.some((tool) => isConverseCachePoint(tool))
  ) {
    tools.push(cacheBlock as unknown as Bedrock.Tool);
  }
}

export function extractImageInfo(
  base64: string
): Bedrock.ContentBlock.ImageMember {
  // Extract the format from the base64 string
  const formatMatch = base64.match(/^data:image\/(\w+);base64,/);
  let format: Bedrock.ImageFormat | undefined;
  if (formatMatch) {
    const extractedFormat = formatMatch[1].toLowerCase();
    if (["gif", "jpeg", "png", "webp"].includes(extractedFormat)) {
      format = extractedFormat as Bedrock.ImageFormat;
    }
  }

  // Remove the data URL prefix if present
  const base64Data = base64.replace(/^data:image\/\w+;base64,/, "");

  // Convert base64 to Uint8Array
  const binaryString = atob(base64Data);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  return {
    image: {
      format,
      source: {
        bytes,
      },
    },
  };
}

const mimeTypeToVideoFormat: Record<string, Bedrock.VideoFormat> = {
  "video/flv": "flv",
  "video/mkv": "mkv",
  "video/mov": "mov",
  "video/mp4": "mp4",
  "video/mpeg": "mpeg",
  "video/mpg": "mpg",
  "video/three_gp": "three_gp",
  "video/webm": "webm",
  "video/wmv": "wmv",
};

const mimeTypeToAudioFormat: Record<string, Bedrock.AudioFormat> = {
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/m4a": "m4a",
  "audio/mka": "mka",
  "audio/mkv": "mkv",
  "audio/mp3": "mp3",
  "audio/mp4": "mp4",
  "audio/mpeg": "mpeg",
  "audio/mpga": "mpga",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/pcm": "pcm",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/x-aac": "x-aac",
};

function resolveMediaSource(
  block: Record<string, unknown>
): Bedrock.AudioSource.BytesMember | Bedrock.AudioSource.S3LocationMember {
  if (typeof block.data === "string") {
    return {
      bytes: Uint8Array.from(atob(block.data), (c) => c.charCodeAt(0)),
    };
  }

  // oxlint-disable-next-line no-instanceof/no-instanceof
  if (block.data instanceof Uint8Array) {
    return { bytes: block.data };
  }

  if (typeof block.url === "string") {
    const parsedData = parseBase64DataUrl({
      dataUrl: block.url,
      asTypedArray: true,
    });
    if (parsedData) {
      return { bytes: parsedData.data };
    }
    throw new Error(
      `Only base64 data URLs are supported for ${block.type} blocks with 'url' field with ChatBedrockConverse.`
    );
  }

  if (typeof block.fileId === "string") {
    return { s3Location: { uri: block.fileId } };
  }

  throw new Error(
    `${block.type} block must include one of: 'data' (base64 string or Uint8Array), 'url' (base64 data URL), or 'fileId' (S3 URI).`
  );
}

function convertMultimodalVideoBlock(
  block: Record<string, unknown>
): Bedrock.ContentBlock {
  const mimeType = block.mimeType as string | undefined;
  let format: Bedrock.VideoFormat | undefined;
  if (mimeType) {
    format = mimeTypeToVideoFormat[mimeType];
    if (!format) {
      const parsed = parseMimeType(mimeType);
      format = parsed.subtype as Bedrock.VideoFormat;
    }
  }
  const source = resolveMediaSource(block);
  return { video: { format, source } };
}

function convertMultimodalAudioBlock(
  block: Record<string, unknown>
): Bedrock.ContentBlock {
  const mimeType = block.mimeType as string | undefined;
  let format: Bedrock.AudioFormat | undefined;
  if (mimeType) {
    format = mimeTypeToAudioFormat[mimeType];
    if (!format) {
      const parsed = parseMimeType(mimeType);
      format = parsed.subtype as Bedrock.AudioFormat;
    }
  }
  const source = resolveMediaSource(block);
  return { audio: { format, source } };
}

const standardContentBlockConverter: StandardContentBlockConverter<{
  text: Bedrock.ContentBlock.TextMember;
  image: Bedrock.ContentBlock.ImageMember;
  file: Bedrock.ContentBlock.DocumentMember;
}> = {
  providerName: "ChatBedrockConverse",

  fromStandardTextBlock(
    block: ContentBlock.Data.StandardTextBlock
  ): Bedrock.ContentBlock.TextMember {
    return {
      text: block.text,
    };
  },

  fromStandardImageBlock(
    block: ContentBlock.Data.StandardImageBlock
  ): Bedrock.ContentBlock.ImageMember {
    let format: Bedrock.ImageFormat | undefined;

    if (block.source_type === "url") {
      const parsedData = parseBase64DataUrl({
        dataUrl: block.url,
        asTypedArray: true,
      });
      if (parsedData) {
        const parsedMimeType = parseMimeType(parsedData.mime_type);
        format = parsedMimeType.type as Bedrock.ImageFormat;
        return {
          image: {
            format,
            source: {
              bytes: parsedData.data,
            },
          },
        };
      } else {
        throw new Error(
          "Only base64 data URLs are supported for image blocks with source type 'url' with ChatBedrockConverse."
        );
      }
    } else if (block.source_type === "base64") {
      if (block.mime_type) {
        const parsedMimeType = parseMimeType(block.mime_type);
        format = parsedMimeType.subtype as Bedrock.ImageFormat;
      }

      if (format && !["gif", "jpeg", "png", "webp"].includes(format)) {
        throw new Error(
          `Unsupported image mime type: "${block.mime_type}" ChatBedrockConverse only supports "image/gif", "image/jpeg", "image/png", and "image/webp" formats.`
        );
      }
      return {
        image: {
          format,
          source: {
            bytes: Uint8Array.from(atob(block.data), (c) => c.charCodeAt(0)),
          },
        },
      };
    } else if (block.source_type === "id") {
      throw new Error(
        "Image source type 'id' not supported with ChatBedrockConverse."
      );
    } else {
      throw new Error(
        `Unsupported image source type: "${
          (block as { source_type: string }).source_type
        }" with ChatBedrockConverse.`
      );
    }
  },

  fromStandardFileBlock(
    block: ContentBlock.Data.StandardFileBlock
  ): Bedrock.ContentBlock.DocumentMember {
    const mimeTypeToDocumentFormat = {
      "text/csv": "csv",
      "application/msword": "doc",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        "docx",
      "text/html": "html",
      "text/markdown": "md",
      "application/pdf": "pdf",
      "text/plain": "txt",
      "application/vnd.ms-excel": "xls",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        "xlsx",
    };
    const name: string = (block.metadata?.name ??
      block.metadata?.filename ??
      block.metadata?.title ??
      crypto.randomUUID().replace(/-/g, "").slice(0, 12)) as string;

    if (block.source_type === "text") {
      return {
        document: {
          name,
          format: "txt",
          source: {
            bytes: new TextEncoder().encode(block.text),
          },
        },
      };
    }

    if (block.source_type === "url") {
      const parsedData = parseBase64DataUrl({
        dataUrl: block.url,
        asTypedArray: true,
      });

      if (parsedData) {
        const parsedMimeType = parseMimeType(
          parsedData.mime_type ?? block.mime_type
        );
        const mimeType = `${parsedMimeType.type}/${parsedMimeType.subtype}`;
        const format = mimeTypeToDocumentFormat[
          mimeType as keyof typeof mimeTypeToDocumentFormat
        ] as Bedrock.DocumentFormat | undefined;
        return {
          document: {
            name,
            format,
            source: {
              bytes: parsedData.data,
            },
          },
        };
      }
      throw new Error(
        "Only base64 data URLs are supported for file blocks with source type 'url' with ChatBedrockConverse."
      );
    }

    if (block.source_type === "base64") {
      let format: Bedrock.DocumentFormat | undefined;

      if (block.mime_type) {
        const parsedMimeType = parseMimeType(block.mime_type);
        const mimeType = `${parsedMimeType.type}/${parsedMimeType.subtype}`;
        format = mimeTypeToDocumentFormat[
          mimeType as keyof typeof mimeTypeToDocumentFormat
        ] as Bedrock.DocumentFormat | undefined;
        if (format === undefined) {
          throw new Error(
            `Unsupported file mime type: "${
              block.mime_type
            }" ChatBedrockConverse only supports ${Object.keys(
              mimeTypeToDocumentFormat
            ).join(", ")} formats.`
          );
        }
      }

      return {
        document: {
          name,
          format,
          source: {
            bytes: Uint8Array.from(atob(block.data), (c) => c.charCodeAt(0)),
          },
        },
      };
    }

    if (block.source_type === "id") {
      throw new Error(
        "File source type 'id' not supported with ChatBedrockConverse."
      );
    }

    throw new Error(
      `Unsupported file source type: "${
        (block as { source_type: string }).source_type
      }" with ChatBedrockConverse.`
    );
  },
};

function convertLangChainContentBlockToConverseContentBlock<
  BlockT extends
    | MessageContentComplex
    | ContentBlock.Data.DataContentBlock
    | string,
>({
  block,
  onUnknown,
}: {
  block: BlockT;
  onUnknown?: "returnUnmodified";
}): Bedrock.ContentBlock | BlockT;

function convertLangChainContentBlockToConverseContentBlock<
  BlockT extends
    | MessageContentComplex
    | ContentBlock.Data.DataContentBlock
    | string,
>({
  block,
  onUnknown,
}: {
  block: BlockT;
  onUnknown?: "throw";
}): Bedrock.ContentBlock;

function convertLangChainContentBlockToConverseContentBlock<
  BlockT extends
    | MessageContentComplex
    | ContentBlock.Data.DataContentBlock
    | string,
>({
  block,
  onUnknown = "throw",
}: {
  block: BlockT;
  onUnknown?: "throw" | "returnUnmodified";
}): Bedrock.ContentBlock | BlockT {
  if (typeof block === "string") {
    return { text: block };
  }

  if (isDataContentBlock(block)) {
    return convertToProviderContentBlock(block, standardContentBlockConverter);
  }

  if (block.type === "text") {
    return { text: block.text };
  }

  if (block.type === "image_url") {
    return extractImageInfo(
      typeof block.image_url === "string"
        ? block.image_url
        : block.image_url.url
    );
  }

  if (block.type === "document" && block.document !== undefined) {
    return {
      document: block.document,
    };
  }

  if (block.type === "image" && block.image !== undefined) {
    return {
      image: block.image,
    };
  }

  if (block.type === "video" && block.video !== undefined) {
    return {
      video: block.video,
    };
  }

  if (block.type === "video") {
    return convertMultimodalVideoBlock(block);
  }

  if (block.type === "audio" && block.audio !== undefined) {
    return {
      audio: block.audio,
    };
  }

  if (block.type === "audio") {
    return convertMultimodalAudioBlock(block);
  }

  if (isDefaultCachePoint(block)) {
    return convertCachePointBlock(block);
  }

  if (onUnknown === "throw") {
    throw new Error(`Unsupported content block type: ${block.type}`);
  } else {
    return block;
  }
}

function convertSystemMessageToConverseMessage(
  msg: SystemMessage
): Bedrock.SystemContentBlock[] {
  if (typeof msg.content === "string") {
    return [{ text: msg.content }];
  } else if (Array.isArray(msg.content) && msg.content.length > 0) {
    const contentBlocks: Bedrock.SystemContentBlock[] = [];
    for (const block of msg.content) {
      if (block.type === "text" && typeof block.text === "string") {
        contentBlocks.push({
          text: block.text,
        });
      } else if (isDefaultCachePoint(block)) {
        contentBlocks.push(convertCachePointBlock(block));
      } else break;
    }
    if (msg.content.length === contentBlocks.length) return contentBlocks;
  }
  throw new Error(
    "System message content must be either a string, or an array of text blocks, optionally including a cache point."
  );
}

type ToolCallContentBlock = {
  type: "tool_call";
  id?: string;
  name: string;
  args?: unknown;
};

function isToolCallContentBlock(
  block: MessageContentComplex
): block is ToolCallContentBlock {
  return (
    block.type === "tool_call" &&
    typeof (block as { name?: unknown }).name === "string"
  );
}

function convertAIMessageToConverseMessage(msg: AIMessage): Bedrock.Message {
  if (msg.response_metadata?.output_version === "v1") {
    return {
      role: "assistant",
      content: convertFromV1ToChatBedrockConverseMessage(msg),
    };
  }

  const assistantMsg: Bedrock.Message = {
    role: "assistant",
    content: [],
  };

  if (typeof msg.content === "string" && msg.content !== "") {
    assistantMsg.content?.push({
      text: msg.content,
    });
  } else if (Array.isArray(msg.content)) {
    const concatenatedBlocks = concatenateLangchainReasoningBlocks(msg.content);
    const contentBlocks: Bedrock.ContentBlock[] = [];
    concatenatedBlocks.forEach((block) => {
      if (block.type === "text" && block.text !== "") {
        // Merge whitespace/newlines with previous text blocks to avoid validation errors.
        const cleanedText = block.text?.replace(/\n/g, "").trim();
        if (cleanedText === "") {
          // Only text blocks can absorb it; anything else (e.g. reasoning) drops it.
          const previous = contentBlocks[contentBlocks.length - 1];
          if (previous?.text !== undefined) {
            previous.text += block.text;
          }
        } else {
          contentBlocks.push({
            text: block.text,
          });
        }
      } else if (
        block.type === "reasoning" ||
        block.type === "reasoning_content"
      ) {
        const reasoningContent =
          langchainReasoningBlockToBedrockReasoningBlock(block);
        if (reasoningContent) {
          contentBlocks.push({ reasoningContent });
        }
      } else if (isDefaultCachePoint(block)) {
        contentBlocks.push(convertCachePointBlock(block));
      } else if (isToolCallContentBlock(block)) {
        // A `tool_call` block and an entry in `msg.tool_calls` are two views of
        // the same call, and an AIMessage carries both -- so throwing here
        // rejected a message shape this class produces itself. The
        // `msg.tool_calls` pass below already emits the `toolUse`, hence the
        // skip.
        //
        // It is only a duplicate when the two agree, though. Core syncs them
        // when an AIMessage is built with `contentBlocks`, but a message
        // assembled through `content` can carry the block with `tool_calls`
        // empty. Converting that one here rather than skipping it keeps a
        // hand-assembled call from being dropped silently, which is the
        // failure the throw was there to prevent.
        const alreadyEmittedFromToolCalls = msg.tool_calls?.some(
          (toolCall) => toolCall.id === block.id && toolCall.name === block.name
        );
        if (!alreadyEmittedFromToolCalls) {
          contentBlocks.push({
            toolUse: {
              toolUseId: block.id,
              name: block.name,
              // oxlint-disable-next-line @typescript-eslint/no-explicit-any
              input: block.args as any,
            },
          });
        }
      } else {
        const blockValues = Object.fromEntries(
          Object.entries(block).filter(([key]) => key !== "type")
        );
        throw new Error(
          `Unsupported content block type: ${
            block.type
          } with content of ${JSON.stringify(blockValues, null, 2)}`
        );
      }
    });

    assistantMsg.content = [
      ...(assistantMsg.content ? assistantMsg.content : []),
      ...contentBlocks,
    ];
  }

  // Important: this must be placed after any reasoning content blocks, else claude models will return an error.
  if (msg.tool_calls && msg.tool_calls.length) {
    assistantMsg.content = [
      ...(assistantMsg.content ? assistantMsg.content : []),
      ...msg.tool_calls.map((tc) => ({
        toolUse: {
          toolUseId: tc.id,
          name: tc.name,
          input: tc.args,
        },
      })),
    ];
  }

  return assistantMsg;
}

function convertHumanMessageToConverseMessage(
  msg: HumanMessage
): Bedrock.Message {
  if (msg.content === "") {
    throw new Error(
      `Invalid message content: empty string. '${msg.type}' must contain non-empty content.`
    );
  }

  const contentParts = Array.isArray(msg.content) ? msg.content : [msg.content];
  const content: Bedrock.ContentBlock[] = contentParts.map((c) =>
    convertLangChainContentBlockToConverseContentBlock({
      block: c,
      onUnknown: "throw",
    })
  );

  return {
    role: "user" as const,
    content,
  };
}

function convertToolMessageToConverseMessage(
  msg: ToolMessage
): Bedrock.Message {
  const castMsg = msg as ToolMessage;
  if (typeof castMsg.content === "string") {
    return {
      // Tool use messages are always from the user
      role: "user" as const,
      content: [
        {
          toolResult: {
            toolUseId: castMsg.tool_call_id,
            content: [
              {
                text: castMsg.content,
              },
            ],
          },
        },
      ],
    };
  } else {
    // Separate cache points from other content blocks
    const toolResultContentBlocks: Bedrock.ToolResultContentBlock[] = [];
    const cacheContentBlocks: Bedrock.ContentBlock[] = [];

    for (const c of msg.content) {
      const converted = convertLangChainContentBlockToConverseContentBlock({
        block: c,
        onUnknown: "returnUnmodified",
      });

      // Check if this is a cache point - those should be at message level
      if (isDefaultCachePoint(c)) {
        cacheContentBlocks.push(converted as Bedrock.ContentBlock);
      } else {
        // All other content goes into the toolResult
        if (converted !== c) {
          toolResultContentBlocks.push(
            converted as Bedrock.ToolResultContentBlock
          );
        } else {
          toolResultContentBlocks.push({
            json: c,
          } as Bedrock.ToolResultContentBlock.JsonMember);
        }
      }
    }

    // Build the content array with toolResult first, then cache points
    const messageContent: Bedrock.ContentBlock[] = [
      {
        toolResult: {
          toolUseId: castMsg.tool_call_id,
          content: toolResultContentBlocks,
        },
      },
      ...cacheContentBlocks,
    ];

    return {
      // Tool use messages are always from the user
      role: "user" as const,
      content: messageContent,
    };
  }
}

export function convertToConverseMessages(messages: BaseMessage[]): {
  converseMessages: Bedrock.Message[];
  converseSystem: Bedrock.SystemContentBlock[];
} {
  const converseSystem = messages.reduce((acc, msg) => {
    if (SystemMessage.isInstance(msg)) {
      acc.push(...convertSystemMessageToConverseMessage(msg));
    }
    return acc;
  }, [] as Bedrock.SystemContentBlock[]);

  const converseMessages: Bedrock.Message[] = messages
    .filter((msg) => !SystemMessage.isInstance(msg))
    .map((msg) => {
      if (AIMessage.isInstance(msg)) {
        return convertAIMessageToConverseMessage(msg as AIMessage);
      } else if (HumanMessage.isInstance(msg) || ChatMessage.isInstance(msg)) {
        return convertHumanMessageToConverseMessage(msg as HumanMessage);
      } else if (ToolMessage.isInstance(msg)) {
        return convertToolMessageToConverseMessage(msg as ToolMessage);
      } else {
        throw new Error(`Unsupported message type: ${msg.type}`);
      }
    });

  // Combine consecutive user tool result messages into a single message
  const combinedConverseMessages = converseMessages.reduce<Bedrock.Message[]>(
    (acc, curr) => {
      const lastMessage = acc[acc.length - 1];

      if (
        lastMessage &&
        lastMessage.role === "user" &&
        lastMessage.content?.some((c) => "toolResult" in c) &&
        curr.role === "user" &&
        curr.content?.some((c) => "toolResult" in c)
      ) {
        lastMessage.content = lastMessage.content.concat(curr.content);
      } else {
        acc.push(curr);
      }

      return acc;
    },
    []
  );

  return { converseMessages: combinedConverseMessages, converseSystem };
}

export function langchainReasoningBlockToBedrockReasoningBlock(
  content: unknown
): Bedrock.ReasoningContentBlock | undefined {
  if (typeof content !== "object" || content === null || !("type" in content)) {
    return undefined;
  }

  if (content.type === "reasoning" && "reasoning" in content) {
    return toBedrockReasoningText(
      content.reasoning,
      "signature" in content ? content.signature : undefined
    );
  }

  if (content.type !== "reasoning_content") {
    return undefined;
  }

  if (
    "reasoningText" in content &&
    typeof content.reasoningText === "object" &&
    content.reasoningText !== null
  ) {
    const { reasoningText } = content;
    const replayed = toBedrockReasoningText(
      "text" in reasoningText ? reasoningText.text : undefined,
      "signature" in reasoningText ? reasoningText.signature : undefined
    );
    if (replayed) {
      return replayed;
    }
  }

  if (
    "redactedContent" in content &&
    typeof content.redactedContent === "string" &&
    content.redactedContent.length > 0
  ) {
    return {
      redactedContent: Buffer.from(content.redactedContent, "base64"),
    };
  }

  return undefined;
}

type ReasoningPart = {
  type: string;
  reasoning?: string;
  signature?: string;
  index?: number | string;
};

// Whether `next` continues `previous`: an unsigned standard reasoning block
// from the same (or an unknown) stream index.
function continuesUnsignedReasoning(
  previous: ReasoningPart | undefined,
  next: ReasoningPart
): boolean {
  return (
    previous?.type === "reasoning" &&
    next.type === "reasoning" &&
    !previous.signature &&
    (previous.index === undefined ||
      next.index === undefined ||
      previous.index === next.index)
  );
}

export function concatenateLangchainReasoningBlocks(
  content: Array<MessageContentComplex | MessageContentReasoningBlock>
): MessageContentComplex[] {
  const concatenatedBlocks: MessageContentComplex[] = [];
  let concatenatedBlock: Partial<MessageContentReasoningBlock> = {};

  for (const block of content) {
    if (block.type !== "reasoning_content") {
      // if it's some other block type, end the current block, but keep it so we preserve order
      if (Object.keys(concatenatedBlock).length > 0) {
        concatenatedBlocks.push(
          concatenatedBlock as MessageContentReasoningBlock
        );
        concatenatedBlock = {};
      }
      const previous = concatenatedBlocks.at(-1) as ReasoningPart | undefined;
      const part = block as ReasoningPart;
      if (continuesUnsignedReasoning(previous, part)) {
        // A standard reasoning block that lost its stream index arrives in
        // parts; join them so the signature covers the text it was issued for.
        concatenatedBlocks[concatenatedBlocks.length - 1] = {
          ...previous,
          ...part,
          reasoning: `${previous?.reasoning ?? ""}${part.reasoning ?? ""}`,
        };
        continue;
      }
      concatenatedBlocks.push(block);
      continue;
    }

    // non-redacted block
    if ("reasoningText" in block && typeof block.reasoningText === "object") {
      if ("redactedContent" in concatenatedBlock) {
        // new type of block, so end the previous one
        concatenatedBlocks.push(
          concatenatedBlock as MessageContentReasoningBlock
        );
        concatenatedBlock = {};
      }
      const { text, signature } = block.reasoningText as Partial<
        MessageContentReasoningBlockReasoningText["reasoningText"]
      >;
      const { text: prevText, signature: prevSignature } = (
        "reasoningText" in concatenatedBlock
          ? concatenatedBlock.reasoningText
          : {}
      ) as Partial<MessageContentReasoningBlockReasoningText["reasoningText"]>;

      concatenatedBlock = {
        type: "reasoning_content",
        reasoningText: {
          ...((concatenatedBlock as MessageContentReasoningBlockReasoningText)
            .reasoningText ?? {}),
          ...(prevText !== undefined || text !== undefined
            ? { text: (prevText ?? "") + (text ?? "") }
            : {}),
          ...(prevSignature !== undefined || signature !== undefined
            ? { signature: (prevSignature ?? "") + (signature ?? "") }
            : {}),
        },
      };
      // if a partial block chunk has a signature, the next one will begin a new reasoning block.
      // full blocks always have signatures, so we start one now, anyway
      if ("signature" in block.reasoningText) {
        concatenatedBlocks.push(
          concatenatedBlock as MessageContentReasoningBlock
        );
        concatenatedBlock = {};
      }
    }

    if ("redactedContent" in block) {
      if ("reasoningText" in concatenatedBlock) {
        // New type of block, so end the previous one. We should't really hit
        // this, as we'll have created a new block upon encountering the
        // signature above, but better safe than sorry.
        concatenatedBlocks.push(
          concatenatedBlock as MessageContentReasoningBlock
        );
        concatenatedBlock = {};
      }
      const { redactedContent } = block;
      const prevRedactedContent =
        "redactedContent" in concatenatedBlock
          ? concatenatedBlock.redactedContent
          : undefined;
      const redactedBytes = prevRedactedContent
        ? Buffer.concat([
            Buffer.from(prevRedactedContent, "base64"),
            Buffer.from(redactedContent, "base64"),
          ])
        : Buffer.from(redactedContent, "base64");
      concatenatedBlock = {
        type: "reasoning_content",
        redactedContent: redactedBytes.toString("base64"),
      };
    }
  }
  if (Object.keys(concatenatedBlock).length > 0) {
    concatenatedBlocks.push(concatenatedBlock as MessageContentReasoningBlock);
  }
  return concatenatedBlocks;
}
