import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
  ChatMessage,
  HumanMessage,
  MessageContentText,
  SystemMessage,
  ToolMessage,
  UsageMetadata,
} from "@langchain/core/messages";
import type {
  Message as OllamaMessage,
  ToolCall as OllamaToolCall,
} from "ollama";
import { v4 as uuidv4 } from "@langchain/core/utils/uuid";

export function convertOllamaMessagesToLangChain(
  messages: OllamaMessage,
  extra?: {
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    responseMetadata?: Record<string, any>;
    usageMetadata?: UsageMetadata;
  }
): AIMessageChunk {
  return new AIMessageChunk({
    content: messages.content ?? "",
    additional_kwargs:
      messages.thinking && messages.thinking !== ""
        ? { reasoning_content: messages.thinking }
        : {},
    tool_call_chunks: messages.tool_calls?.map((tc) => ({
      name: tc.function.name,
      args: JSON.stringify(tc.function.arguments),
      type: "tool_call_chunk",
      index: 0,
      id: uuidv4(),
    })),
    response_metadata: {
      ...extra?.responseMetadata,
      model_provider: "ollama",
    },
    usage_metadata: extra?.usageMetadata,
  });
}

function extractBase64FromDataUrl(dataUrl: string): string {
  const match = dataUrl.match(/^data:.*?;base64,(.*)$/);
  return match ? match[1] : "";
}

function convertAMessagesToOllama(messages: AIMessage): OllamaMessage[] {
  if (typeof messages.content === "string") {
    if (messages.tool_calls?.length) {
      const toolCalls: OllamaToolCall[] = messages.tool_calls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: {
          name: tc.name,
          arguments: tc.args,
        },
      }));
      return [
        {
          role: "assistant",
          content: messages.content,
          tool_calls: toolCalls,
        },
      ];
    }
    return [
      {
        role: "assistant",
        content: messages.content,
      },
    ];
  }

  const textFields = messages.content.filter(
    (c) => c.type === "text" && typeof c.text === "string"
  );
  const textMessages = (textFields as MessageContentText[]).map((c) => ({
    role: "assistant",
    content: c.text,
  }));
  let toolCallMsgs: OllamaMessage | undefined;

  if (
    messages.content.find((c) => c.type === "tool_use") &&
    messages.tool_calls?.length
  ) {
    // `tool_use` content types are accepted if the message has tool calls
    const toolCalls: OllamaToolCall[] | undefined = messages.tool_calls?.map(
      (tc) => ({
        id: tc.id,
        type: "function",
        function: {
          name: tc.name,
          arguments: tc.args,
        },
      })
    );

    if (toolCalls) {
      toolCallMsgs = {
        role: "assistant",
        tool_calls: toolCalls,
        content: "",
      };
    }
  } else if (
    messages.content.find((c) => c.type === "tool_use") &&
    !messages.tool_calls?.length
  ) {
    throw new Error(
      "'tool_use' content type is not supported without tool calls."
    );
  }

  return [...textMessages, ...(toolCallMsgs ? [toolCallMsgs] : [])];
}

function convertHumanGenericMessagesToOllama(
  message: HumanMessage | ChatMessage
): OllamaMessage[] {
  if (typeof message.content === "string") {
    return [
      {
        role: "user",
        content: message.content,
      },
    ];
  }
  return message.content.map((c) => {
    if (c.type === "text" && typeof c.text === "string") {
      return {
        role: "user",
        content: c.text,
      };
    } else if (c.type === "image") {
      if (typeof c.data === "string") {
        return { role: "user", content: "", images: [c.data] };
      }
      if (
        ArrayBuffer.isView(c.data) &&
        Object.prototype.toString.call(c.data) === "[object Uint8Array]"
      ) {
        // The Ollama SDK encodes binary data, including byte-array subviews.
        return { role: "user", content: "", images: [c.data as Uint8Array] };
      }
      if (typeof c.url === "string") {
        const data = extractBase64FromDataUrl(c.url);
        if (data) {
          return { role: "user", content: "", images: [data] };
        }
      }
      throw new Error(
        "Ollama only supports images with base64 data or Uint8Array data, including base64 data URLs. HTTP URLs and file IDs are not supported."
      );
    } else if (c.type === "image_url") {
      if (typeof c.image_url === "string") {
        return {
          role: "user",
          content: "",
          images: [extractBase64FromDataUrl(c.image_url)],
        };
      } else if (
        typeof c.image_url === "object" &&
        c.image_url !== null &&
        "url" in c.image_url &&
        c.image_url.url &&
        typeof c.image_url.url === "string"
      ) {
        return {
          role: "user",
          content: "",
          images: [extractBase64FromDataUrl(c.image_url.url)],
        };
      }
    }
    throw new Error(`Unsupported content type: ${c.type}`);
  });
}

function convertSystemMessageToOllama(message: SystemMessage): OllamaMessage[] {
  if (typeof message.content === "string") {
    return [
      {
        role: "system",
        content: message.content,
      },
    ];
  } else if (
    message.content.every(
      (c) => c.type === "text" && typeof c.text === "string"
    )
  ) {
    return (message.content as MessageContentText[]).map((c) => ({
      role: "system",
      content: c.text,
    }));
  } else {
    throw new Error(
      `Unsupported content type(s): ${message.content
        .map((c) => c.type)
        .join(", ")}`
    );
  }
}

function convertToolMessageToOllama(message: ToolMessage): OllamaMessage[] {
  if (typeof message.content !== "string") {
    throw new Error("Non string tool message content is not supported");
  }
  return [
    {
      role: "tool",
      content: message.content,
    },
  ];
}

export function convertToOllamaMessages(
  messages: BaseMessage[]
): OllamaMessage[] {
  return messages.flatMap((msg) => {
    if (HumanMessage.isInstance(msg) || ChatMessage.isInstance(msg)) {
      return convertHumanGenericMessagesToOllama(msg);
    } else if (AIMessage.isInstance(msg)) {
      return convertAMessagesToOllama(msg);
    } else if (SystemMessage.isInstance(msg)) {
      return convertSystemMessageToOllama(msg);
    } else if (ToolMessage.isInstance(msg)) {
      return convertToolMessageToOllama(msg);
    } else {
      throw new Error(`Unsupported message type: ${msg._getType()}`);
    }
  });
}
