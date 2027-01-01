import { AIMessage } from "../ai.js";
import { ContentBlock } from "../content/index.js";
import type { StandardContentBlockTranslator } from "./index.js";
import type { FinishReason } from "../../language_models/event.js";
import {
  _isContentBlock,
  _isObject,
  _isString,
  _mapFinishReason,
} from "./utils.js";

function convertToV1FromChatGoogleMessage(
  message: AIMessage
): Array<ContentBlock.Standard> {
  // see `libs/providers/langchain-google-genai/src/utils/common.ts:mapGenerateContentResultToChatResult
  function* iterateContent(): Iterable<ContentBlock.Standard> {
    const content =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content;
    for (const block of content) {
      if (_isContentBlock(block, "text") && _isString(block.text)) {
        yield { type: "text", text: block.text };
        continue;
      } else if (
        _isContentBlock(block, "thinking") &&
        _isString(block.thinking)
      ) {
        // Handle Google's thinking blocks (converted from Gemini's thought property)
        yield {
          type: "reasoning",
          reasoning: block.thinking,
          ...(block.signature ? { signature: block.signature } : {}),
        };
        continue;
      } else if (
        _isContentBlock(block, "inlineData") &&
        _isObject(block.inlineData) &&
        _isString(block.inlineData.mimeType) &&
        _isString(block.inlineData.data)
      ) {
        yield {
          type: "file",
          mimeType: block.inlineData.mimeType,
          data: block.inlineData.data,
        };
        continue;
      } else if (
        _isContentBlock(block, "functionCall") &&
        _isObject(block.functionCall) &&
        _isString(block.functionCall.name) &&
        _isObject(block.functionCall.args)
      ) {
        yield {
          type: "tool_call",
          id: message.id,
          name: block.functionCall.name,
          args: block.functionCall.args,
        };
        continue;
      } else if (_isContentBlock(block, "functionResponse")) {
        yield { type: "non_standard", value: block };
        continue;
      } else if (
        _isContentBlock(block, "fileData") &&
        _isObject(block.fileData) &&
        _isString(block.fileData.mimeType) &&
        _isString(block.fileData.fileUri)
      ) {
        yield {
          type: "file",
          mimeType: block.fileData.mimeType,
          fileId: block.fileData.fileUri,
        };
        continue;
      } else if (_isContentBlock(block, "executableCode")) {
        yield { type: "non_standard", value: block };
        continue;
      } else if (_isContentBlock(block, "codeExecutionResult")) {
        yield { type: "non_standard", value: block };
        continue;
      }
      yield { type: "non_standard", value: block };
    }
  }
  return Array.from(iterateContent());
}

export const ChatGoogleGenAITranslator: StandardContentBlockTranslator = {
  translateContent: convertToV1FromChatGoogleMessage,
  translateContentChunk: convertToV1FromChatGoogleMessage,
  translateFinishReason: translateGeminiFinishReason,
};

const GEMINI_FINISH_REASONS: Readonly<Record<string, FinishReason>> = {
  stop: "stop",
  max_tokens: "length",
  safety: "refusal",
  blocklist: "refusal",
  prohibited_content: "refusal",
  recitation: "content_filter",
  language: "content_filter",
  spii: "content_filter",
  image_safety: "content_filter",
  image_prohibited_content: "content_filter",
  image_recitation: "content_filter",
  escalation: "content_filter",
  pup_limited_disabled: "content_filter",
  malformed_function_call: "error",
  malformed_response: "error",
};

/**
 * Maps Gemini's finish reason onto the standard finish reason. LangChain.js
 * stores it as `finishReason`, LangChain Python as `finish_reason`; both use
 * the upper-case enum name.
 * @internal
 */
export function translateGeminiFinishReason(
  metadata: Record<string, unknown>
): FinishReason | undefined {
  const raw = metadata.finish_reason ?? metadata.finishReason;
  if (typeof raw !== "string") return undefined;
  return _mapFinishReason(
    raw.toLowerCase().replace(/-/g, "_"),
    GEMINI_FINISH_REASONS
  );
}
