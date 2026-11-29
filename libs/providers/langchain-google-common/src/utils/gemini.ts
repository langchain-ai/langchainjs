import { v4 as uuidv4 } from "@langchain/core/utils/uuid";
import {
  ContentBlock,
  AIMessage,
  AIMessageChunk,
  AIMessageChunkFields,
  BaseMessage,
  BaseMessageChunk,
  BaseMessageFields,
  MessageContent,
  MessageContentComplex,
  MessageContentImageUrl,
  MessageContentText,
  type StandardContentBlockConverter,
  SystemMessage,
  ToolMessage,
  UsageMetadata,
  isAIMessage,
  parseBase64DataUrl,
  isDataContentBlock,
  convertToProviderContentBlock,
  InputTokenDetails,
  OutputTokenDetails,
  ModalitiesTokenDetails,
  HumanMessage,
} from "@langchain/core/messages";
import {
  ChatGeneration,
  ChatGenerationChunk,
  ChatResult,
} from "@langchain/core/outputs";
import { StructuredToolParams } from "@langchain/core/tools";
import { isLangChainTool } from "@langchain/core/utils/function_calling";
import { concat } from "@langchain/core/utils/stream";
import {
  GoogleLLMResponse,
  GoogleAIModelParams,
  GeminiPartText,
  GeminiPartInlineData,
  GeminiPartFileData,
  GeminiPart,
  GeminiRole,
  GeminiContent,
  GenerateContentResponseData,
  GoogleAISafetyHandler,
  GeminiPartFunctionCall,
  GoogleAIAPI,
  GeminiAPIConfig,
  GeminiGroundingSupport,
  GeminiResponseCandidate,
  GeminiLogprobsResult,
  GeminiLogprobsResultCandidate,
  GeminiLogprobsTopCandidate,
  ModalityTokenCount,
  GeminiUrlContextMetadata,
  GoogleSpeechConfig,
  GoogleSpeechConfigSimplified,
  GoogleSpeechSimplifiedLanguage,
  GoogleSpeechVoiceLanguage,
  GoogleSpeechVoice,
  GoogleSpeechSpeakerName,
  GoogleSpeakerVoiceConfig,
  GeminiFunctionDeclaration,
  GeminiGenerationConfig,
  GeminiRequest,
  GeminiSafetySetting,
  GeminiTool,
  GoogleAIModelRequestParams,
  GoogleAIToolType,
  GeminiSearchToolAttributes,
  GooglePlatformType,
} from "../types.js";
import {
  mapGeminiFinishReason,
  toFinishReasonMetadata,
} from "./finish_reason.js";
import { GoogleAISafetyError } from "./safety.js";
import { MediaBlob } from "../experimental/utils/media_core.js";
import { schemaToGeminiParameters } from "./zod_to_gemini_parameters.js";

export interface FunctionCall {
  name: string;
  arguments: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: FunctionCall;
}

export interface FunctionCallRaw {
  name: string;
  arguments: object;
}

export interface ToolCallRaw {
  id: string;
  type: "function";
  function: FunctionCallRaw;
}

export interface DefaultGeminiSafetySettings {
  errorFinish?: string[];
}

export class DefaultGeminiSafetyHandler implements GoogleAISafetyHandler {
  errorFinish = ["SAFETY", "RECITATION", "OTHER"];

  constructor(settings?: DefaultGeminiSafetySettings) {
    this.errorFinish = settings?.errorFinish ?? this.errorFinish;
  }

  handleDataPromptFeedback(
    response: GoogleLLMResponse,
    data: GenerateContentResponseData
  ): GenerateContentResponseData {
    // Check to see if our prompt was blocked in the first place
    const promptFeedback = data?.promptFeedback;
    const blockReason = promptFeedback?.blockReason;
    if (blockReason) {
      throw new GoogleAISafetyError(response, `Prompt blocked: ${blockReason}`);
    }
    return data;
  }

  handleDataFinishReason(
    response: GoogleLLMResponse,
    data: GenerateContentResponseData
  ): GenerateContentResponseData {
    const firstCandidate = data?.candidates?.[0];
    const finishReason = firstCandidate?.finishReason;
    if (this.errorFinish.includes(finishReason)) {
      throw new GoogleAISafetyError(response, `Finish reason: ${finishReason}`);
    }
    return data;
  }

  handleData(
    response: GoogleLLMResponse,
    data: GenerateContentResponseData
  ): GenerateContentResponseData {
    let ret = data;
    ret = this.handleDataPromptFeedback(response, ret);
    ret = this.handleDataFinishReason(response, ret);
    return ret;
  }

  handle(response: GoogleLLMResponse): GoogleLLMResponse {
    let newdata;

    if ("nextChunk" in response.data) {
      // TODO: This is a stream. How to handle?
      newdata = response.data;
    } else if (Array.isArray(response.data)) {
      // If it is an array, try to handle every item in the array
      try {
        newdata = response.data.map((item) => this.handleData(response, item));
      } catch (xx) {
        // oxlint-disable-next-line no-instanceof/no-instanceof
        if (xx instanceof GoogleAISafetyError) {
          throw new GoogleAISafetyError(response, xx.message);
        } else {
          throw xx;
        }
      }
    } else {
      const data = response.data as GenerateContentResponseData;
      newdata = this.handleData(response, data);
    }

    return {
      ...response,
      data: newdata,
    };
  }
}

export interface MessageGeminiSafetySettings extends DefaultGeminiSafetySettings {
  msg?: string;
  forceNewMessage?: boolean;
}

export class MessageGeminiSafetyHandler extends DefaultGeminiSafetyHandler {
  msg: string = "";

  forceNewMessage = false;

  constructor(settings?: MessageGeminiSafetySettings) {
    super(settings);
    this.msg = settings?.msg ?? this.msg;
    this.forceNewMessage = settings?.forceNewMessage ?? this.forceNewMessage;
  }

  setMessage(data: GenerateContentResponseData): GenerateContentResponseData {
    const ret = data;
    if (
      this.forceNewMessage ||
      !data?.candidates?.[0]?.content?.parts?.length
    ) {
      ret.candidates = data.candidates ?? [];
      ret.candidates[0] = data.candidates[0] ?? {};
      ret.candidates[0].content = data.candidates[0].content ?? {};
      ret.candidates[0].content = {
        role: "model",
        parts: [{ text: this.msg }],
      };
    }
    return ret;
  }

  handleData(
    response: GoogleLLMResponse,
    data: GenerateContentResponseData
  ): GenerateContentResponseData {
    try {
      return super.handleData(response, data);
    } catch {
      return this.setMessage(data);
    }
  }
}

const extractMimeType = (
  str: string
): { mimeType: string; data: string } | null => {
  if (str.startsWith("data:")) {
    return {
      mimeType: str.split(":")[1].split(";")[0],
      data: str.split(",")[1],
    };
  }
  return null;
};

/**
 * Infers the MIME type from a URL based on its file extension.
 * This is used as a fallback when the MIME type is not provided.
 *
 * @param url - The URL to infer the MIME type from
 * @returns The inferred MIME type or undefined if it cannot be determined
 */
function inferMimeTypeFromUrl(url: string): string | undefined {
  const mimeTypeMap: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    svg: "image/svg+xml",
    ico: "image/x-icon",
    tiff: "image/tiff",
    tif: "image/tiff",
  };

  try {
    // Extract the pathname from the URL
    const pathname = new URL(url).pathname;
    // Get the file extension (handle query params and fragments)
    const extension = pathname.split(".").pop()?.toLowerCase().split(/[?#]/)[0];
    return extension ? mimeTypeMap[extension] : undefined;
  } catch {
    // If URL parsing fails, try a simple extension extraction
    const match = url.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/);
    if (match) {
      const extension = match[1].toLowerCase();
      return mimeTypeMap[extension];
    }
    return undefined;
  }
}

export function normalizeSpeechConfig(
  config: GoogleSpeechConfig | GoogleSpeechConfigSimplified | undefined
): GoogleSpeechConfig | undefined {
  function isSpeechConfig(
    config: GoogleSpeechConfig | GoogleSpeechConfigSimplified
  ): config is GoogleSpeechConfig {
    return (
      typeof config === "object" &&
      (Object.hasOwn(config, "voiceConfig") ||
        Object.hasOwn(config, "multiSpeakerVoiceConfig"))
    );
  }

  function hasLanguage(
    config: GoogleSpeechConfigSimplified
  ): config is GoogleSpeechSimplifiedLanguage {
    return typeof config === "object" && Object.hasOwn(config, "languageCode");
  }

  function hasVoice(
    config: GoogleSpeechSimplifiedLanguage
  ): config is GoogleSpeechVoiceLanguage {
    return Object.hasOwn(config, "voice");
  }

  if (typeof config === "undefined") {
    return undefined;
  }

  // If this is already a GoogleSpeechConfig, just return it
  if (isSpeechConfig(config)) {
    return config;
  }

  let languageCode: string | undefined;
  let voice: GoogleSpeechVoice;
  if (hasLanguage(config)) {
    languageCode = config.languageCode;
    voice = hasVoice(config) ? config.voice : config.voices;
  } else {
    languageCode = undefined;
    voice = config;
  }

  let ret: GoogleSpeechConfig;

  if (typeof voice === "string") {
    // They just provided the prebuilt voice configuration name. Use it.
    ret = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: voice,
        },
      },
    };
  } else {
    // This is multi-speaker, so we have speaker/name pairs
    // If we have just one (why?), turn it into an array for the moment
    const voices: GoogleSpeechSpeakerName[] = Array.isArray(voice)
      ? voice
      : [voice];
    // Go through all the speaker/name pairs and turn this into the voice config array
    const speakerVoiceConfigs: GoogleSpeakerVoiceConfig[] = voices.map(
      (v: GoogleSpeechSpeakerName): GoogleSpeakerVoiceConfig => ({
        speaker: v.speaker,
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: v.name,
          },
        },
      })
    );
    // Create the multi-speaker voice configuration
    ret = {
      multiSpeakerVoiceConfig: {
        speakerVoiceConfigs,
      },
    };
  }

  if (languageCode) {
    ret.languageCode = languageCode;
  }

  return ret;
}

// From 2026-12-01 Google serves these with Gemini 3.x models
// (2.5-pro -> 3.8-flash, 2.5-flash -> 3.5-flash-lite).
const REROUTED_GEMINI_25_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro"];

export const SKIP_THOUGHT_SIGNATURE_VALIDATOR =
  "skip_thought_signature_validator";

function normalizeGeminiModelName(model?: string): string {
  return model?.toLowerCase().split("/").pop() ?? "";
}

// Only the Gemini API reroutes these; Vertex AI ("gcp") does not.
export function isReroutedGemini25Model(
  model?: string,
  platform?: GooglePlatformType
): boolean {
  return (
    platform !== "gcp" &&
    REROUTED_GEMINI_25_MODELS.includes(normalizeGeminiModelName(model))
  );
}

export function requiresThoughtSignatures(
  model?: string,
  platform?: GooglePlatformType
): boolean {
  const name = normalizeGeminiModelName(model);
  const version = /^gemini-(\d+(?:\.\d+)?)/.exec(name)?.[1];
  return (
    (version !== undefined && Number(version) >= 3) ||
    isReroutedGemini25Model(name, platform)
  );
}

/**
 * Adds Google's placeholder signature to unsigned function calls in the current
 * turn, for models that reject them (e.g. history from older models or built by
 * hand). Only the first call per model turn is patched, matching the Python port.
 */
export function addMissingThoughtSignatures(
  contents: GeminiContent[],
  model?: string,
  platform?: GooglePlatformType
): GeminiContent[] {
  if (!requiresThoughtSignatures(model, platform)) {
    return contents;
  }
  let turnStart = 0;
  for (let i = contents.length - 1; i >= 0; i -= 1) {
    const content = contents[i];
    if (
      content.role === "user" &&
      content.parts.some((part) => "text" in part || "inlineData" in part)
    ) {
      turnStart = i + 1;
      break;
    }
  }
  for (const content of contents.slice(turnStart)) {
    if (content.role !== "model") {
      continue;
    }
    const firstCall = content.parts.find(
      (part): part is GeminiPartFunctionCall => "functionCall" in part
    );
    if (firstCall && !firstCall.thoughtSignature) {
      firstCall.thoughtSignature = SKIP_THOUGHT_SIGNATURE_VALIDATOR;
    }
  }
  return contents;
}

export function getGeminiAPI(config?: GeminiAPIConfig): GoogleAIAPI {
  function messageContentText(
    content: MessageContentText
  ): GeminiPartText | null {
    if (content?.text && content?.text.length > 0) {
      return {
        text: content.text,
      };
    } else {
      return null;
    }
  }

  function messageContentImageUrlData(
    content: MessageContentImageUrl
  ): GeminiPartInlineData | GeminiPartFileData {
    const url: string =
      typeof content.image_url === "string"
        ? content.image_url
        : content.image_url.url;
    if (!url) {
      throw new Error("Missing Image URL");
    }

    const mimeTypeAndData = extractMimeType(url);
    if (mimeTypeAndData) {
      return {
        inlineData: mimeTypeAndData,
      };
    } else {
      // Infer MIME type from URL extension
      const mimeType = inferMimeTypeFromUrl(url) || "image/png";
      return {
        fileData: {
          mimeType,
          fileUri: url,
        },
      };
    }
  }

  function messageContentImageUrl(
    content: MessageContentImageUrl
  ): GeminiPartInlineData | GeminiPartFileData {
    const ret = messageContentImageUrlData(content);
    supplementVideoMetadata(content, ret);
    return ret;
  }

  async function blobToFileData(blob: MediaBlob): Promise<GeminiPartFileData> {
    return {
      fileData: {
        fileUri: blob.path!,
        mimeType: blob.mimetype,
      },
    };
  }

  async function fileUriContentToBlob(
    uri: string
  ): Promise<MediaBlob | undefined> {
    return config?.mediaManager?.getMediaBlob(uri);
  }

  async function messageContentMediaData(
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    content: Record<string, any>
  ): Promise<GeminiPartInlineData | GeminiPartFileData> {
    if ("mimeType" in content && "data" in content) {
      return {
        inlineData: {
          mimeType: content.mimeType,
          data: content.data,
        },
      };
    } else if ("mimeType" in content && "fileUri" in content) {
      return {
        fileData: {
          mimeType: content.mimeType,
          fileUri: content.fileUri,
        },
      };
    } else {
      const uri = content.fileUri;
      const blob = await fileUriContentToBlob(uri);
      if (blob) {
        return await blobToFileData(blob);
      }
    }

    throw new Error(
      `Invalid media content: ${JSON.stringify(content, null, 1)}`
    );
  }

  function supplementVideoMetadata(
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    content: MessageContentImageUrl | Record<string, any>,
    ret: GeminiPartInlineData | GeminiPartFileData
  ): GeminiPartInlineData | GeminiPartFileData {
    // Add videoMetadata if defined
    if ("videoMetadata" in content && typeof ret === "object") {
      ret.videoMetadata = content.videoMetadata;
    }
    return ret;
  }

  async function messageContentMedia(
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    content: Record<string, any>
  ): Promise<GeminiPartInlineData | GeminiPartFileData> {
    const ret = await messageContentMediaData(content);
    supplementVideoMetadata(content, ret);
    return ret;
  }

  function messageContentReasoning(
    content: MessageContentReasoning
  ): GeminiPartText | null {
    if (content?.reasoning && content?.reasoning.length > 0) {
      return {
        text: content.reasoning,
        thought: true,
      };
    } else {
      return null;
    }
  }

  const standardContentBlockConverter: StandardContentBlockConverter<{
    text: GeminiPartText;
    image: GeminiPartFileData | GeminiPartInlineData;
    audio: GeminiPartFileData | GeminiPartInlineData;
    file: GeminiPartFileData | GeminiPartInlineData | GeminiPartText;
  }> = {
    providerName: "Google Gemini",

    fromStandardTextBlock(block) {
      return {
        text: block.text,
      };
    },

    fromStandardImageBlock(block): GeminiPartFileData | GeminiPartInlineData {
      if (block.source_type === "url") {
        const data = parseBase64DataUrl({ dataUrl: block.url });
        if (data) {
          return {
            inlineData: {
              mimeType: data.mime_type,
              data: data.data,
            },
          };
        } else {
          // Infer MIME type from URL if not provided
          let mimeType = block.mime_type;
          if (!mimeType || mimeType === "") {
            mimeType = inferMimeTypeFromUrl(block.url) || "image/png";
          }
          return {
            fileData: {
              mimeType,
              fileUri: block.url,
            },
          };
        }
      }

      if (block.source_type === "base64") {
        return {
          inlineData: {
            mimeType: block.mime_type || "image/png",
            data: block.data,
          },
        };
      }

      throw new Error(`Unsupported source type: ${block.source_type}`);
    },

    fromStandardAudioBlock(block): GeminiPartFileData | GeminiPartInlineData {
      if (block.source_type === "url") {
        const data = parseBase64DataUrl({ dataUrl: block.url });
        if (data) {
          return {
            inlineData: {
              mimeType: data.mime_type,
              data: data.data,
            },
          };
        } else {
          return {
            fileData: {
              mimeType: block.mime_type || "audio/mpeg",
              fileUri: block.url,
            },
          };
        }
      }

      if (block.source_type === "base64") {
        return {
          inlineData: {
            mimeType: block.mime_type || "audio/mpeg",
            data: block.data,
          },
        };
      }

      throw new Error(`Unsupported source type: ${block.source_type}`);
    },

    fromStandardFileBlock(
      block
    ): GeminiPartFileData | GeminiPartInlineData | GeminiPartText {
      if (block.source_type === "text") {
        return {
          text: block.text,
        };
      }
      if (block.source_type === "url") {
        const data = parseBase64DataUrl({ dataUrl: block.url });
        if (data) {
          return {
            inlineData: {
              mimeType: data.mime_type,
              data: data.data,
            },
          };
        } else {
          return {
            fileData: {
              mimeType: block.mime_type || "application/octet-stream",
              fileUri: block.url,
            },
          };
        }
      }

      if (block.source_type === "base64") {
        return {
          inlineData: {
            mimeType: block.mime_type || "application/octet-stream",
            data: block.data,
          },
        };
      }
      throw new Error(`Unsupported source type: ${block.source_type}`);
    },
  };

  /**
   * Converts a ContentBlock.Multimodal block (image, video, audio, file)
   * to the appropriate GeminiPart format.
   *
   * Handles three data record variants:
   *  - DataRecordBase64: has `data` property → GeminiPartInlineData
   *  - DataRecordUrl: has `url` property → GeminiPartFileData (or GeminiPartInlineData for data: URLs)
   *  - DataRecordFileId: has `fileId` property → not directly supported, throws
   */
  function multimodalContentBlockToPart(
    block: ContentBlock.Multimodal.Data,
    defaultMimeType: string
  ): GeminiPartInlineData | GeminiPartFileData {
    if ("data" in block && block.data !== undefined) {
      // DataRecordBase64: inline base64 data
      const data =
        // oxlint-disable-next-line no-instanceof/no-instanceof
        block.data instanceof Uint8Array
          ? btoa(String.fromCharCode(...block.data))
          : block.data;
      return {
        inlineData: {
          mimeType: block.mimeType || defaultMimeType,
          data,
        },
      };
    }

    if ("url" in block && block.url !== undefined) {
      // DataRecordUrl: check if it's a data: URL first
      const parsed = extractMimeType(block.url);
      if (parsed) {
        return {
          inlineData: {
            mimeType: parsed.mimeType,
            data: parsed.data,
          },
        };
      }
      // Regular URL → fileData
      const mimeType =
        block.mimeType || inferMimeTypeFromUrl(block.url) || defaultMimeType;
      return {
        fileData: {
          mimeType,
          fileUri: block.url,
        },
      };
    }

    if ("fileId" in block && block.fileId !== undefined) {
      throw new Error(
        `ContentBlock.Multimodal fileId is not supported by Google Gemini. ` +
          `Use a URL (e.g. gs:// URI) or base64 data instead.`
      );
    }

    throw new Error(
      `Invalid multimodal content block: must have "data", "url", or "fileId" property. ` +
        `Received: ${JSON.stringify(block)}`
    );
  }

  async function messageContentComplexToPart(
    content: MessageContentComplex
  ): Promise<GeminiPart | null> {
    switch (content.type) {
      case "text":
        if ("text" in content) {
          return messageContentText(content as MessageContentText);
        }
        break;
      case "image_url":
        if ("image_url" in content) {
          // Type guard for MessageContentImageUrl
          return messageContentImageUrl(content as MessageContentImageUrl);
        }
        break;
      case "media":
        return await messageContentMedia(content);
      case "reasoning":
        return messageContentReasoning(content as MessageContentReasoning);
      case "input_audio":
        if ("input_audio" in content) {
          return {
            inlineData: {
              mimeType: `audio/${content.input_audio.format}`,
              data: content.input_audio.data,
            },
          };
        }
        break;
      case "image":
        return multimodalContentBlockToPart(
          content as ContentBlock.Multimodal.Image,
          "image/png"
        );
      case "video":
        return multimodalContentBlockToPart(
          content as ContentBlock.Multimodal.Video,
          "video/mp4"
        );
      case "audio":
        return multimodalContentBlockToPart(
          content as ContentBlock.Multimodal.Audio,
          "audio/mpeg"
        );
      case "file":
        return multimodalContentBlockToPart(
          content as ContentBlock.Multimodal.File,
          "application/octet-stream"
        );
      case "text-plain":
        // text-plain blocks can have an inline text property
        if (
          "text" in content &&
          typeof (content as ContentBlock.Multimodal.PlainText).text ===
            "string"
        ) {
          return { text: (content as ContentBlock.Multimodal.PlainText).text! };
        }
        return multimodalContentBlockToPart(
          content as ContentBlock.Multimodal.PlainText,
          "text/plain"
        );
      default:
        throw new Error(
          `Unsupported type "${
            content.type
          }" received while converting message to message parts: ${JSON.stringify(
            content
          )}`
        );
    }
    throw new Error(
      `Cannot coerce "${content.type}" message part into a string.`
    );
  }

  async function messageContentComplexToParts(
    content: MessageContentComplex[]
  ): Promise<(GeminiPart | null)[]> {
    const contents = content.map((m) =>
      isDataContentBlock(m)
        ? convertToProviderContentBlock(m, standardContentBlockConverter)
        : messageContentComplexToPart(m)
    );
    return Promise.all(contents);
  }

  async function messageContentToParts(
    content: MessageContent
  ): Promise<GeminiPart[]> {
    // Convert a string to a text type MessageContent if needed
    const messageContent: MessageContentComplex[] =
      typeof content === "string"
        ? [
            {
              type: "text",
              text: content,
            },
          ]
        : content;

    // Get all of the parts, even those that don't correctly resolve
    const allParts = await messageContentComplexToParts(messageContent);

    // Remove any invalid parts
    const parts: GeminiPart[] = allParts.reduce(
      (acc: GeminiPart[], val: GeminiPart | null | undefined) => {
        if (val) {
          return [...acc, val];
        } else {
          return acc;
        }
      },
      []
    );

    return parts;
  }

  function messageToolCallsToParts(toolCalls: ToolCall[]): GeminiPart[] {
    if (!toolCalls || toolCalls.length === 0) {
      return [];
    }

    return toolCalls.map((tool: ToolCall) => {
      let args = {};
      if (tool?.function?.arguments) {
        const argStr = tool.function.arguments;
        args = JSON.parse(argStr);
      }
      return {
        functionCall: {
          name: tool.function.name,
          args,
        },
      };
    });
  }

  function messageKwargsToParts(kwargs: Record<string, unknown>): GeminiPart[] {
    const ret: GeminiPart[] = [];

    if (kwargs?.tool_calls) {
      ret.push(...messageToolCallsToParts(kwargs.tool_calls as ToolCall[]));
    }

    return ret;
  }

  async function roleMessageToContent(
    role: GeminiRole,
    message: BaseMessage
  ): Promise<GeminiContent[]> {
    const contentParts: GeminiPart[] = await messageContentToParts(
      message.content
    );
    let toolParts: GeminiPart[];
    if (isAIMessage(message) && !!message.tool_calls?.length) {
      toolParts = message.tool_calls.map((toolCall): GeminiPart => ({
        functionCall: {
          name: toolCall.name,
          args: toolCall.args,
        },
      }));
    } else {
      toolParts = messageKwargsToParts(message.additional_kwargs);
    }
    const parts: GeminiPart[] = [...contentParts, ...toolParts];

    // Ensure at least one part exists to prevent Gemini API 400 errors
    // when a message has empty text content and no tool calls.
    // This commonly happens when an AI message with empty content
    // (e.g. during a tool call) is passed back as conversation history.
    if (parts.length === 0) {
      parts.push({ text: "" });
    }

    const signatures: string[] =
      (message?.additional_kwargs?.signatures as string[]) ?? [];
    if (signatures.length === parts.length) {
      for (let co = 0; co < signatures.length; co += 1) {
        const signature = signatures[co];
        if (signature && signature.length > 0) {
          parts[co].thoughtSignature = signature;
        }
      }
    }

    return [
      {
        role,
        parts,
      },
    ];
  }

  async function systemMessageToContent(
    message: SystemMessage
  ): Promise<GeminiContent[]> {
    return config?.useSystemInstruction
      ? roleMessageToContent("system", message)
      : [
          ...(await roleMessageToContent("user", message)),
          ...(await roleMessageToContent("model", new AIMessage("Ok"))),
        ];
  }

  function toolMessageToContent(
    message: ToolMessage,
    prevMessage: BaseMessage
  ): GeminiContent[] {
    const contentStr =
      typeof message.content === "string"
        ? message.content
        : Array.isArray(message.content)
          ? (message.content as ContentBlock[]).reduce(
              (acc: string, content: ContentBlock) => {
                if (content.type === "text") {
                  return acc + content.text;
                } else {
                  return acc;
                }
              },
              ""
            )
          : JSON.stringify(message.content);
    // Hacky :(
    const responseName =
      (isAIMessage(prevMessage) && !!prevMessage.tool_calls?.length
        ? prevMessage.tool_calls[0].name
        : prevMessage.name) ?? message.tool_call_id;
    try {
      const content = JSON.parse(contentStr);
      return [
        {
          role: "function",
          parts: [
            {
              functionResponse: {
                name: responseName,
                response: { content },
              },
            },
          ],
        },
      ];
    } catch (_) {
      return [
        {
          role: "function",
          parts: [
            {
              functionResponse: {
                name: responseName,
                response: { content: contentStr },
              },
            },
          ],
        },
      ];
    }
  }

  async function baseMessageToContent(
    message: BaseMessage,
    prevMessage: BaseMessage | undefined
  ): Promise<GeminiContent[]> {
    if (SystemMessage.isInstance(message)) {
      return systemMessageToContent(message);
    } else if (HumanMessage.isInstance(message)) {
      return roleMessageToContent("user", message);
    } else if (AIMessage.isInstance(message)) {
      return roleMessageToContent("model", message);
    } else if (ToolMessage.isInstance(message)) {
      if (!prevMessage) {
        throw new Error(
          "Tool messages cannot be the first message passed to the model."
        );
      }
      return toolMessageToContent(message, prevMessage);
    } else {
      console.log(`Unsupported message type: ${message.type}`);
      return [];
    }
  }

  type MessageContentReasoning = {
    type: "reasoning";
    reasoning: string;
  };

  function thoughtPartToMessageContent(
    part: GeminiPartText
  ): MessageContentReasoning {
    return {
      type: "reasoning",
      reasoning: part.text,
    };
  }

  function textPartToMessageContent(part: GeminiPartText): MessageContentText {
    return {
      type: "text",
      text: part.text,
    };
  }

  function inlineDataPartToMessageContentImage(
    part: GeminiPartInlineData
  ): MessageContentImageUrl {
    return {
      type: "image_url",
      image_url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`,
    };
  }

  function inlineDataPartToMessageContentMedia(
    part: GeminiPartInlineData
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  ): Record<string, any> {
    return {
      type: "media",
      mimeType: part.inlineData.mimeType,
      data: part.inlineData.data,
    };
  }

  function inlineDataPartToMessageContent(
    part: GeminiPartInlineData
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  ): MessageContentImageUrl | Record<string, any> {
    const mimeType = part?.inlineData?.mimeType ?? "";
    if (mimeType.startsWith("image")) {
      return inlineDataPartToMessageContentImage(part);
    } else {
      return inlineDataPartToMessageContentMedia(part);
    }
  }

  function fileDataPartToMessageContent(
    part: GeminiPartFileData
  ): MessageContentImageUrl {
    return {
      type: "image_url",
      image_url: part.fileData.fileUri,
    };
  }

  function partsToMessageContent(parts: GeminiPart[]): MessageContent {
    return parts
      .map((part: GeminiPart): ContentBlock | null => {
        if (part === undefined || part === null) {
          return null;
        } else if (part.thought) {
          return thoughtPartToMessageContent(part as GeminiPartText);
        } else if ("text" in part) {
          return textPartToMessageContent(part);
        } else if ("inlineData" in part) {
          return inlineDataPartToMessageContent(part) as ContentBlock;
        } else if ("fileData" in part) {
          return fileDataPartToMessageContent(part);
        } else {
          return null;
        }
      })
      .reduce((acc, content) => {
        if (content) {
          acc.push(content);
        }
        return acc;
      }, [] as ContentBlock[]);
  }

  function toolRawToTool(raw: ToolCallRaw): ToolCall {
    return {
      id: raw.id,
      type: raw.type,
      function: {
        name: raw.function.name,
        arguments: JSON.stringify(raw.function.arguments),
      },
    };
  }

  function functionCallPartToToolRaw(
    part: GeminiPartFunctionCall
  ): ToolCallRaw {
    return {
      id: uuidv4().replace(/-/g, ""),
      type: "function",
      function: {
        name: part.functionCall.name,
        arguments: part.functionCall.args ?? {},
      },
    };
  }

  function partsToToolsRaw(parts: GeminiPart[]): ToolCallRaw[] {
    return parts
      .map((part: GeminiPart) => {
        if (part === undefined || part === null) {
          return null;
        } else if ("functionCall" in part) {
          return functionCallPartToToolRaw(part);
        } else {
          return null;
        }
      })
      .reduce((acc, content) => {
        if (content) {
          acc.push(content);
        }
        return acc;
      }, [] as ToolCallRaw[]);
  }

  function toolsRawToTools(raws: ToolCallRaw[]): ToolCall[] {
    return raws.map((raw) => toolRawToTool(raw));
  }

  function responseToGenerateContentResponseData(
    response: GoogleLLMResponse
  ): GenerateContentResponseData {
    if ("nextChunk" in response.data) {
      throw new Error("Cannot convert Stream to GenerateContentResponseData");
    } else if (Array.isArray(response.data)) {
      // Collapse the array of response data as if it was a single one
      return response.data.reduce(
        (
          acc: GenerateContentResponseData,
          val: GenerateContentResponseData
        ): GenerateContentResponseData => {
          // Add all the parts
          // FIXME: Handle other candidates?
          const valParts = val?.candidates?.[0]?.content?.parts ?? [];
          acc.candidates[0].content.parts.push(...valParts);

          // FIXME: Merge promptFeedback and safety settings
          acc.promptFeedback = val.promptFeedback;
          return acc;
        }
      );
    } else {
      return response.data as GenerateContentResponseData;
    }
  }

  function responseToParts(response: GoogleLLMResponse): GeminiPart[] {
    const responseData = responseToGenerateContentResponseData(response);
    const parts = responseData?.candidates?.[0]?.content?.parts ?? [];
    return parts;
  }

  function partToText(part: GeminiPart): string {
    return "text" in part ? part.text : "";
  }

  function responseToString(response: GoogleLLMResponse): string {
    const parts = responseToParts(response);
    const ret: string = parts.reduce((acc, part) => {
      const val = partToText(part);
      return acc + val;
    }, "");
    return ret;
  }

  function safeResponseTo<RetType>(
    response: GoogleLLMResponse,
    responseTo: (response: GoogleLLMResponse) => RetType
  ): RetType {
    const safetyHandler =
      config?.safetyHandler ?? new DefaultGeminiSafetyHandler();
    try {
      const safeResponse = safetyHandler.handle(response);
      return responseTo(safeResponse);
    } catch (xx) {
      // oxlint-disable-next-line no-instanceof/no-instanceof
      if (xx instanceof GoogleAISafetyError) {
        const ret = responseTo(xx.response);
        xx.reply = ret;
      }
      throw xx;
    }
  }

  function safeResponseToString(response: GoogleLLMResponse): string {
    return safeResponseTo(response, responseToString);
  }

  type Logprob = {
    token: string;
    logprob: number;
    bytes: number[];
    top_logprobs?: Omit<Logprob, "top_logprobs">[];
  };

  type LogprobContent = {
    content: Logprob[];
  };

  function logprobResultToLogprob(
    result: GeminiLogprobsResultCandidate
  ): Omit<Logprob, "top_logprobs"> {
    const token = result?.token;
    const logprob = result?.logProbability;
    const encoder = new TextEncoder();
    const bytes = Array.from(encoder.encode(token));
    return {
      token,
      logprob,
      bytes,
    };
  }

  function candidateToLogprobs(
    candidate: GeminiResponseCandidate
  ): LogprobContent | undefined {
    const logprobs: GeminiLogprobsResult = candidate?.logprobsResult;
    const chosenTokens: GeminiLogprobsResultCandidate[] =
      logprobs?.chosenCandidates ?? [];
    const topTokens: GeminiLogprobsTopCandidate[] =
      logprobs?.topCandidates ?? [];
    const content: Logprob[] = [];
    for (let co = 0; co < chosenTokens.length; co += 1) {
      const chosen = chosenTokens[co];
      const top = topTokens[co]?.candidates ?? [];
      const logprob: Logprob = logprobResultToLogprob(chosen);
      logprob.top_logprobs = top.map((l) => logprobResultToLogprob(l));
      content.push(logprob);
    }
    return {
      content,
    };
  }

  function candidateToUrlContextMetadata(
    candidate: GeminiResponseCandidate
  ): GeminiUrlContextMetadata | undefined {
    const retrieval =
      candidate?.urlRetrievalMetadata?.urlRetrievalContexts ?? [];
    const context = candidate?.urlContextMetadata?.urlMetadata ?? [];
    const all = [...retrieval, ...context];
    if (all.length === 0) {
      return undefined;
    } else {
      return {
        urlMetadata: all,
      };
    }
  }

  function addModalityCounts(
    modalityTokenCounts: ModalityTokenCount[],
    details: InputTokenDetails | OutputTokenDetails
  ): void {
    modalityTokenCounts?.forEach((modalityTokenCount) => {
      const { modality, tokenCount } = modalityTokenCount;
      const modalityLc: keyof ModalitiesTokenDetails =
        modality.toLowerCase() as keyof ModalitiesTokenDetails;
      const currentCount = details[modalityLc] ?? 0;
      details[modalityLc] = currentCount + tokenCount;
    });
  }

  function responseToUsageMetadata(
    response: GoogleLLMResponse
  ): UsageMetadata | undefined {
    if ("usageMetadata" in response.data) {
      const data: GenerateContentResponseData = response?.data;
      const usageMetadata = data?.usageMetadata;

      const input_tokens = usageMetadata.promptTokenCount ?? 0;
      const candidatesTokenCount = usageMetadata.candidatesTokenCount ?? 0;
      const thoughtsTokenCount = usageMetadata.thoughtsTokenCount ?? 0;
      const output_tokens = candidatesTokenCount + thoughtsTokenCount;
      const total_tokens =
        usageMetadata.totalTokenCount ?? input_tokens + output_tokens;

      const input_token_details: InputTokenDetails = {};
      addModalityCounts(usageMetadata.promptTokensDetails, input_token_details);
      if (typeof usageMetadata?.cachedContentTokenCount === "number") {
        input_token_details.cache_read = usageMetadata.cachedContentTokenCount;
      }

      const output_token_details: OutputTokenDetails = {};
      addModalityCounts(
        usageMetadata?.candidatesTokensDetails,
        output_token_details
      );
      if (typeof usageMetadata?.thoughtsTokenCount === "number") {
        output_token_details.reasoning = usageMetadata.thoughtsTokenCount;
      }

      const ret: UsageMetadata = {
        input_tokens,
        output_tokens,
        total_tokens,
        input_token_details,
        output_token_details,
      };
      return ret;
    }
    return undefined;
  }

  function responseToGenerationData(
    response: GoogleLLMResponse
  ): GenerateContentResponseData | undefined {
    return Array.isArray(response.data) && response.data[0]
      ? response.data[0]
      : response.data &&
          (response.data as GenerateContentResponseData).candidates
        ? (response.data as GenerateContentResponseData)
        : undefined;
  }

  function responseToFinishReasonMetadata(
    response: GoogleLLMResponse,
    hasToolCalls: boolean
  ) {
    const finishReason =
      responseToGenerationData(response)?.candidates?.[0]?.finishReason;
    return toFinishReasonMetadata(
      mapGeminiFinishReason(
        typeof finishReason === "string" ? finishReason : undefined,
        hasToolCalls
      )
    );
  }

  function responseToGenerationInfo(response: GoogleLLMResponse) {
    const data = responseToGenerationData(response);
    if (!data) {
      return {};
    }

    const finish_reason = data.candidates[0]?.finishReason;

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const ret: Record<string, any> = {
      safety_ratings: data.candidates[0]?.safetyRatings?.map((rating) => ({
        category: rating.category,
        probability: rating.probability,
        probability_score: rating.probabilityScore,
        severity: rating.severity,
        severity_score: rating.severityScore,
      })),
      citation_metadata: data.candidates[0]?.citationMetadata,
      grounding_metadata: data.candidates[0]?.groundingMetadata,
      finish_reason,
      finish_message: data.candidates[0]?.finishMessage,
      url_context_metadata: candidateToUrlContextMetadata(data.candidates[0]),
      avgLogprobs: data.candidates[0]?.avgLogprobs,
      logprobs: candidateToLogprobs(data.candidates[0]),
    };

    // Only add the usage_metadata on the last chunk
    // sent while streaming (see issue 8102).
    if (typeof finish_reason === "string") {
      ret.usage_metadata = responseToUsageMetadata(response);
    }

    return ret;
  }

  function responseToChatGeneration(
    response: GoogleLLMResponse
  ): ChatGenerationChunk {
    const message = partToMessageChunk(responseToParts(response)[0]);
    const finishMetadata = responseToFinishReasonMetadata(
      response,
      ((message as AIMessageChunk).tool_call_chunks?.length ?? 0) > 0
    );
    if (Object.keys(finishMetadata).length > 0) {
      message.response_metadata = {
        ...message.response_metadata,
        ...finishMetadata,
      };
    }
    return new ChatGenerationChunk({
      text: responseToString(response),
      message,
      generationInfo: responseToGenerationInfo(response),
    });
  }

  function safeResponseToChatGeneration(
    response: GoogleLLMResponse
  ): ChatGenerationChunk {
    return safeResponseTo(response, responseToChatGeneration);
  }

  function chunkToString(chunk: BaseMessageChunk): string {
    if (chunk === null) {
      return "";
    } else if (typeof chunk.content === "string") {
      return chunk.content;
    } else if (chunk.content.length === 0) {
      return "";
    } else if (chunk.content[0].type === "text") {
      return chunk.content[0].text as string;
    } else {
      throw new Error(`Unexpected chunk: ${chunk}`);
    }
  }

  function partToMessageChunk(part: GeminiPart): BaseMessageChunk {
    const fields = partsToBaseMessageChunkFields([part]);
    if (typeof fields.content === "string") {
      return new AIMessageChunk(fields);
    } else if (fields.content?.every((item) => item.type === "text")) {
      const newContent = fields.content
        .map((item) => ("text" in item ? item.text : ""))
        .join("");
      return new AIMessageChunk({
        ...fields,
        content: newContent,
        response_metadata: {
          ...fields.response_metadata,
          model_provider: "google-vertexai",
        },
      });
    }
    return new AIMessageChunk(fields);
  }

  function partToChatGeneration(part: GeminiPart): ChatGeneration {
    const message = partToMessageChunk(part);
    const text = partToText(part);
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    const generationInfo: Record<string, any> = {};

    return new ChatGenerationChunk({
      text,
      message,
      generationInfo,
    });
  }

  function groundingSupportByPart(
    groundingSupports?: GeminiGroundingSupport[]
  ): GeminiGroundingSupport[][] {
    const ret: GeminiGroundingSupport[][] = [];

    if (!groundingSupports || groundingSupports.length === 0) {
      return [];
    }

    groundingSupports?.forEach((groundingSupport) => {
      const segment = groundingSupport?.segment;
      const partIndex = segment?.partIndex ?? 0;
      if (ret[partIndex]) {
        ret[partIndex].push(groundingSupport);
      } else {
        ret[partIndex] = [groundingSupport];
      }
    });

    return ret;
  }

  function responseToGroundedChatGenerations(
    response: GoogleLLMResponse
  ): ChatGeneration[] {
    const parts = responseToParts(response);

    if (parts.length === 0) {
      return [];
    }

    // Citation and grounding information connected to each part / ChatGeneration
    // to make sure they are available in downstream filters.
    const candidate = (response?.data as GenerateContentResponseData)
      ?.candidates?.[0];
    const groundingMetadata = candidate?.groundingMetadata;
    const citationMetadata = candidate?.citationMetadata;
    const groundingParts = groundingSupportByPart(
      groundingMetadata?.groundingSupports
    );

    const ret = parts.map((part, index) => {
      const gen = partToChatGeneration(part);
      if (!gen.generationInfo) {
        gen.generationInfo = {};
      }
      if (groundingMetadata) {
        gen.generationInfo.groundingMetadata = groundingMetadata;
        const groundingPart = groundingParts[index];
        if (groundingPart) {
          gen.generationInfo.groundingSupport = groundingPart;
        }
      }
      if (citationMetadata) {
        gen.generationInfo.citationMetadata = citationMetadata;
      }
      return gen;
    });

    return ret;
  }

  type GenerationTypes = {
    content: ChatGeneration[];
    reasoning: ChatGeneration[];
  };

  function combineContent(
    gen: ChatGeneration[],
    forceComplex: boolean = false
  ): MessageContent {
    const allString = gen.every(
      (item) => typeof item.message.content === "string"
    );
    if (allString && !forceComplex) {
      // Everything is a string, and we don't want to force it to return
      // MessageContentComplex[], so concatenate the content into one string
      return gen.map((item) => item.message.content).join("");
    } else {
      // We either have complex types, or we want to force them, so turn
      // it into an array of complex types.
      const ret: ContentBlock[] = [];
      gen.forEach((item) => {
        if (typeof item.message.content === "string") {
          // If this is a string, turn it into a text type
          ret.push({
            type: "text",
            text: item.message.content,
          });
        } else {
          // Otherwise, add all the complex types to what we're returning
          item.message.content.forEach((c) => {
            ret.push(c);
          });
        }
      });
      return ret;
    }
  }

  function combineText(gen: ChatGeneration[]): string {
    return gen.map((item) => item.text ?? "").join("");
  }

  /*
   * We don't really need the entire AIMessageChunk here, but it is
   * a conventient way to combine all the Tool Calling information.
   */
  function combineToolCalls(gen: ChatGeneration[]): AIMessageChunk {
    let ret = new AIMessageChunk("");

    gen.forEach((item: ChatGeneration) => {
      const message: AIMessageChunk = item?.message as AIMessageChunk;
      ret = concat(ret, message);
    });

    return ret;
  }

  function combineAdditionalKwargs(
    gen: ChatGeneration[]
  ): Record<string, unknown> {
    const ret: Record<string, unknown> = {};

    gen.forEach((item: ChatGeneration) => {
      const message: AIMessageChunk = item?.message as AIMessageChunk;
      const kwargs = message?.additional_kwargs ?? {};
      const keys = Object.keys(kwargs);
      keys.forEach((key) => {
        const value = kwargs[key];
        if (
          Object.hasOwn(ret, key) &&
          Array.isArray(ret[key]) &&
          Array.isArray(value)
        ) {
          (ret[key] as Array<unknown>).push(...value);
        } else {
          ret[key] = value;
        }
      });
    });

    return ret;
  }

  function combineGenerations(
    generations: ChatGeneration[],
    response: GoogleLLMResponse
  ): ChatGeneration[] {
    const gen: GenerationTypes = splitGenerationTypes(generations, response);
    const combinedContent: MessageContent = combineContent(gen.content);
    const combinedText = combineText(gen.content);
    const combinedToolCalls = combineToolCalls(gen.content);
    const kwargs = combineAdditionalKwargs(gen.content);
    const lastContent = gen.content[gen.content.length - 1];

    // Add usage metadata
    const usage_metadata = responseToUsageMetadata(response);

    // Add thinking / reasoning
    // if (gen.reasoning && gen.reasoning.length > 0) {
    //   kwargs.reasoning_content = combineContent(gen.reasoning, true);
    // }

    // Build the message and the generation chunk to return
    const message = new AIMessageChunk({
      content: combinedContent,
      additional_kwargs: kwargs,
      response_metadata: {
        model_provider: "google-vertexai",
        ...responseToFinishReasonMetadata(
          response,
          (combinedToolCalls.tool_calls?.length ?? 0) > 0
        ),
      },
      usage_metadata,
      tool_calls: combinedToolCalls.tool_calls,
      invalid_tool_calls: combinedToolCalls.invalid_tool_calls,
    });
    return [
      new ChatGenerationChunk({
        message,
        text: combinedText,
        generationInfo: lastContent.generationInfo,
      }),
    ];
  }

  function splitGenerationTypes(
    generations: ChatGeneration[],
    _response: GoogleLLMResponse
  ): GenerationTypes {
    const content: ChatGeneration[] = [];
    const reasoning: ChatGeneration[] = [];

    generations.forEach((gen) => {
      if (gen?.generationInfo?.thought) {
        reasoning.push(gen);
      } else {
        content.push(gen);
      }
    });

    return {
      content,
      reasoning,
    };
  }

  /**
   * Although this returns an array, only the first (or maybe last)
   * element in the array is used. So we need to combine them into
   * just one element that contains everything we need.
   * @param response
   */
  function responseToChatGenerations(
    response: GoogleLLMResponse
  ): ChatGeneration[] {
    const generations = responseToGroundedChatGenerations(response);

    if (generations.length === 0) {
      return [];
    }

    const ret = combineGenerations(generations, response);

    // Add logprobs information to the message
    const candidate = (response?.data as GenerateContentResponseData)
      ?.candidates?.[0];
    const avgLogprobs = candidate?.avgLogprobs;
    const logprobs = candidateToLogprobs(candidate);
    if (logprobs) {
      ret[0].message.response_metadata = {
        model_provider: "google-vertexai",
        ...ret[0].message.response_metadata,
        logprobs,
        avgLogprobs,
      };
    }

    return ret;
  }

  function responseToBaseMessageFields(
    response: GoogleLLMResponse
  ): BaseMessageFields {
    const parts = responseToParts(response);
    return partsToBaseMessageChunkFields(parts);
  }

  function partsToSignatures(parts: GeminiPart[]): string[] {
    return parts.map((part: GeminiPart) => part?.thoughtSignature ?? "");
  }

  function partsToBaseMessageChunkFields(
    parts: GeminiPart[]
  ): AIMessageChunkFields {
    const fields: AIMessageChunkFields = {
      content: partsToMessageContent(parts),
      tool_call_chunks: [],
      tool_calls: [],
      invalid_tool_calls: [],
      response_metadata: {
        model_provider: "google-vertexai",
      },
    };
    fields.additional_kwargs = {};

    const rawTools = partsToToolsRaw(parts);
    if (rawTools.length > 0) {
      const tools = toolsRawToTools(rawTools);
      for (const tool of tools) {
        fields.tool_call_chunks?.push({
          name: tool.function.name,
          args: tool.function.arguments,
          id: tool.id,
          type: "tool_call_chunk",
        });

        try {
          fields.tool_calls?.push({
            name: tool.function.name,
            args: JSON.parse(tool.function.arguments),
            id: tool.id,
          });
          // oxlint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (e: any) {
          fields.invalid_tool_calls?.push({
            name: tool.function.name,
            args: tool.function.arguments,
            id: tool.id,
            error: e.message,
            type: "invalid_tool_call",
          });
        }
      }
      fields.additional_kwargs.tool_calls = tools;
    }

    fields.additional_kwargs.signatures = partsToSignatures(parts);

    return fields;
  }

  function responseToBaseMessage(response: GoogleLLMResponse): BaseMessage {
    const fields = responseToBaseMessageFields(response);
    return new AIMessage(fields);
  }

  function safeResponseToBaseMessage(response: GoogleLLMResponse): BaseMessage {
    return safeResponseTo(response, responseToBaseMessage);
  }

  function responseToChatResult(response: GoogleLLMResponse): ChatResult {
    const generations = responseToChatGenerations(response);
    return {
      generations,
      llmOutput: responseToGenerationInfo(response),
    };
  }

  function safeResponseToChatResult(response: GoogleLLMResponse): ChatResult {
    return safeResponseTo(response, responseToChatResult);
  }

  function inputType(
    input: MessageContent | BaseMessage[]
  ): "MessageContent" | "BaseMessageArray" {
    if (typeof input === "string") {
      return "MessageContent";
    } else {
      const firstItem: BaseMessage | MessageContentComplex = input[0];
      if (Object.hasOwn(firstItem, "content")) {
        return "BaseMessageArray";
      } else {
        return "MessageContent";
      }
    }
  }

  async function formatMessageContents(
    input: MessageContent,
    _parameters: GoogleAIModelParams
  ): Promise<GeminiContent[]> {
    const parts = await messageContentToParts!(input);
    const contents: GeminiContent[] = [
      {
        role: "user", // Required by Vertex AI
        parts,
      },
    ];
    return contents;
  }

  async function formatBaseMessageContents(
    input: BaseMessage[],
    parameters: GoogleAIModelParams
  ): Promise<GeminiContent[]> {
    const inputPromises: Promise<GeminiContent[]>[] = input.map((msg, i) =>
      baseMessageToContent!(msg, input[i - 1])
    );
    const inputs = await Promise.all(inputPromises);

    const contents = inputs.reduce((acc, cur) => {
      // Filter out the system content
      if (cur.every((content) => content.role === "system")) {
        return acc;
      }

      // Combine adjacent function messages
      if (
        cur[0]?.role === "function" &&
        acc.length > 0 &&
        acc[acc.length - 1].role === "function"
      ) {
        acc[acc.length - 1].parts = [
          ...acc[acc.length - 1].parts,
          ...cur[0].parts,
        ];
      } else {
        acc.push(...cur);
      }

      return acc;
    }, [] as GeminiContent[]);
    return addMissingThoughtSignatures(
      contents,
      parameters.modelName ?? parameters.model,
      config?.platform
    );
  }

  async function formatContents(
    input: MessageContent | BaseMessage[],
    parameters: GoogleAIModelRequestParams
  ): Promise<GeminiContent[]> {
    const it = inputType(input);
    switch (it) {
      case "MessageContent":
        return formatMessageContents(input as MessageContent, parameters);
      case "BaseMessageArray":
        return formatBaseMessageContents(input as BaseMessage[], parameters);
      default:
        throw new Error(`Unknown input type "${it}": ${input}`);
    }
  }

  function formatGenerationConfig(
    parameters: GoogleAIModelRequestParams
  ): GeminiGenerationConfig {
    const ret: GeminiGenerationConfig = {
      temperature: parameters.temperature,
      topK: parameters.topK,
      topP: parameters.topP,
      seed: parameters.seed,
      presencePenalty: parameters.presencePenalty,
      frequencyPenalty: parameters.frequencyPenalty,
      maxOutputTokens: parameters.maxOutputTokens,
      stopSequences: parameters.stopSequences,
      responseMimeType: parameters.responseSchema
        ? "application/json"
        : parameters.responseMimeType,
      responseSchema: parameters.responseSchema,
      responseModalities: parameters.responseModalities,
      speechConfig: normalizeSpeechConfig(parameters.speechConfig),
    };

    // Add the logprobs if explicitly set
    if (typeof parameters.logprobs !== "undefined") {
      ret.responseLogprobs = parameters.logprobs;
      if (
        parameters.logprobs &&
        typeof parameters.topLogprobs !== "undefined"
      ) {
        ret.logprobs = parameters.topLogprobs;
      }
    }

    // Add thinking configuration if explicitly set
    // Note that you cannot have thinkingBudget set to 0 and includeThoughts true
    if (
      typeof parameters.maxReasoningTokens !== "undefined" ||
      typeof parameters.thinkingLevel !== "undefined" ||
      typeof parameters.reasoningLevel !== "undefined"
    ) {
      ret.thinkingConfig = {};

      // On the Gemini API, gemini-2.5-flash is served by gemini-3.5-flash-lite,
      // which rejects thinkingBudget 0 but already defaults to minimal thinking.
      const omitZeroBudget =
        parameters.maxReasoningTokens === 0 &&
        config?.platform !== "gcp" &&
        normalizeGeminiModelName(parameters.modelName ?? parameters.model) ===
          "gemini-2.5-flash";
      if (
        typeof parameters.maxReasoningTokens !== "undefined" &&
        !omitZeroBudget
      ) {
        const includeThoughts = parameters.maxReasoningTokens !== 0;
        ret.thinkingConfig.thinkingBudget = parameters.maxReasoningTokens;
        ret.thinkingConfig.includeThoughts = includeThoughts;
      }

      // Map reasoningLevel to thinkingLevel if provided
      if (typeof parameters.reasoningLevel !== "undefined") {
        const levelMap: Record<string, string> = {
          minimal: "MINIMAL",
          low: "LOW",
          medium: "MEDIUM",
          high: "HIGH",
        };
        ret.thinkingConfig.thinkingLevel = levelMap[parameters.reasoningLevel];
      }

      // Direct thinkingLevel takes precedence over reasoningLevel
      if (typeof parameters.thinkingLevel !== "undefined") {
        ret.thinkingConfig.thinkingLevel = parameters.thinkingLevel;
      }

      if (Object.keys(ret.thinkingConfig).length === 0) {
        delete ret.thinkingConfig;
      }
    }

    // Remove any undefined properties, so we don't send them
    let attribute: keyof GeminiGenerationConfig;
    for (attribute in ret) {
      if (ret[attribute] === undefined) {
        delete ret[attribute];
      }
    }

    return ret;
  }

  function formatSafetySettings(
    parameters: GoogleAIModelRequestParams
  ): GeminiSafetySetting[] {
    return parameters.safetySettings ?? [];
  }

  async function formatBaseMessageSystemInstruction(
    input: BaseMessage[]
  ): Promise<GeminiContent> {
    let ret = {} as GeminiContent;
    for (let index = 0; index < input.length; index += 1) {
      const message = input[index];
      if (message.getType() === "system") {
        // For system types, we only want it if it is the first message,
        // if it appears anywhere else, it should be an error.
        if (index === 0) {
          ret = (await baseMessageToContent!(message, undefined))[0];
        } else {
          throw new Error(
            "System messages are only permitted as the first passed message."
          );
        }
      }
    }

    return ret;
  }

  async function formatSystemInstruction(
    input: MessageContent | BaseMessage[]
  ): Promise<GeminiContent> {
    if (!config?.useSystemInstruction) {
      return {} as GeminiContent;
    }

    const it = inputType(input);
    switch (it) {
      case "BaseMessageArray":
        return formatBaseMessageSystemInstruction(input as BaseMessage[]);
      default:
        return {} as GeminiContent;
    }
  }

  function structuredToolToFunctionDeclaration(
    tool: StructuredToolParams
  ): GeminiFunctionDeclaration {
    const jsonSchema = schemaToGeminiParameters(tool.schema);
    return {
      name: tool.name,
      description: tool.description ?? `A function available to call.`,
      parameters: jsonSchema,
    };
  }

  function searchToolName(tool: GeminiTool): string | undefined {
    for (const name of GeminiSearchToolAttributes) {
      if (name in tool) {
        return name;
      }
    }
    return undefined;
  }

  function cleanGeminiTool(tool: GeminiTool): GeminiTool {
    const orig = searchToolName(tool);
    const adj = config?.googleSearchToolAdjustment;
    if (orig && adj && adj !== orig) {
      return {
        [adj as string]: {},
      };
    } else {
      return tool;
    }
  }

  function formatTools(parameters: GoogleAIModelRequestParams): GeminiTool[] {
    const tools: GoogleAIToolType[] | undefined = parameters?.tools;
    if (!tools || tools.length === 0) {
      return [];
    }

    // Group all LangChain tools into a single functionDeclarations array.
    // Gemini Tools may be normalized to different tool names
    const langChainTools: StructuredToolParams[] = [];
    const otherTools: GeminiTool[] = [];
    tools.forEach((tool) => {
      if (isLangChainTool(tool)) {
        langChainTools.push(tool);
      } else {
        otherTools.push(cleanGeminiTool(tool as GeminiTool));
      }
    });

    const result: GeminiTool[] = [...otherTools];

    if (langChainTools.length > 0) {
      result.push({
        functionDeclarations: langChainTools.map(
          structuredToolToFunctionDeclaration
        ),
      });
    }

    return result;
  }

  /**
   * Checks whether the tools array contains a mix of server-side built-in
   * tools (e.g. googleSearch, codeExecution) and function declarations.
   * The Gemini API requires `toolConfig.includeServerSideToolInvocations`
   * in that case, otherwise it returns HTTP 400.
   * See https://ai.google.dev/gemini-api/docs/tool-combination
   */
  function mixesBuiltinAndFunctionTools(tools: GeminiTool[]): boolean {
    let hasBuiltin = false;
    let hasFunctionDeclarations = false;
    for (const tool of tools) {
      if (tool.functionDeclarations && tool.functionDeclarations.length > 0) {
        hasFunctionDeclarations = true;
      } else {
        hasBuiltin = true;
      }
      if (hasBuiltin && hasFunctionDeclarations) {
        return true;
      }
    }
    return false;
  }

  function formatToolConfig(
    parameters: GoogleAIModelRequestParams,
    tools?: GeminiTool[]
  ): GeminiRequest["toolConfig"] | undefined {
    const needsServerSideToolInvocations =
      tools && tools.length > 1 && mixesBuiltinAndFunctionTools(tools);

    let config: GeminiRequest["toolConfig"] | undefined;

    if (parameters.tool_choice && typeof parameters.tool_choice === "string") {
      const mode = (() => {
        switch (parameters.tool_choice) {
          case "auto":
            return "AUTO";
          case "any":
            return "ANY";
          case "none":
            return "NONE";
          default:
            return undefined;
        }
      })();

      if (mode) {
        config = {
          functionCallingConfig: {
            mode,
            allowedFunctionNames: parameters.allowed_function_names,
          },
        };
      } else {
        // force tool choice to be a single function name in case of structured output
        config = {
          functionCallingConfig: {
            mode: "ANY",
            allowedFunctionNames: [parameters.tool_choice],
          },
        };
      }
    }

    if (needsServerSideToolInvocations) {
      config = config ?? {};
      config.includeServerSideToolInvocations = true;
    }

    return config;
  }

  async function formatData(
    input: unknown,
    parameters: GoogleAIModelRequestParams
  ): Promise<GeminiRequest> {
    const typedInput = input as MessageContent | BaseMessage[];
    const contents = await formatContents(typedInput, parameters);
    const generationConfig = formatGenerationConfig(parameters);
    const tools = formatTools(parameters);
    const toolConfig = formatToolConfig(parameters, tools);
    const safetySettings = formatSafetySettings(parameters);
    const systemInstruction = await formatSystemInstruction(typedInput);

    const ret: GeminiRequest = {
      contents,
      generationConfig,
    };
    if (tools && tools.length) {
      ret.tools = tools;
    }
    if (toolConfig) {
      ret.toolConfig = toolConfig;
    }
    if (safetySettings && safetySettings.length) {
      ret.safetySettings = safetySettings;
    }
    if (
      systemInstruction?.role &&
      systemInstruction?.parts &&
      systemInstruction?.parts?.length
    ) {
      ret.systemInstruction = systemInstruction;
    }
    if (parameters.cachedContent) {
      ret.cachedContent = parameters.cachedContent;
    }
    if (parameters.labels && Object.keys(parameters.labels).length > 0) {
      ret.labels = parameters.labels;
    }
    return ret;
  }

  return {
    messageContentToParts,
    baseMessageToContent,
    responseToString: safeResponseToString,
    responseToChatGeneration: safeResponseToChatGeneration,
    chunkToString,
    responseToBaseMessage: safeResponseToBaseMessage,
    responseToChatResult: safeResponseToChatResult,
    formatData,
  };
}

export function validateGeminiParams(params: GoogleAIModelParams): void {
  if (params.maxOutputTokens && params.maxOutputTokens < 0) {
    throw new Error("`maxOutputTokens` must be a positive integer");
  }
  if (typeof params.maxReasoningTokens !== "undefined") {
    if (typeof params.maxOutputTokens !== "undefined") {
      if (params.maxReasoningTokens >= params.maxOutputTokens) {
        throw new Error(
          "`maxOutputTokens` must be greater than `maxReasoningTokens`"
        );
      }
    }
  }

  if (
    params.temperature &&
    (params.temperature < 0 || params.temperature > 2)
  ) {
    throw new Error("`temperature` must be in the range of [0.0,2.0]");
  }

  if (params.topP && (params.topP < 0 || params.topP > 1)) {
    throw new Error("`topP` must be in the range of [0.0,1.0]");
  }

  if (params.topK && params.topK < 0) {
    throw new Error("`topK` must be a positive integer");
  }
}

export function isModelGemini(modelName: string): boolean {
  return modelName.toLowerCase().startsWith("gemini");
}

export function isModelGemma(modelName: string): boolean {
  return modelName.toLowerCase().startsWith("gemma");
}
