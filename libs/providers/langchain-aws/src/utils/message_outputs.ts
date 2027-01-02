import type { ContentBlock, UsageMetadata } from "@langchain/core/messages";
import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import type { ToolCall } from "@langchain/core/messages/tool";
import type * as Bedrock from "@aws-sdk/client-bedrock-runtime";
import type { DocumentType as __DocumentType } from "@smithy/types";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { MessageContentReasoningBlockRedacted } from "../types.js";
import { getFinishReasonMetadata } from "./finish_reason.js";

type AnthropicNativeUsage = {
  usage?: { output_tokens_details?: { thinking_tokens?: unknown } };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unwrapUnknownReasoningPayload(unknown: unknown): unknown {
  if (!Array.isArray(unknown) || unknown.length < 2) {
    return undefined;
  }
  const key: unknown = unknown[0];
  const payload: unknown = unknown[1];
  if (key !== "reasoning_content") {
    return undefined;
  }
  if (isRecord(payload) && "reasoningContent" in payload) {
    return payload.reasoningContent;
  }
  return payload;
}

function isReasoningContentBlock(
  value: unknown
): value is Bedrock.ReasoningContentBlock {
  if (!isRecord(value)) {
    return false;
  }
  if (
    isRecord(value.reasoningText) &&
    typeof value.reasoningText.text === "string"
  ) {
    return true;
  }
  return value.redactedContent instanceof Uint8Array;
}

function isReasoningContentBlockDelta(
  value: unknown
): value is Bedrock.ReasoningContentBlockDelta {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.text === "string" ||
    typeof value.signature === "string" ||
    value.redactedContent instanceof Uint8Array
  );
}

export function getReasoningTokensFromAdditionalFields(
  additionalModelResponseFields: __DocumentType | undefined
): number | undefined {
  const thinkingTokens = (
    additionalModelResponseFields as AnthropicNativeUsage | undefined
  )?.usage?.output_tokens_details?.thinking_tokens;
  return typeof thinkingTokens === "number" ? thinkingTokens : undefined;
}

export function convertConverseMessageToLangChainMessage(
  message: Bedrock.Message,
  responseMetadata: Omit<Bedrock.ConverseResponse, "output">
): AIMessage {
  if (!message.content) {
    throw new Error("No message content found in response.");
  }
  if (message.role !== "assistant") {
    throw new Error(
      `Unsupported message role received in ChatBedrockConverse response: ${message.role}`
    );
  }
  let requestId: string | undefined;
  if (
    "$metadata" in responseMetadata &&
    responseMetadata.$metadata &&
    typeof responseMetadata.$metadata === "object" &&
    "requestId" in responseMetadata.$metadata
  ) {
    requestId = responseMetadata.$metadata.requestId as string;
  }
  const finishMetadata = getFinishReasonMetadata(responseMetadata.stopReason);
  let tokenUsage: UsageMetadata | undefined;
  if (responseMetadata.usage) {
    const cacheReadInputTokens =
      responseMetadata.usage.cacheReadInputTokens ?? 0;
    const cacheWriteInputTokens =
      responseMetadata.usage.cacheWriteInputTokens ?? 0;
    const inputTokenDetails = {
      ...(responseMetadata.usage.cacheReadInputTokens !== undefined && {
        cache_read: responseMetadata.usage.cacheReadInputTokens,
      }),
      ...(responseMetadata.usage.cacheWriteInputTokens !== undefined && {
        cache_creation: responseMetadata.usage.cacheWriteInputTokens,
      }),
    };
    const input_tokens =
      (responseMetadata.usage.inputTokens ?? 0) +
      cacheReadInputTokens +
      cacheWriteInputTokens;
    const output_tokens = responseMetadata.usage.outputTokens ?? 0;
    const reasoningTokens = getReasoningTokensFromAdditionalFields(
      responseMetadata.additionalModelResponseFields
    );
    tokenUsage = {
      input_tokens,
      output_tokens,
      total_tokens:
        responseMetadata.usage.totalTokens ?? input_tokens + output_tokens,
      input_token_details: Object.keys(inputTokenDetails).length
        ? inputTokenDetails
        : undefined,
      ...(reasoningTokens !== undefined && {
        output_token_details: { reasoning: reasoningTokens },
      }),
    };
  }

  if (
    message.content?.length === 1 &&
    "text" in message.content[0] &&
    typeof message.content[0].text === "string"
  ) {
    return new AIMessage({
      content: message.content[0].text,
      response_metadata: {
        ...responseMetadata,
        ...finishMetadata,
        model_provider: "bedrock-converse",
      },
      usage_metadata: tokenUsage,
      id: requestId,
    });
  } else {
    const toolCalls: ToolCall[] = [];
    const content: ContentBlock[] = [];
    message.content.forEach((c) => {
      if ("cachePoint" in c) {
        content.push({ type: "cache_point", cachePoint: c.cachePoint });
      } else if ("citationsContent" in c) {
        content.push({
          type: "citations_content",
          citationsContent: c.citationsContent,
        });
      } else if ("document" in c) {
        content.push({ type: "document", document: c.document });
      } else if ("guardContent" in c) {
        content.push({ type: "guard_content", guardContent: c.guardContent });
      } else if ("image" in c) {
        content.push({ type: "image", image: c.image });
      } else if ("reasoningContent" in c && c.reasoningContent) {
        content.push(
          bedrockReasoningBlockToLangchainReasoningBlock(c.reasoningContent)
        );
      } else if ("text" in c && typeof c.text === "string") {
        content.push({ type: "text", text: c.text });
      } else if ("toolResult" in c) {
        content.push({ type: "tool_result", toolResult: c.toolResult });
      } else if (
        "toolUse" in c &&
        c.toolUse &&
        c.toolUse.name &&
        c.toolUse.input &&
        typeof c.toolUse.input === "object"
      ) {
        toolCalls.push({
          id: c.toolUse.toolUseId,
          name: c.toolUse.name,
          args: c.toolUse.input,
          type: "tool_call",
        });
      } else if ("video" in c) {
        content.push({ type: "video", video: c.video });
      } else if ("$unknown" in c && c.$unknown) {
        const payload = unwrapUnknownReasoningPayload(c.$unknown);
        if (isReasoningContentBlock(payload)) {
          content.push(bedrockReasoningBlockToLangchainReasoningBlock(payload));
        }
      }
    });
    return new AIMessage({
      content: content.length ? content : "",
      tool_calls: toolCalls.length ? toolCalls : undefined,
      response_metadata: {
        ...responseMetadata,
        ...finishMetadata,
        model_provider: "bedrock-converse",
      },
      usage_metadata: tokenUsage,
      id: requestId,
    });
  }
}

export function handleConverseStreamContentBlockDelta(
  contentBlockDelta: Bedrock.ContentBlockDeltaEvent
): ChatGenerationChunk {
  if (!contentBlockDelta.delta) {
    throw new Error("No delta found in content block.");
  }
  if (typeof contentBlockDelta.delta.text === "string") {
    const index = contentBlockDelta.contentBlockIndex;
    return new ChatGenerationChunk({
      text: contentBlockDelta.delta.text,
      message: new AIMessageChunk({
        content:
          index === undefined || index === 0
            ? contentBlockDelta.delta.text
            : [
                {
                  type: "text",
                  text: contentBlockDelta.delta.text,
                  index,
                },
              ],
      }),
    });
  } else if (contentBlockDelta.delta.toolUse) {
    const index = contentBlockDelta.contentBlockIndex;
    return new ChatGenerationChunk({
      text: "",
      message: new AIMessageChunk({
        content: "",
        tool_call_chunks: [
          {
            args: contentBlockDelta.delta.toolUse.input,
            index,
            type: "tool_call_chunk",
          },
        ],
      }),
    });
  } else if (contentBlockDelta.delta.reasoningContent) {
    return new ChatGenerationChunk({
      text: "",
      message: new AIMessageChunk({
        content: [
          bedrockReasoningDeltaToLangchainPartialReasoningBlock(
            contentBlockDelta.delta.reasoningContent,
            contentBlockDelta.contentBlockIndex
          ),
        ],
      }),
    });
  } else if (
    "$unknown" in contentBlockDelta.delta &&
    contentBlockDelta.delta.$unknown
  ) {
    const payload = unwrapUnknownReasoningPayload(
      contentBlockDelta.delta.$unknown
    );
    if (isReasoningContentBlockDelta(payload)) {
      return new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({
          content: [
            bedrockReasoningDeltaToLangchainPartialReasoningBlock(
              payload,
              contentBlockDelta.contentBlockIndex
            ),
          ],
        }),
      });
    }
  }
  throw new Error(
    `Unsupported content block type(s): ${JSON.stringify(
      contentBlockDelta.delta,
      null,
      2
    )}`
  );
}

export function handleConverseStreamContentBlockStart(
  contentBlockStart: Bedrock.ContentBlockStartEvent
): ChatGenerationChunk {
  const index = contentBlockStart.contentBlockIndex;
  if (contentBlockStart.start?.toolUse) {
    return new ChatGenerationChunk({
      text: "",
      message: new AIMessageChunk({
        content: "",
        tool_call_chunks: [
          {
            name: contentBlockStart.start.toolUse.name,
            id: contentBlockStart.start.toolUse.toolUseId,
            index,
            type: "tool_call_chunk",
          },
        ],
      }),
    });
  }
  throw new Error("Unsupported content block start event.");
}

export function handleConverseStreamMetadata(
  metadata: Bedrock.ConverseStreamMetadataEvent,
  extra: {
    streamUsage: boolean;
    reasoningTokens?: number;
  }
): ChatGenerationChunk {
  const cacheReadInputTokens = metadata.usage?.cacheReadInputTokens ?? 0;
  const cacheWriteInputTokens = metadata.usage?.cacheWriteInputTokens ?? 0;
  const inputTokenDetails = {
    ...(metadata.usage?.cacheReadInputTokens !== undefined && {
      cache_read: metadata.usage.cacheReadInputTokens,
    }),
    ...(metadata.usage?.cacheWriteInputTokens !== undefined && {
      cache_creation: metadata.usage.cacheWriteInputTokens,
    }),
  };
  const inputTokens =
    (metadata.usage?.inputTokens ?? 0) +
    cacheReadInputTokens +
    cacheWriteInputTokens;
  const outputTokens = metadata.usage?.outputTokens ?? 0;
  const usage_metadata: UsageMetadata = {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: metadata.usage?.totalTokens ?? inputTokens + outputTokens,
    input_token_details: Object.keys(inputTokenDetails).length
      ? inputTokenDetails
      : undefined,
    ...(extra.reasoningTokens !== undefined && {
      output_token_details: { reasoning: extra.reasoningTokens },
    }),
  };
  return new ChatGenerationChunk({
    text: "",
    message: new AIMessageChunk({
      content: "",
      usage_metadata: extra.streamUsage ? usage_metadata : undefined,
      response_metadata: {
        // Use the same key as returned from the Converse API
        metadata,
        model_provider: "bedrock-converse",
      },
    }),
  });
}

export function bedrockReasoningDeltaToLangchainPartialReasoningBlock(
  reasoningContent: Bedrock.ReasoningContentBlockDelta,
  index?: number
): ContentBlock.Reasoning | MessageContentReasoningBlockRedacted {
  const { text, redactedContent, signature } = reasoningContent;
  if (typeof text === "string") {
    return {
      type: "reasoning",
      reasoning: text,
      ...(index !== undefined ? { index } : {}),
    };
  }
  if (typeof signature === "string") {
    return {
      type: "reasoning",
      reasoning: "",
      signature,
      ...(index !== undefined ? { index } : {}),
    };
  }
  if (redactedContent) {
    return {
      type: "reasoning_content",
      redactedContent: Buffer.from(redactedContent).toString("base64"),
    };
  }
  throw new Error("Invalid reasoning content");
}

export function bedrockReasoningBlockToLangchainReasoningBlock(
  reasoningContent: Bedrock.ReasoningContentBlock
): ContentBlock.Reasoning | MessageContentReasoningBlockRedacted {
  const { reasoningText, redactedContent } = reasoningContent;
  if (reasoningText && typeof reasoningText.text === "string") {
    return {
      type: "reasoning",
      reasoning: reasoningText.text,
      ...(typeof reasoningText.signature === "string"
        ? { signature: reasoningText.signature }
        : {}),
    };
  }

  if (redactedContent) {
    return {
      type: "reasoning_content",
      redactedContent: Buffer.from(redactedContent).toString("base64"),
    };
  }
  throw new Error("Invalid reasoning content");
}
