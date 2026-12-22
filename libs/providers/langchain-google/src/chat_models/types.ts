/* oxlint-disable @typescript-eslint/no-namespace */

import type { InteropZodType } from "@langchain/core/utils/types";
import type { SerializableSchema } from "@langchain/core/utils/standard_schema";
import type {
  BaseChatModelParams,
  BaseChatModelCallOptions,
  BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import type { AsyncCaller } from "@langchain/core/utils/async_caller";
import type { ApiClient } from "../clients/index.js";
import type { GenContent as GenContentNamespace } from "./api_types/generate_content.js";
import type { Interactions as InteractionsNamespace } from "../api_types/interactions.js";
import type { GooglePlatformType } from "../utils/connection.js";
import type { LowercaseLiteral, Prettify } from "../utils/misc.js";
import type { GoogleChatApiHandler } from "./handlers/base.js";

export interface BaseChatGoogleFields {
  /**
   * The temperature is used for sampling during response generation, which
   * occurs when topP and topK are applied. Temperature controls the degree of
   * randomness in token selection. Lower temperatures are good for prompts that
   * require a less open-ended or creative response, while higher temperatures
   * can lead to more diverse or creative results.
   *
   * Specify a lower value for less random responses and a higher value for more
   * random responses.
   */
  temperature?: number;

  /**
   * Top-P changes how the model selects tokens for output. Tokens are selected
   * from the most probable to least probable until the sum of their
   * probabilities equals the top-P value.
   *
   * Specify a lower value for less random responses and a higher value for more
   * random responses.
   */
  topP?: number;

  /**
   * Top-K changes how the model selects tokens for output. A top-K of 1 means
   * the selected token is the most probable among all tokens in the model's
   * vocabulary (also called greedy decoding), while a top-K of 3 means that the
   * next token is selected from among the 3 most probable tokens (using
   * temperature).
   */
  topK?: number;

  /**
   * Maximum number of tokens that can be generated in the response. A token is
   * approximately four characters. 100 tokens correspond to roughly 60-80 words.
   * Specify a lower value for shorter responses and a higher value for
   * potentially longer responses.
   */
  maxOutputTokens?: number;

  /**
   * Positive values penalize tokens that already appear in the generated text,
   * increasing the probability of generating more diverse content.
   */
  presencePenalty?: number;

  /**
   * Positive values penalize tokens that repeatedly appear in the generated
   * text, decreasing the probability of repeating content.
   */
  frequencyPenalty?: number;

  /**
   * Specifies a list of strings that tells the model to stop generating text if
   * one of the strings is encountered in the response. If a string appears
   * multiple times in the response, then the response truncates where it's
   * first encountered. The strings are case-sensitive.
   */
  stopSequences?: string[];

  /**
   * When seed is fixed to a specific value, the model makes a best effort to
   * provide the same response for repeated requests. Deterministic output isn't
   * guaranteed. Also, changing the model or parameter settings, such as the
   * temperature, can cause variations in the response even when you use the
   * same seed value. By default, a random seed value is used.
   */
  seed?: number;

  /**
   * A list of tools the model may use to generate the next response.
   * Can be LangChain tools, OpenAI tools, or Gemini function declarations.
   */
  tools?: BindToolsInput[];

  /**
   * OpenAI-compatible alias for media input detail level.
   *
   * This is mapped to `generationConfig.mediaResolution`:
   * - `"auto"` => default Gemini behavior (`mediaResolution` omitted)
   * - `"low"` => `"MEDIA_RESOLUTION_LOW"`
   * - `"high"` => `"MEDIA_RESOLUTION_HIGH"`
   *
   * If both `mediaResolution` and `detail` are provided, `mediaResolution` wins.
   */
  detail?: "auto" | "low" | "high";

  /**
   * The number of reasoning tokens that the model should generate.
   * If explicitly set, then the reasoning blocks will be returned.
   */
  maxReasoningTokens?: number;

  /**
   * An alias for `maxReasoningTokens` for compatibility.
   */
  thinkingBudget?: number;

  /**
   * An alias for `maxReasoningTokens` under Gemini 2.5 or
   * the primary thinking/reasoning setting for Gemini 3 and later.
   * `"xhigh"` is sent as-is only to models that support it;
   * other models fall back to `"high"`.
   * If explicitly set, then the reasoning blocks will be returned.
   */
  reasoningEffort?: Gemini.Shared.ThinkingLevel;

  /**
   * An alias for `reasoningEffort` for compatibility.
   */
  thinkingLevel?: Gemini.Shared.ThinkingLevel;

  /**
   * Custom / additional headers to include with every request to the API.
   * When set on both constructor params and per-invocation call options,
   * per-invocation headers take precidence for matching keys.
   */
  customHeaders?: Record<string, string>;

  /**
   * Per request settings for blocking unsafe content
   */
  safetySettings?: Prettify<Gemini.Shared.SafetySetting>[];

  /**
   * Media resolution for input media processing.
   *
   * This maps to `generationConfig.mediaResolution`, which is a scalar enum-like
   * string value in the Gemini API.
   */
  mediaResolution?: Gemini.Shared.MediaResolution;

  /**
   * The schema that the generated response should match.
   * Can be a Zod schema or a JSON Schema object.
   * When set, the response will be structured according to this schema
   * and `responseMimeType` will automatically be set to "application/json".
   */
  responseSchema?:
    | InteropZodType
    | SerializableSchema
    | Record<string, unknown>;

  /**
   * Desired MIME type of the generated candidate content.
   */
  responseMimeType?: string;

  /**
   * The requested modalities of the response.
   * Represents the set of modalities that the model can return.
   * An empty list is equivalent to requesting only text.
   */
  responseModalities?: Prettify<GenContentNamespace.GenerativeLanguageModality>[];

  /**
   * Configuration for the model's thinking process
   */
  thinkingConfig?: Prettify<GenContentNamespace.ThinkingConfig>;

  /**
   * Speech generation configuration.
   * Accepts GenerateContent `SpeechConfig`, Interactions `SpeakerConfig` or
   * `Array<SpeechConfig>`, or a simplified version we've defined (which can be
   * as simple as the name of a pre-defined voice).
   */
  speechConfig?:
    | Prettify<GenContentNamespace.SpeechConfig>
    | Prettify<Gemini.Interactions.SpeakerConfig>
    | Array<Prettify<Gemini.Interactions.SpeechConfig>>
    | SimplifiedSpeechConfig;

  /**
   * Configuration for image generation.
   * Accepts GenerateContent `ImageConfig` fields (camelCase), Interactions
   * `ImageResponseFormat` fields (snake_case), and lowercase or uppercase
   * values for `background` and `task`.
   */
  imageConfig?: Prettify<
    Omit<GenContentNamespace.ImageConfig, "background" | "task"> &
      Partial<
        Omit<Gemini.Interactions.ImageResponseFormat, "type" | "background">
      > & {
        background?:
          | GenContentNamespace.ImageConfig["background"]
          | Gemini.Interactions.ImageResponseFormat["background"];
        task?:
          | GenContentNamespace.ImageConfig["task"]
          | Gemini.Interactions.ImageConfig["task"];
        mimeType?: Gemini.Interactions.ImageResponseFormat["mime_type"];
      }
  >;

  /**
   * Inference service tiers.
   * "priority" offers highest reliability for higher rates.
   * "flex" offers a discount for preemptable processing.
   * Other values are treated as the standard service tier.
   */
  serviceTier?: GenContentNamespace.ServiceTier;

  /**
   * Response output format configuration shared across both GenerateContent and
   * Interactions APIs. Accepts a flat per-modality map (`{ text?, image?, audio?, video? }`),
   * Interactions-style typed entry/entries (`{ type: "image", ... }` or array), or a
   * JSON Schema object, using friendly case-insensitive strings (e.g. `"1:1"`, `"1K"`,
   * `"image/png"`, `"inline"`). Unrecognized strings are passed through as-is.
   *
   * Note: `responseSchema`, `responseModalities`, `responseMimeType`, and `imageConfig`
   * are also automatically translated into `response_format` when using the Interactions API.
   */
  responseFormat?: Prettify<Gemini.Shared.ResponseFormat>;

  /**
   * Whether to store/log the request and response on the server.
   */
  store?: boolean;

  /**
   * User-defined metadata labels for the request.
   */
  labels?: Record<string, unknown>;
}

export interface GenerateContentSpecificFields {
  /**
   * If true, returns the log probabilities of the tokens that were chosen by
   * the model at each step. By default, this parameter is set to false.
   */
  responseLogprobs?: boolean;

  /**
   * Returns the log probabilities of the top candidate tokens at each generation
   * step. The model's chosen token might not be the same as the top candidate
   * token at each step. Specify the number of candidates to return by using an
   * integer value in the range of 1-20.
   */
  logprobs?: number;

  /**
   * If true, enables enhanced civic answers feature.
   */
  enableEnhancedCivicAnswers?: boolean;

  /**
   * Request-level prefix caching controls (`{ mode: "OFF" | "MODE_UNSPECIFIED" }`).
   */
  cacheControl?: Prettify<GenContentNamespace.RequestCacheControl>;

  /**
   * Configuration for audio transcription (speech recognition).
   */
  audioTranscriptionConfig?: Prettify<GenContentNamespace.AudioTranscriptionConfig>;

  /**
   * If enabled, the model will detect emotions and adapt its responses accordingly.
   */
  enableAffectiveDialog?: boolean;

  /**
   * Configuration for translation tasks.
   */
  translationConfig?: Prettify<GenContentNamespace.TranslationConfig>;
}

export interface InteractionsSpecificFields {
  /**
   * The ID of a previous interaction to continue a stateful server-side conversation.
   */
  previousInteractionId?: string;

  /**
   * Whether to execute the interaction in the background (primarily for agents).
   */
  background?: boolean;

  /**
   * The name of the agent to use for the interaction (mutually exclusive with `model` in the raw API,
   * or used when invoking an agent endpoint).
   */
  agent?: string;

  /**
   * Configuration parameters for the specified agent.
   */
  agentConfig?: Gemini.Interactions.AgentConfig;

  /**
   * Optional webhook configuration for receiving asynchronous interaction events.
   */
  webhookConfig?: Gemini.Interactions.WebhookConfig;

  /**
   * When true, streams function call arguments incrementally in multiple `arguments_delta` events.
   */
  streamFunctionCallArguments?: boolean;

  /**
   * Configuration for speech recognition (transcription) in the Interactions API.
   */
  transcriptionConfig?: Prettify<Gemini.Interactions.TranscriptionConfig>;

  /**
   * Configuration options for video generation in the Interactions API.
   */
  videoConfig?: Prettify<Gemini.Interactions.VideoConfig>;

  /**
   * Max total tokens for an agent run in the Interactions API.
   */
  maxTotalTokens?: string;
}

export interface GenerateContentFields
  extends BaseChatGoogleFields, GenerateContentSpecificFields {}

export interface InteractionsFields
  extends BaseChatGoogleFields, InteractionsSpecificFields {}

export interface ChatGoogleFields
  extends
    BaseChatGoogleFields,
    Partial<GenerateContentSpecificFields>,
    Partial<InteractionsSpecificFields> {}

export type { GooglePlatformType };

export interface BaseChatGoogleParams
  extends BaseChatModelParams, ChatGoogleFields {
  model: string;
  apiClient?: ApiClient;
  endpoint?: string;
  location?: string;
  apiVersion?: string;
  platformType?: GooglePlatformType;
  vertexai?: boolean;
  streaming?: boolean;
  streamUsage?: boolean;
  apiHandler?: GoogleChatApiHandlerConfig;
}

export interface BaseChatGoogleCallOptions
  extends BaseChatModelCallOptions, ChatGoogleFields {
  streamUsage?: boolean;
}

export interface GoogleChatApiHandlerParams
  extends BaseChatModelParams, BaseChatGoogleFields {
  apiClient: ApiClient;
  caller: AsyncCaller;
  model: string;
  platform: GooglePlatformType;
  endpoint: string;
  location: string;
  apiVersion: string;
  isVertexExpress: boolean;
  publisher: string;
  streaming: boolean;
  streamUsage: boolean;
  customHeaders?: Record<string, string>;
}

export interface GenerateContentApiHandlerParams
  extends GoogleChatApiHandlerParams, GenerateContentSpecificFields {}

export interface InteractionsApiHandlerParams
  extends GoogleChatApiHandlerParams, InteractionsSpecificFields {}

export type GoogleChatApiHandlerFactory = (
  params: GoogleChatApiHandlerParams
) => GoogleChatApiHandler;

export type GoogleChatApiHandlerConfig =
  | "generateContent"
  | "interactions"
  | GoogleChatApiHandlerFactory;

export type GenerateContentInvocationParams = Partial<
  Omit<GenContentNamespace.GenerateContentRequest, "contents">
> & {
  serviceTier?: GenContentNamespace.ServiceTier;
};

export type InteractionsInvocationParams = Partial<
  Omit<Gemini.Interactions.CreateInteractionParameters, "input">
>;

// These are service tiers that we specifically need to send.
// Other values will be ignored, resulting in the default
// or "standard" setting.
export const settableServiceTier: GenContentNamespace.ServiceTier[] = [
  "flex",
  "priority",
];

// 1. Augment GenContent so internal references in generated types resolve
declare module "./api_types/generate_content.js" {
  export namespace GenContent {
    // Gemini parts are contained as one intersecting type
    // in the spec, so we need to pick out the specific parts we need.
    export namespace Part {
      export type CodeExecutionResult = Pick<
        GenContentNamespace.Part,
        "codeExecutionResult"
      >;
      export type ExecutableCode = Pick<
        GenContentNamespace.Part,
        "executableCode"
      >;
      export type FileData = Pick<
        GenContentNamespace.Part,
        | "fileData"
        | "videoMetadata"
        | "imageMetadata"
        | "audioMetadata"
        | "documentMetadata"
        | "spreadsheetMetadata"
        | "mediaProcessing"
        | "mediaResolution"
      >;
      export type FunctionCall = Required<
        Pick<GenContentNamespace.Part, "functionCall">
      > &
        Pick<GenContentNamespace.Part, "thoughtSignature">;
      export type FunctionResponse = Pick<
        GenContentNamespace.Part,
        "functionResponse"
      >;
      export type ImageMetadata = Pick<
        GenContentNamespace.Part,
        "imageMetadata"
      >;
      export type AudioMetadata = Pick<
        GenContentNamespace.Part,
        "audioMetadata"
      >;
      export type DocumentMetadata = Pick<
        GenContentNamespace.Part,
        "documentMetadata"
      >;
      export type SpreadsheetMetadata = Pick<
        GenContentNamespace.Part,
        "spreadsheetMetadata"
      >;
      export type SpeechMetadata = Pick<
        GenContentNamespace.Part,
        "speechMetadata"
      >;
      export type InlineData = Pick<
        GenContentNamespace.Part,
        | "inlineData"
        | "videoMetadata"
        | "imageMetadata"
        | "audioMetadata"
        | "documentMetadata"
        | "spreadsheetMetadata"
        | "mediaProcessing"
        | "mediaResolution"
      >;
      export type MediaProcessing = Pick<
        GenContentNamespace.Part,
        "mediaProcessing"
      >;
      export type MediaResolution = Pick<
        GenContentNamespace.Part,
        "mediaResolution"
      >;
      export type PartMetadata = Pick<GenContentNamespace.Part, "partMetadata">;
      export type Text = Pick<
        GenContentNamespace.Part,
        "text" | "speechMetadata"
      >;
      export type Thought = Pick<GenContentNamespace.Part, "thought">;
      export type ThoughtSignature = Pick<
        GenContentNamespace.Part,
        "thoughtSignature"
      >;
    }

    export namespace PrebuiltVoiceConfig {
      /**
       * The name of a prebuilt voice that can be used for speech synthesis.
       *
       * Extracted as a non-nullable type from the PrebuiltVoiceConfig["voiceName"] property.
       */
      export type VoiceName = NonNullable<
        GenContentNamespace.PrebuiltVoiceConfig["voiceName"]
      >;
    }

    export namespace SpeakerVoiceConfig {
      /**
       * The speaker identifier for a custom or multi-speaker TTS configuration.
       *
       * Extracted as a non-nullable type from the SpeakerVoiceConfig["speaker"] property.
       */
      export type Speaker = NonNullable<
        GenContentNamespace.SpeakerVoiceConfig["speaker"]
      >;
    }

    export namespace SpeechConfig {
      /**
       * The BCP-47 language code for speech synthesis (e.g., "en-US").
       *
       * Extracted as a non-nullable type from the SpeechConfig["languageCode"] property.
       */
      export type LanguageCode = NonNullable<
        GenContentNamespace.SpeechConfig["languageCode"]
      >;
    }

    /**
     * The level of "thinking" or reasoning configured for the model.
     *
     * Extends ThinkingConfig["thinkingLevel"] to also accept
     * lowercase variants (e.g. "high" in addition to "HIGH").
     */
    export type ThinkingLevel =
      | GenContentNamespace.ThinkingConfig["thinkingLevel"]
      | LowercaseLiteral<GenContentNamespace.ThinkingConfig["thinkingLevel"]>;

    /**
     * The role of a content message. The spec types this as `string`, but
     * the API only accepts these specific values.
     */
    export type Role = "user" | "model" | "function";

    /**
     * Alias for the unwieldy generated grounding support type name.
     */
    export type GroundingSupport =
      GenContentNamespace.GoogleAiGenerativelanguageV1betaGroundingSupport;

    /**
     * Alias for the unwieldy generated segment type name.
     */
    export type Segment =
      GenContentNamespace.GoogleAiGenerativelanguageV1betaSegment;

    export namespace Tools {
      /**
       * The mode for function calling configuration, extracted from the
       * FunctionCallingConfig interface.
       */
      export type FunctionCallingConfigMode =
        GenContentNamespace.Tools.FunctionCallingConfig["mode"];
    }

    /**
     * Legacy URL retrieval metadata (predecessor of UrlContextMetadata).
     * Not in the current OpenAPI spec but still returned by the API.
     */
    export interface UrlRetrievalMetadata {
      urlRetrievalContexts?: Array<GenContentNamespace.UrlMetadata>;
    }

    // Augment Candidate with legacy field the API still returns.
    export interface Candidate {
      /** @deprecated Use urlContextMetadata instead. */
      readonly urlRetrievalMetadata?: UrlRetrievalMetadata;
    }
  }
}

// 2. Expose the Gemini composite namespace
export declare namespace Gemini {
  export namespace Shared {
    export type HarmCategory = GenContentNamespace.HarmCategory;
    export type SafetySetting = GenContentNamespace.SafetySetting;
    export type MediaResolution =
      GenContentNamespace.GenerationConfig["mediaResolution"];
    export type ThinkingLevel = GenContentNamespace.ThinkingLevel;

    export type ResponseFormatDelivery = "inline" | "uri" | (string & {});

    /**
     * Shared text output format configuration using friendly case-insensitive
     * strings (e.g. `"application/json"`, `"text/plain"`). Accepts both
     * camelCase and snake_case keys; unrecognized strings pass through as-is.
     */
    export interface TextResponseFormat {
      mimeType?: "application/json" | "text/plain" | (string & {});
      mime_type?: "application/json" | "text/plain" | (string & {});
      schema?: Record<string, unknown>;
    }

    /**
     * Shared image output format configuration using friendly case-insensitive
     * strings (e.g. `"1:1"`, `"16:9"`, `"1K"`, `"2K"`, `"image/png"`, `"inline"`).
     * Accepts both camelCase and snake_case keys; unrecognized strings pass
     * through as-is.
     *
     * Note: `background` is supported by the Interactions API and is dropped on
     * GenerateContent `responseFormat` (use `imageConfig.background` there).
     */
    export interface ImageResponseFormat {
      aspectRatio?: Gemini.Interactions.ImageResponseFormat["aspect_ratio"];
      aspect_ratio?: Gemini.Interactions.ImageResponseFormat["aspect_ratio"];
      background?: Gemini.Interactions.ImageResponseFormat["background"];
      delivery?: ResponseFormatDelivery;
      imageSize?: Gemini.Interactions.ImageResponseFormat["image_size"];
      image_size?: Gemini.Interactions.ImageResponseFormat["image_size"];
      mimeType?: Gemini.Interactions.ImageResponseFormat["mime_type"];
      mime_type?: Gemini.Interactions.ImageResponseFormat["mime_type"];
    }

    /**
     * Shared audio output format configuration using friendly case-insensitive
     * strings (e.g. `"audio/mp3"`, `"audio/wav"`, `"inline"`). Accepts both
     * camelCase and snake_case keys; unrecognized strings pass through as-is.
     */
    export interface AudioResponseFormat {
      bitRate?: number;
      bit_rate?: number;
      delivery?: ResponseFormatDelivery;
      mimeType?: Gemini.Interactions.AudioResponseFormat["mime_type"];
      mime_type?: Gemini.Interactions.AudioResponseFormat["mime_type"];
      sampleRate?: number;
      sample_rate?: number;
    }

    /**
     * Shared video output format configuration (Interactions API only; dropped
     * on GenerateContent `responseFormat`).
     */
    export interface VideoResponseFormat {
      aspectRatio?: Gemini.Interactions.VideoResponseFormat["aspect_ratio"];
      aspect_ratio?: Gemini.Interactions.VideoResponseFormat["aspect_ratio"];
      delivery?: ResponseFormatDelivery;
      duration?: string;
      resolution?: Gemini.Interactions.VideoResponseFormat["resolution"];
      mimeType?: string;
      mime_type?: string;
    }

    /**
     * Flat per-modality response format map (`{ text?, image?, audio?, video? }`).
     */
    export interface ResponseFormatConfig {
      text?: TextResponseFormat;
      image?: ImageResponseFormat;
      audio?: AudioResponseFormat;
      /** Interactions API only; dropped on GenerateContent. */
      video?: VideoResponseFormat;
    }

    /**
     * Discriminated-union response format entry (Interactions API style) using
     * the shared friendly string values.
     */
    export type ResponseFormatEntry =
      | ({ type: "text" } & TextResponseFormat)
      | ({ type: "image" } & ImageResponseFormat)
      | ({ type: "audio" } & AudioResponseFormat)
      | ({ type: "video" } & VideoResponseFormat);

    /**
     * Unified `responseFormat` accepted by both GenerateContent and Interactions
     * handlers: a flat modality map, a typed entry, an array of typed entries,
     * or a raw JSON Schema object.
     */
    export type ResponseFormat =
      | ResponseFormatConfig
      | ResponseFormatEntry
      | Array<ResponseFormatEntry>
      | Record<string, unknown>;
  }

  export namespace GenContent {
    export type Content = GenContentNamespace.Content;
    export type Candidate = GenContentNamespace.Candidate;
    export type GenerateContentRequest =
      GenContentNamespace.GenerateContentRequest;
    export type GenerateContentResponse =
      GenContentNamespace.GenerateContentResponse;
    export type GenerationConfig = GenContentNamespace.GenerationConfig;
    export type SafetyRating = GenContentNamespace.SafetyRating;
    export type SafetySetting = GenContentNamespace.SafetySetting;
    export type PromptFeedback = GenContentNamespace.PromptFeedback;
    export type Tool = GenContentNamespace.Tool;
    export type ThinkingConfig = GenContentNamespace.ThinkingConfig;
    export type ThinkingLevel = GenContentNamespace.ThinkingLevel;
    export type SpeechConfig = GenContentNamespace.SpeechConfig;
    export namespace SpeechConfig {
      export type LanguageCode = GenContentNamespace.SpeechConfig.LanguageCode;
    }
    export type PrebuiltVoiceConfig = GenContentNamespace.PrebuiltVoiceConfig;
    export namespace PrebuiltVoiceConfig {
      export type VoiceName = GenContentNamespace.PrebuiltVoiceConfig.VoiceName;
    }
    export type SpeakerVoiceConfig = GenContentNamespace.SpeakerVoiceConfig;
    export namespace SpeakerVoiceConfig {
      export type Speaker = GenContentNamespace.SpeakerVoiceConfig.Speaker;
    }
    export type ServiceTier = GenContentNamespace.ServiceTier;
    export type ImageConfig = GenContentNamespace.ImageConfig;
    export type ImageMetadata = GenContentNamespace.ImageMetadata;
    export type AudioMetadata = GenContentNamespace.AudioMetadata;
    export type DocumentMetadata = GenContentNamespace.DocumentMetadata;
    export type SpreadsheetMetadata = GenContentNamespace.SpreadsheetMetadata;
    export type SpeechMetadata = GenContentNamespace.SpeechMetadata;
    export type AudioTranscriptionConfig =
      GenContentNamespace.AudioTranscriptionConfig;
    export type AudioTranscription = GenContentNamespace.AudioTranscription;
    export type TranslationConfig = GenContentNamespace.TranslationConfig;
    export type RequestCacheControl = GenContentNamespace.RequestCacheControl;
    export type ResponseFormatConfig = GenContentNamespace.ResponseFormatConfig;
    export type AudioResponseFormat = GenContentNamespace.AudioResponseFormat;
    export type ImageResponseFormat = GenContentNamespace.ImageResponseFormat;
    export type TextResponseFormat = GenContentNamespace.TextResponseFormat;
    export type ExecutableCode = GenContentNamespace.ExecutableCode;
    export type V1mainMediaResolution =
      GenContentNamespace.V1mainMediaResolution;
    export type Role = GenContentNamespace.Role;
    export type GroundingSupport = GenContentNamespace.GroundingSupport;
    export type GroundingMetadata = GenContentNamespace.GroundingMetadata;
    export type CitationMetadata = GenContentNamespace.CitationMetadata;
    export type UsageMetadata = GenContentNamespace.UsageMetadata;
    export type ModalityTokenCount = GenContentNamespace.ModalityTokenCount;
    export type Part = GenContentNamespace.Part;
    export namespace Part {
      export type AudioMetadata = GenContentNamespace.Part.AudioMetadata;
      export type CodeExecutionResult =
        GenContentNamespace.Part.CodeExecutionResult;
      export type DocumentMetadata = GenContentNamespace.Part.DocumentMetadata;
      export type ExecutableCode = GenContentNamespace.Part.ExecutableCode;
      export type FileData = GenContentNamespace.Part.FileData;
      export type FunctionCall = GenContentNamespace.Part.FunctionCall;
      export type FunctionResponse = GenContentNamespace.Part.FunctionResponse;
      export type ImageMetadata = GenContentNamespace.Part.ImageMetadata;
      export type InlineData = GenContentNamespace.Part.InlineData;
      export type MediaProcessing = GenContentNamespace.Part.MediaProcessing;
      export type MediaResolution = GenContentNamespace.Part.MediaResolution;
      export type PartMetadata = GenContentNamespace.Part.PartMetadata;
      export type SpeechMetadata = GenContentNamespace.Part.SpeechMetadata;
      export type SpreadsheetMetadata =
        GenContentNamespace.Part.SpreadsheetMetadata;
      export type Text = GenContentNamespace.Part.Text;
      export type Thought = GenContentNamespace.Part.Thought;
      export type ThoughtSignature = GenContentNamespace.Part.ThoughtSignature;
    }
    export namespace Tools {
      export type FunctionCallingConfigMode =
        GenContentNamespace.Tools.FunctionCallingConfigMode;
      export type FunctionDeclaration =
        GenContentNamespace.Tools.FunctionDeclaration;
      export type GoogleSearch = GenContentNamespace.Tools.GoogleSearch;
      export type CodeExecution = GenContentNamespace.Tools.CodeExecution;
      export type UrlContext = GenContentNamespace.Tools.UrlContext;
      export type GoogleMaps = GenContentNamespace.Tools.GoogleMaps;
      export type FileSearch = GenContentNamespace.Tools.FileSearch;
      export type ComputerUse = GenContentNamespace.Tools.ComputerUse;
      export type FunctionCallingConfig =
        GenContentNamespace.Tools.FunctionCallingConfig;
      export type RetrievalConfig = GenContentNamespace.Tools.RetrievalConfig;
      export type ToolConfig = GenContentNamespace.Tools.ToolConfig;
      export type Schema = GenContentNamespace.Tools.Schema;
      export type LatLng = GenContentNamespace.Tools.LatLng;
      export type Interval = GenContentNamespace.Tools.Interval;
      export type SearchTypes = GenContentNamespace.Tools.SearchTypes;
      export type Type = GenContentNamespace.Tools.Type;
      export type WebSearch = GenContentNamespace.Tools.WebSearch;
      export type ImageSearch = GenContentNamespace.Tools.ImageSearch;
    }
  }

  // Type aliases for generateContent wire types during Phase 1 transition
  export type Content = GenContentNamespace.Content;
  export type Candidate = GenContentNamespace.Candidate;
  export type GenerateContentRequest =
    GenContentNamespace.GenerateContentRequest;
  export type GenerateContentResponse =
    GenContentNamespace.GenerateContentResponse;
  export type GenerationConfig = GenContentNamespace.GenerationConfig;
  export type SafetyRating = GenContentNamespace.SafetyRating;
  export type SafetySetting = GenContentNamespace.SafetySetting;
  export type PromptFeedback = GenContentNamespace.PromptFeedback;
  export type Tool = GenContentNamespace.Tool;
  export type ThinkingConfig = GenContentNamespace.ThinkingConfig;
  export type ThinkingLevel = GenContentNamespace.ThinkingLevel;
  export type SpeechConfig = GenContentNamespace.SpeechConfig;
  export namespace SpeechConfig {
    export type LanguageCode = GenContentNamespace.SpeechConfig.LanguageCode;
  }
  export type PrebuiltVoiceConfig = GenContentNamespace.PrebuiltVoiceConfig;
  export namespace PrebuiltVoiceConfig {
    export type VoiceName = GenContentNamespace.PrebuiltVoiceConfig.VoiceName;
  }
  export type SpeakerVoiceConfig = GenContentNamespace.SpeakerVoiceConfig;
  export namespace SpeakerVoiceConfig {
    export type Speaker = GenContentNamespace.SpeakerVoiceConfig.Speaker;
  }
  export type ServiceTier = GenContentNamespace.ServiceTier;
  export type ImageConfig = GenContentNamespace.ImageConfig;
  export type ImageMetadata = GenContentNamespace.ImageMetadata;
  export type AudioMetadata = GenContentNamespace.AudioMetadata;
  export type DocumentMetadata = GenContentNamespace.DocumentMetadata;
  export type SpreadsheetMetadata = GenContentNamespace.SpreadsheetMetadata;
  export type SpeechMetadata = GenContentNamespace.SpeechMetadata;
  export type AudioTranscriptionConfig =
    GenContentNamespace.AudioTranscriptionConfig;
  export type AudioTranscription = GenContentNamespace.AudioTranscription;
  export type TranslationConfig = GenContentNamespace.TranslationConfig;
  export type RequestCacheControl = GenContentNamespace.RequestCacheControl;
  export type ResponseFormatConfig = GenContentNamespace.ResponseFormatConfig;
  export type ExecutableCode = GenContentNamespace.ExecutableCode;
  export type Role = GenContentNamespace.Role;
  export type GroundingSupport = GenContentNamespace.GroundingSupport;
  export type GroundingMetadata = GenContentNamespace.GroundingMetadata;
  export type CitationMetadata = GenContentNamespace.CitationMetadata;
  export type UsageMetadata = GenContentNamespace.UsageMetadata;
  export type ModalityTokenCount = GenContentNamespace.ModalityTokenCount;

  export type Part = GenContentNamespace.Part;
  export namespace Part {
    export type AudioMetadata = GenContentNamespace.Part.AudioMetadata;
    export type CodeExecutionResult =
      GenContentNamespace.Part.CodeExecutionResult;
    export type DocumentMetadata = GenContentNamespace.Part.DocumentMetadata;
    export type ExecutableCode = GenContentNamespace.Part.ExecutableCode;
    export type FileData = GenContentNamespace.Part.FileData;
    export type FunctionCall = GenContentNamespace.Part.FunctionCall;
    export type FunctionResponse = GenContentNamespace.Part.FunctionResponse;
    export type ImageMetadata = GenContentNamespace.Part.ImageMetadata;
    export type InlineData = GenContentNamespace.Part.InlineData;
    export type MediaProcessing = GenContentNamespace.Part.MediaProcessing;
    export type MediaResolution = GenContentNamespace.Part.MediaResolution;
    export type PartMetadata = GenContentNamespace.Part.PartMetadata;
    export type SpeechMetadata = GenContentNamespace.Part.SpeechMetadata;
    export type SpreadsheetMetadata =
      GenContentNamespace.Part.SpreadsheetMetadata;
    export type Text = GenContentNamespace.Part.Text;
    export type Thought = GenContentNamespace.Part.Thought;
    export type ThoughtSignature = GenContentNamespace.Part.ThoughtSignature;
  }

  export namespace Tools {
    export type FunctionCallingConfigMode =
      GenContentNamespace.Tools.FunctionCallingConfigMode;
    export type FunctionDeclaration =
      GenContentNamespace.Tools.FunctionDeclaration;
    export type GoogleSearch = GenContentNamespace.Tools.GoogleSearch;
    export type CodeExecution = GenContentNamespace.Tools.CodeExecution;
    export type UrlContext = GenContentNamespace.Tools.UrlContext;
    export type GoogleMaps = GenContentNamespace.Tools.GoogleMaps;
    export type FileSearch = GenContentNamespace.Tools.FileSearch;
    export type ComputerUse = GenContentNamespace.Tools.ComputerUse;
    export type FunctionCallingConfig =
      GenContentNamespace.Tools.FunctionCallingConfig;
    export type RetrievalConfig = GenContentNamespace.Tools.RetrievalConfig;
    export type ToolConfig = GenContentNamespace.Tools.ToolConfig;
    export type Schema = GenContentNamespace.Tools.Schema;
    export type LatLng = GenContentNamespace.Tools.LatLng;
    export type Interval = GenContentNamespace.Tools.Interval;
    export type SearchTypes = GenContentNamespace.Tools.SearchTypes;
    export type Type = GenContentNamespace.Tools.Type;
    export type WebSearch = GenContentNamespace.Tools.WebSearch;
    export type ImageSearch = GenContentNamespace.Tools.ImageSearch;
  }

  export namespace Interactions {
    // =========================================================================
    // Narrowed Content & MediaProcessing types
    // Note: interactions-openapi.json uses JSON Schema `"const"` instead of
    // `"enum"` for `type` discriminators, which sparktype generates as
    // `type: unknown` in `../api_types/interactions.ts`. We narrow each
    // discriminator here so TypeScript discriminated unions work without
    // modifying the sparktype-generated file.
    // =========================================================================

    // Narrowed from InteractionsNamespace.StaticMediaProcessing because
    // interactions-openapi.json uses `"const": "static"`, which sparktype outputs as `unknown`.
    export type StaticMediaProcessing = Omit<
      InteractionsNamespace.StaticMediaProcessing,
      "type"
    > & {
      type: "static";
    };

    export type MediaProcessing = StaticMediaProcessing;

    // Narrowed from InteractionsNamespace.AudioStaticMediaProcessing because
    // interactions-openapi.json uses `"const": "static"`, which sparktype outputs as `unknown`.
    export type AudioStaticMediaProcessing = Omit<
      InteractionsNamespace.AudioStaticMediaProcessing,
      "type"
    > & {
      type: "static";
    };

    export type AudioMediaProcessing = AudioStaticMediaProcessing;

    // Narrowed from InteractionsNamespace.DocumentStaticMediaProcessing because
    // interactions-openapi.json uses `"const": "static"`, which sparktype outputs as `unknown`.
    export type DocumentStaticMediaProcessing = Omit<
      InteractionsNamespace.DocumentStaticMediaProcessing,
      "type"
    > & {
      type: "static";
    };

    export type DocumentMediaProcessing = DocumentStaticMediaProcessing;

    // Narrowed from InteractionsNamespace.ImageMetadata because
    // interactions-openapi.json uses `"const": "image_metadata"`, which sparktype outputs as `unknown`.
    export type ImageMetadata = Omit<
      InteractionsNamespace.ImageMetadata,
      "type"
    > & {
      type: "image_metadata";
    };

    // Narrowed from InteractionsNamespace.ImageUrlCitation because
    // interactions-openapi.json uses `"const": "url_citation"`, which sparktype outputs as `unknown`.
    export type ImageUrlCitation = Omit<
      InteractionsNamespace.ImageUrlCitation,
      "type"
    > & {
      type: "url_citation";
    };

    // Narrowed union of ImageAnnotation types with literal `type` discriminators.
    export type ImageAnnotation = ImageMetadata | ImageUrlCitation;

    // Narrowed from InteractionsNamespace.UrlCitation because
    // interactions-openapi.json uses `"const": "url_citation"`, which sparktype outputs as `unknown`.
    export type UrlCitation = Omit<
      InteractionsNamespace.UrlCitation,
      "type"
    > & {
      type: "url_citation";
    };

    // Narrowed from InteractionsNamespace.FileCitation because
    // interactions-openapi.json uses `"const": "file_citation"`, which sparktype outputs as `unknown`.
    export type FileCitation = Omit<
      InteractionsNamespace.FileCitation,
      "type"
    > & {
      type: "file_citation";
    };

    // Narrowed from InteractionsNamespace.PlaceCitation because
    // interactions-openapi.json uses `"const": "place_citation"`, which sparktype outputs as `unknown`.
    export type PlaceCitation = Omit<
      InteractionsNamespace.PlaceCitation,
      "type"
    > & {
      type: "place_citation";
    };

    // Narrowed from InteractionsNamespace.SpeechAnnotation because
    // interactions-openapi.json uses `"const": "speech_metadata"`, which sparktype outputs as `unknown`.
    export type SpeechAnnotation = Omit<
      InteractionsNamespace.SpeechAnnotation,
      "type"
    > & {
      type: "speech_metadata";
    };

    // Narrowed from InteractionsNamespace.WordInfo because
    // interactions-openapi.json uses `"const": "word_info"`, which sparktype outputs as `unknown`.
    export type WordInfo = Omit<InteractionsNamespace.WordInfo, "type"> & {
      type: "word_info";
    };

    // Narrowed union of Annotation types with literal `type` discriminators.
    export type Annotation =
      | UrlCitation
      | FileCitation
      | PlaceCitation
      | SpeechAnnotation
      | WordInfo;

    // Narrowed from InteractionsNamespace.TextContent because
    // interactions-openapi.json uses `"const": "text"`, which sparktype outputs as `unknown`.
    export type TextContent = Omit<
      InteractionsNamespace.TextContent,
      "type" | "annotations"
    > & {
      type: "text";
      annotations?: Array<Annotation>;
    };

    // Narrowed from InteractionsNamespace.ImageContent because
    // interactions-openapi.json uses `"const": "image"`, which sparktype outputs as `unknown`.
    export type ImageContent = Omit<
      InteractionsNamespace.ImageContent,
      "type" | "annotations"
    > & {
      type: "image";
      annotations?: Array<ImageAnnotation>;
    };

    // Narrowed from InteractionsNamespace.AudioContent / DocumentContent / VideoContent:
    // - `type` is narrowed because interactions-openapi.json uses `"const"`, which
    //   sparktype emits as `unknown`.
    // - `processing` is omitted and reconstructed only to swap the generated
    //   `*MediaProcessing` object variant (whose `type` is also `unknown`) for
    //   our narrowed `type: "static"` variant, while `Exclude<...>` automatically
    //   preserves all generated string literals (e.g. `"static" | "agentic" | "auto"`)
    //   from the OpenAPI spec without manually repeating them here.
    export type AudioContent = Omit<
      InteractionsNamespace.AudioContent,
      "type" | "processing"
    > & {
      type: "audio";
      processing?:
        | Exclude<
            NonNullable<InteractionsNamespace.AudioContent["processing"]>,
            InteractionsNamespace.AudioMediaProcessing
          >
        | AudioMediaProcessing;
    };

    export type DocumentContent = Omit<
      InteractionsNamespace.DocumentContent,
      "type" | "processing"
    > & {
      type: "document";
      processing?:
        | Exclude<
            NonNullable<InteractionsNamespace.DocumentContent["processing"]>,
            InteractionsNamespace.DocumentMediaProcessing
          >
        | DocumentMediaProcessing;
    };

    export type VideoContent = Omit<
      InteractionsNamespace.VideoContent,
      "type" | "processing"
    > & {
      type: "video";
      processing?:
        | Exclude<
            NonNullable<InteractionsNamespace.VideoContent["processing"]>,
            InteractionsNamespace.MediaProcessing
          >
        | MediaProcessing;
    };

    // Narrowed union of Content types with literal `type` discriminators.
    export type Content =
      | TextContent
      | ImageContent
      | AudioContent
      | DocumentContent
      | VideoContent;

    export type ThoughtSummaryContent = ImageContent | TextContent;

    // =========================================================================
    // Narrowed Step types
    // =========================================================================

    // Narrowed from InteractionsNamespace.UserInputStep because
    // interactions-openapi.json uses `"const": "user_input"`, which sparktype outputs as `unknown`.
    export type UserInputStep = Omit<
      InteractionsNamespace.UserInputStep,
      "type" | "content"
    > & {
      type: "user_input";
      content?: Array<Content> | string;
    };

    // Narrowed from InteractionsNamespace.ModelOutputStep because
    // interactions-openapi.json uses `"const": "model_output"`, which sparktype outputs as `unknown`.
    export type ModelOutputStep = Omit<
      InteractionsNamespace.ModelOutputStep,
      "type" | "content"
    > & {
      type: "model_output";
      content?: Array<Content> | string;
    };

    // Narrowed from InteractionsNamespace.ThoughtStep because
    // interactions-openapi.json uses `"const": "thought"`, which sparktype outputs as `unknown`.
    export type ThoughtStep = Omit<
      InteractionsNamespace.ThoughtStep,
      "type" | "summary"
    > & {
      type: "thought";
      summary?: Array<Content>;
    };

    // Narrowed from InteractionsNamespace.FunctionCallStep because
    // interactions-openapi.json uses `"const": "function_call"`, which sparktype outputs as `unknown`.
    export type FunctionCallStep = Omit<
      InteractionsNamespace.FunctionCallStep,
      "type"
    > & {
      type: "function_call";
    };

    // Narrowed from InteractionsNamespace.FunctionResultStep because
    // interactions-openapi.json uses `"const": "function_result"`, which sparktype outputs as `unknown`.
    export type FunctionResultStep = Omit<
      InteractionsNamespace.FunctionResultStep,
      "type" | "result"
    > & {
      type: "function_result";
      result: Array<Content | Function> | string | Record<string, unknown>;
    };

    // Narrowed from InteractionsNamespace.CodeExecutionCallStep because
    // interactions-openapi.json uses `"const": "code_execution_call"`, which sparktype outputs as `unknown`.
    export type CodeExecutionCallStep = Omit<
      InteractionsNamespace.CodeExecutionCallStep,
      "type"
    > & {
      type: "code_execution_call";
    };

    // Narrowed from InteractionsNamespace.CodeExecutionResultStep because
    // interactions-openapi.json uses `"const": "code_execution_result"`, which sparktype outputs as `unknown`.
    export type CodeExecutionResultStep = Omit<
      InteractionsNamespace.CodeExecutionResultStep,
      "type" | "result"
    > & {
      type: "code_execution_result";
      result: Array<Content> | string;
    };

    // Narrowed from InteractionsNamespace.GoogleSearchCallStep because
    // interactions-openapi.json uses `"const": "google_search_call"`, which sparktype outputs as `unknown`.
    export type GoogleSearchCallStep = Omit<
      InteractionsNamespace.GoogleSearchCallStep,
      "type"
    > & {
      type: "google_search_call";
    };

    // Narrowed from InteractionsNamespace.GoogleSearchResultStep because
    // interactions-openapi.json uses `"const": "google_search_result"`, which sparktype outputs as `unknown`.
    export type GoogleSearchResultStep = Omit<
      InteractionsNamespace.GoogleSearchResultStep,
      "type"
    > & {
      type: "google_search_result";
    };

    // Narrowed from InteractionsNamespace.UrlContextCallStep because
    // interactions-openapi.json uses `"const": "url_context_call"`, which sparktype outputs as `unknown`.
    export type UrlContextCallStep = Omit<
      InteractionsNamespace.UrlContextCallStep,
      "type"
    > & {
      type: "url_context_call";
    };

    // Narrowed from InteractionsNamespace.UrlContextResultStep because
    // interactions-openapi.json uses `"const": "url_context_result"`, which sparktype outputs as `unknown`.
    export type UrlContextResultStep = Omit<
      InteractionsNamespace.UrlContextResultStep,
      "type"
    > & {
      type: "url_context_result";
    };

    // Narrowed from InteractionsNamespace.FileSearchCallStep because
    // interactions-openapi.json uses `"const": "file_search_call"`, which sparktype outputs as `unknown`.
    export type FileSearchCallStep = Omit<
      InteractionsNamespace.FileSearchCallStep,
      "type"
    > & {
      type: "file_search_call";
    };

    // Narrowed from InteractionsNamespace.FileSearchResultStep because
    // interactions-openapi.json uses `"const": "file_search_result"`, which sparktype outputs as `unknown`.
    export type FileSearchResultStep = Omit<
      InteractionsNamespace.FileSearchResultStep,
      "type"
    > & {
      type: "file_search_result";
      result?: Array<FileSearchResultItem>;
    };

    // Narrowed from InteractionsNamespace.GoogleMapsCallStep because
    // interactions-openapi.json uses `"const": "google_maps_call"`, which sparktype outputs as `unknown`.
    export type GoogleMapsCallStep = Omit<
      InteractionsNamespace.GoogleMapsCallStep,
      "type"
    > & {
      type: "google_maps_call";
    };

    // Narrowed from InteractionsNamespace.GoogleMapsResultStep because
    // interactions-openapi.json uses `"const": "google_maps_result"`, which sparktype outputs as `unknown`.
    export type GoogleMapsResultStep = Omit<
      InteractionsNamespace.GoogleMapsResultStep,
      "type"
    > & {
      type: "google_maps_result";
    };

    // Narrowed from InteractionsNamespace.McpServerToolCallStep because
    // interactions-openapi.json uses `"const": "mcp_server_tool_call"`, which sparktype outputs as `unknown`.
    export type McpServerToolCallStep = Omit<
      InteractionsNamespace.McpServerToolCallStep,
      "type"
    > & {
      type: "mcp_server_tool_call";
    };

    // Narrowed from InteractionsNamespace.McpServerToolResultStep because
    // interactions-openapi.json uses `"const": "mcp_server_tool_result"`, which sparktype outputs as `unknown`.
    export type McpServerToolResultStep = Omit<
      InteractionsNamespace.McpServerToolResultStep,
      "type" | "result"
    > & {
      type: "mcp_server_tool_result";
      result: Array<Content | Function> | string | Record<string, unknown>;
    };

    // Narrowed from InteractionsNamespace.ProcessingCallStep because
    // interactions-openapi.json uses `"const": "processing_call"`, which sparktype outputs as `unknown`.
    export type ProcessingCallStep = Omit<
      InteractionsNamespace.ProcessingCallStep,
      "type"
    > & {
      type: "processing_call";
    };

    // Narrowed from InteractionsNamespace.ProcessingResultStep because
    // interactions-openapi.json uses `"const": "processing_result"`, which sparktype outputs as `unknown`.
    export type ProcessingResultStep = Omit<
      InteractionsNamespace.ProcessingResultStep,
      "type"
    > & {
      type: "processing_result";
    };

    // Narrowed from InteractionsNamespace.SystemInputStep because
    // interactions-openapi.json uses `"const": "system_input"`, which sparktype outputs as `unknown`.
    export type SystemInputStep = Omit<
      InteractionsNamespace.SystemInputStep,
      "type" | "content" | "added_tools" | "removed_tools"
    > & {
      type: "system_input";
      content?: Array<Content>;
      added_tools?: Array<Tool>;
      removed_tools?: Array<Tool>;
    };

    // Narrowed from InteractionsNamespace.ToolSearchCallStep because
    // interactions-openapi.json uses `"const": "tool_search_call"`, which sparktype outputs as `unknown`.
    export type ToolSearchCallStep = Omit<
      InteractionsNamespace.ToolSearchCallStep,
      "type"
    > & {
      type: "tool_search_call";
    };

    // Narrowed from InteractionsNamespace.ToolSearchResultStep because
    // interactions-openapi.json uses `"const": "tool_search_result"`, which sparktype outputs as `unknown`.
    export type ToolSearchResultStep = Omit<
      InteractionsNamespace.ToolSearchResultStep,
      "type" | "result"
    > & {
      type: "tool_search_result";
      result?: Array<Function>;
    };

    // Narrowed union of Step types with literal `type` discriminators.
    export type Step =
      | UserInputStep
      | ModelOutputStep
      | ThoughtStep
      | FunctionCallStep
      | FunctionResultStep
      | CodeExecutionCallStep
      | CodeExecutionResultStep
      | GoogleSearchCallStep
      | GoogleSearchResultStep
      | UrlContextCallStep
      | UrlContextResultStep
      | FileSearchCallStep
      | FileSearchResultStep
      | GoogleMapsCallStep
      | GoogleMapsResultStep
      | McpServerToolCallStep
      | McpServerToolResultStep
      | ProcessingCallStep
      | ProcessingResultStep
      | SystemInputStep
      | ToolSearchCallStep
      | ToolSearchResultStep;

    // =========================================================================
    // Narrowed Tool types
    // =========================================================================

    // Narrowed from InteractionsNamespace.Tools.Function because
    // interactions-openapi.json uses `"const": "function"`, which sparktype outputs as `unknown`.
    export type Function = Omit<
      InteractionsNamespace.Tools.Function,
      "type"
    > & {
      type: "function";
    };

    // Narrowed from InteractionsNamespace.Tools.GoogleSearch because
    // interactions-openapi.json uses `"const": "google_search"`, which sparktype outputs as `unknown`.
    export type GoogleSearch = Omit<
      InteractionsNamespace.Tools.GoogleSearch,
      "type"
    > & {
      type: "google_search";
      time_range_filter?: {
        start_time?: string;
        end_time?: string;
      };
    };

    // Narrowed from InteractionsNamespace.Tools.CodeExecution because
    // interactions-openapi.json uses `"const": "code_execution"`, which sparktype outputs as `unknown`.
    export type CodeExecution = Omit<
      InteractionsNamespace.Tools.CodeExecution,
      "type"
    > & {
      type: "code_execution";
    };

    // Narrowed from InteractionsNamespace.Tools.UrlContext because
    // interactions-openapi.json uses `"const": "url_context"`, which sparktype outputs as `unknown`.
    export type UrlContext = Omit<
      InteractionsNamespace.Tools.UrlContext,
      "type"
    > & {
      type: "url_context";
    };

    // Narrowed from InteractionsNamespace.Tools.ComputerUse because
    // interactions-openapi.json uses `"const": "computer_use"`, which sparktype outputs as `unknown`.
    export type ComputerUse = Omit<
      InteractionsNamespace.Tools.ComputerUse,
      "type"
    > & {
      type: "computer_use";
    };

    // Narrowed from InteractionsNamespace.Tools.FileSearch because
    // interactions-openapi.json uses `"const": "file_search"`, which sparktype outputs as `unknown`.
    export type FileSearch = Omit<
      InteractionsNamespace.Tools.FileSearch,
      "type"
    > & {
      type: "file_search";
    };

    // Narrowed from InteractionsNamespace.Tools.GoogleMaps because
    // interactions-openapi.json uses `"const": "google_maps"`, which sparktype outputs as `unknown`.
    export type GoogleMaps = Omit<
      InteractionsNamespace.Tools.GoogleMaps,
      "type"
    > & {
      type: "google_maps";
    };

    // Narrowed from InteractionsNamespace.Tools.McpServer because
    // interactions-openapi.json uses `"const": "mcp_server"`, which sparktype outputs as `unknown`.
    export type McpServer = Omit<
      InteractionsNamespace.Tools.McpServer,
      "type"
    > & {
      type: "mcp_server";
    };

    // Narrowed from InteractionsNamespace.Tools.ToolSearch because
    // interactions-openapi.json uses `"const": "tool_search"`, which sparktype outputs as `unknown`.
    export type ToolSearch = Omit<
      InteractionsNamespace.Tools.ToolSearch,
      "type"
    > & {
      type: "tool_search";
    };

    // Narrowed union of Tool types with literal `type` discriminators.
    export type Tool =
      | Function
      | GoogleSearch
      | CodeExecution
      | UrlContext
      | ComputerUse
      | FileSearch
      | GoogleMaps
      | McpServer
      | ToolSearch;

    export namespace Tools {
      export type AllowedTools = InteractionsNamespace.Tools.AllowedTools;
      export type CodeExecution = Gemini.Interactions.CodeExecution;
      export type ComputerUse = Gemini.Interactions.ComputerUse;
      export type FileSearch = Gemini.Interactions.FileSearch;
      export type Function = Gemini.Interactions.Function;
      export type GoogleMaps = Gemini.Interactions.GoogleMaps;
      export type GoogleSearch = Gemini.Interactions.GoogleSearch;
      export type McpServer = Gemini.Interactions.McpServer;
      export type Tool = Gemini.Interactions.Tool;
      export type ToolSearch = Gemini.Interactions.ToolSearch;
      export type UrlContext = Gemini.Interactions.UrlContext;
    }

    // =========================================================================
    // Narrowed ResponseFormat types
    // =========================================================================

    // Narrowed from InteractionsNamespace.TextResponseFormat because
    // interactions-openapi.json uses `"const": "text"`, which sparktype outputs as `unknown`.
    export type TextResponseFormat = Omit<
      InteractionsNamespace.TextResponseFormat,
      "type"
    > & {
      type: "text";
    };

    // Narrowed from InteractionsNamespace.ImageResponseFormat because
    // interactions-openapi.json uses `"const": "image"`, which sparktype outputs as `unknown`.
    export type ImageResponseFormat = Omit<
      InteractionsNamespace.ImageResponseFormat,
      "type"
    > & {
      type: "image";
    };

    // Narrowed from InteractionsNamespace.AudioResponseFormat because
    // interactions-openapi.json uses `"const": "audio"`, which sparktype outputs as `unknown`.
    export type AudioResponseFormat = Omit<
      InteractionsNamespace.AudioResponseFormat,
      "type"
    > & {
      type: "audio";
    };

    // Narrowed from InteractionsNamespace.VideoResponseFormat because
    // interactions-openapi.json uses `"const": "video"`, which sparktype outputs as `unknown`.
    export type VideoResponseFormat = Omit<
      InteractionsNamespace.VideoResponseFormat,
      "type"
    > & {
      type: "video";
      mime_type?: string;
    };

    // Narrowed union of ResponseFormat types with literal `type` discriminators.
    export type ResponseFormat =
      | TextResponseFormat
      | ImageResponseFormat
      | AudioResponseFormat
      | VideoResponseFormat;

    // =========================================================================
    // Narrowed AgentConfig types
    // =========================================================================

    // Narrowed from InteractionsNamespace.AntigravityAgentConfig because
    // interactions-openapi.json uses `"const": "antigravity"`, which sparktype outputs as `unknown`.
    export type AntigravityAgentConfig = Omit<
      InteractionsNamespace.AntigravityAgentConfig,
      "type"
    > & {
      type: "antigravity";
    };

    // Narrowed from InteractionsNamespace.DeepResearchAgentConfig because
    // interactions-openapi.json uses `"const": "deep-research"`, which sparktype outputs as `unknown`.
    export type DeepResearchAgentConfig = Omit<
      InteractionsNamespace.DeepResearchAgentConfig,
      "type"
    > & {
      type: "deep-research";
    };

    // Narrowed from InteractionsNamespace.DynamicAgentConfig because
    // interactions-openapi.json uses `"const": "dynamic"`, which sparktype outputs as `unknown`.
    export type DynamicAgentConfig = Omit<
      InteractionsNamespace.DynamicAgentConfig,
      "type"
    > & {
      type: "dynamic";
    };

    // Narrowed union of AgentConfig types with literal `type` discriminators.
    export type AgentConfig =
      | AntigravityAgentConfig
      | DeepResearchAgentConfig
      | DynamicAgentConfig;

    // =========================================================================
    // Narrowed Top-Level Request & Response Container types
    // =========================================================================

    // Request parameters for creating an Interaction (`POST /v1beta/interactions`).
    // Combines the writable request fields from Interaction
    // with narrowed `input`, `tools`, `response_format`, `generation_config`, and `agent_config` unions.
    export type CreateInteractionParameters = Omit<
      InteractionsNamespace.Interaction,
      | "agent_config"
      | "created"
      | "environment_id"
      | "errors"
      | "generation_config"
      | "id"
      | "input"
      | "model"
      | "response_format"
      | "status"
      | "steps"
      | "tools"
      | "updated"
      | "usage"
    > & {
      model?: InteractionsNamespace.ModelOption;
      agent?: InteractionsNamespace.AgentOption;
      agent_config?: AgentConfig;
      generation_config?: GenerationConfig;
      input: Array<Content> | Array<Step> | Content | Step | string;
      response_format?:
        | Record<string, unknown>
        | ResponseFormat
        | Array<ResponseFormat>;
      tools?: Array<Tool>;
    };

    // Narrowed from InteractionsNamespace.Interaction so nested
    // `steps`, `input`, `tools`, `response_format`, `generation_config`, and `agent_config` use the narrowed
    // discriminator unions above. Also includes optional legacy `outputs` and `role` fields.
    export type Interaction = Omit<
      InteractionsNamespace.Interaction,
      | "agent_config"
      | "generation_config"
      | "input"
      | "model"
      | "response_format"
      | "steps"
      | "tools"
    > & {
      model?: InteractionsNamespace.ModelOption;
      agent?: InteractionsNamespace.AgentOption;
      agent_config?: AgentConfig;
      generation_config?: GenerationConfig;
      input?: Array<Content> | Array<Step> | Content | Step | string;
      response_format?:
        | Record<string, unknown>
        | ResponseFormat
        | Array<ResponseFormat>;
      role?: string;
      steps?: Array<Step>;
      outputs?: Array<Step | Content>;
      tools?: Array<Tool>;
    };

    // =========================================================================
    // Re-exported non-discriminated types from `../api_types/interactions.ts`
    // =========================================================================
    export type AllowedTools = InteractionsNamespace.Tools.AllowedTools;
    export type CodeExecutionCallStepArguments =
      InteractionsNamespace.CodeExecutionCallStepArguments;
    export type Error = InteractionsNamespace.Error;
    export type Status = InteractionsNamespace.Error;
    export interface FileSearchResultItem {
      title?: string;
      text?: string;
      file_search_store?: string;
    }
    export type ImageConfig = InteractionsNamespace.ImageConfig;
    export type GenerationConfig = Omit<
      InteractionsNamespace.GenerationConfig,
      "image_config"
    > & {
      top_k?: number;
      presence_penalty?: number;
      frequency_penalty?: number;
      response_logprobs?: boolean;
      logprobs?: number;
      image_config?: InteractionsNamespace.ImageConfig & {
        type?: "image";
      };
    };
    export type GoogleMapsCallStepArguments =
      InteractionsNamespace.GoogleMapsCallStepArguments;
    export type GoogleMapsCallArguments =
      InteractionsNamespace.GoogleMapsCallStepArguments;
    export type GoogleMapsResultItem =
      InteractionsNamespace.GoogleMapsResultItem;
    export type GoogleMapsResult = InteractionsNamespace.GoogleMapsResultItem;
    export type GoogleMapsResultPlaces =
      InteractionsNamespace.GoogleMapsResultPlaces;
    export type GoogleSearchCallStepArguments =
      InteractionsNamespace.GoogleSearchCallStepArguments;
    export type GoogleSearchResultItem =
      InteractionsNamespace.GoogleSearchResultItem;
    export type HarmCategory = InteractionsNamespace.HarmCategory;
    export type MediaResolution = InteractionsNamespace.MediaResolution;
    export type ModalityTokens = InteractionsNamespace.ModalityTokens;
    export type Model = InteractionsNamespace.ModelOption;
    export type ModelOption = InteractionsNamespace.ModelOption;
    export type PageProcessingOptions =
      InteractionsNamespace.PageProcessingOptions;
    export type ResponseModality = InteractionsNamespace.ResponseModality;
    export type ReviewSnippet = InteractionsNamespace.ReviewSnippet;
    export type PlaceCitationReviewSnippet =
      InteractionsNamespace.ReviewSnippet;
    export type SafetySetting = InteractionsNamespace.SafetySetting;
    export type ServiceTier = InteractionsNamespace.ServiceTier;
    export type SpeakerConfig = InteractionsNamespace.SpeakerConfig;
    export type SpeechConfig = InteractionsNamespace.SpeechConfig;
    export type SpreadsheetProcessingOptions =
      InteractionsNamespace.SpreadsheetProcessingOptions;
    export type ThinkingLevel = InteractionsNamespace.ThinkingLevel;
    export type ToolChoiceType =
      | "auto"
      | "any"
      | "none"
      | "validated"
      | (string & {});
    export type ToolChoiceConfig = InteractionsNamespace.ToolChoiceConfig;
    export type ToolChoice = ToolChoiceType | ToolChoiceConfig;
    export type ToolSearchCallStepArguments =
      InteractionsNamespace.ToolSearchCallStepArguments;
    export type TranscriptionConfig = InteractionsNamespace.TranscriptionConfig;
    export type UrlContextCallStepArguments =
      InteractionsNamespace.UrlContextCallArguments;
    export type UrlContextCallArguments =
      InteractionsNamespace.UrlContextCallArguments;
    export type UrlContextResultItem = InteractionsNamespace.UrlContextResult;
    export type UrlContextResult = InteractionsNamespace.UrlContextResult;
    export type Usage = InteractionsNamespace.Usage;
    export type VideoConfig = InteractionsNamespace.VideoConfig;
    export type WebhookConfig = InteractionsNamespace.WebhookConfig;

    // =========================================================================
    // SSE Stream Event & Delta types from `interactions-openapi.json`
    // Note: sparktype did not emit the SSE `text/event-stream` response union
    // schemas into `../api_types/interactions.ts`, so we define them here with
    // narrowed discriminator literals (supporting both OpenAPI `step.*` /
    // `interaction.created` / `interaction.completed` and legacy `content.*` /
    // `interaction.start` / `interaction.complete` aliases).
    // =========================================================================

    export type InteractionSseEventInteraction = Omit<
      Interaction,
      "steps" | "outputs"
    > & {
      steps?: Array<Step>;
      outputs?: Array<Step | Content>;
    };

    export interface TextDelta {
      type: "text";
      text: string;
    }

    export interface TextAnnotationDelta {
      type: "text_annotation_delta" | "text_annotation";
      annotations?: Array<Annotation>;
    }

    export interface ImageDelta {
      type: "image";
      data?: string;
      mime_type?: ImageContent["mime_type"];
      resolution?: MediaResolution;
      uri?: string;
    }

    export interface AudioDelta {
      type: "audio";
      channels?: number;
      data?: string;
      mime_type?: AudioContent["mime_type"];
      rate?: number;
      sample_rate?: number;
      uri?: string;
    }

    export interface DocumentDelta {
      type: "document";
      data?: string;
      mime_type?: DocumentContent["mime_type"];
      uri?: string;
    }

    export interface VideoDelta {
      type: "video";
      data?: string;
      mime_type?: VideoContent["mime_type"];
      resolution?: MediaResolution;
      uri?: string;
    }

    export interface ThoughtSummaryDelta {
      type: "thought_summary";
      content?: Content;
    }

    export interface ThoughtSignatureDelta {
      type: "thought_signature";
      signature?: string;
    }

    export interface ArgumentsDelta {
      type: "arguments_delta" | "function_call";
      id?: string;
      name?: string;
      arguments?: string | Record<string, unknown>;
    }

    export interface CodeExecutionCallDelta {
      type: "code_execution_call";
      id?: string;
      arguments?: CodeExecutionCallStepArguments;
      signature?: string;
    }

    export interface CodeExecutionResultDelta {
      type: "code_execution_result";
      call_id?: string;
      is_error?: boolean;
      result?: Array<Content> | string;
      signature?: string;
    }

    export interface GoogleSearchCallDelta {
      type: "google_search_call";
      id?: string;
      arguments?: GoogleSearchCallStepArguments;
      signature?: string;
    }

    export interface GoogleSearchResultDelta {
      type: "google_search_result";
      call_id?: string;
      is_error?: boolean;
      result?: Array<
        GoogleSearchResultItem & {
          title?: string;
          url?: string;
          rendered_content?: string;
        }
      >;
      signature?: string;
    }

    export interface UrlContextCallDelta {
      type: "url_context_call";
      id?: string;
      arguments?: UrlContextCallArguments;
      signature?: string;
    }

    export interface UrlContextResultDelta {
      type: "url_context_result";
      call_id?: string;
      is_error?: boolean;
      result?: Array<UrlContextResult>;
      signature?: string;
    }

    export interface FileSearchCallDelta {
      type: "file_search_call";
      id?: string;
      signature?: string;
    }

    export interface FileSearchResultDelta {
      type: "file_search_result";
      call_id?: string;
      result?: Array<FileSearchResultItem>;
      signature?: string;
    }

    export interface GoogleMapsCallDelta {
      type: "google_maps_call";
      id?: string;
      arguments?: GoogleMapsCallArguments;
      signature?: string;
    }

    export interface GoogleMapsResultDelta {
      type: "google_maps_result";
      call_id?: string;
      result?: Array<GoogleMapsResult>;
      signature?: string;
    }

    export interface McpServerToolCallDelta {
      type: "mcp_server_tool_call";
      id?: string;
      name?: string;
      server_name?: string;
      arguments?: string | Record<string, unknown>;
      signature?: string;
    }

    export interface McpServerToolResultDelta {
      type: "mcp_server_tool_result";
      call_id?: string;
      name?: string;
      server_name?: string;
      result?: Array<Content> | string | Record<string, unknown>;
      signature?: string;
    }

    export interface ProcessingCallDelta {
      type: "processing_call";
      id?: string;
      signature?: string;
    }

    export interface ProcessingResultDelta {
      type: "processing_result";
      call_id?: string;
      signature?: string;
    }

    export interface ImageAnnotationDelta {
      type: "image_annotation_delta";
      annotations?: Array<ImageAnnotation>;
    }

    export interface ToolSearchCallDelta {
      type: "tool_search_call";
      id?: string;
      arguments?: ToolSearchCallStepArguments;
      signature?: string;
    }

    export interface ToolSearchResultDelta {
      type: "tool_search_result";
      call_id?: string;
      result?: Array<Function>;
      signature?: string;
    }

    export type StepDeltaData =
      | TextDelta
      | TextAnnotationDelta
      | ImageDelta
      | ImageAnnotationDelta
      | AudioDelta
      | DocumentDelta
      | VideoDelta
      | ThoughtSummaryDelta
      | ThoughtSignatureDelta
      | ArgumentsDelta
      | CodeExecutionCallDelta
      | CodeExecutionResultDelta
      | GoogleSearchCallDelta
      | GoogleSearchResultDelta
      | UrlContextCallDelta
      | UrlContextResultDelta
      | FileSearchCallDelta
      | FileSearchResultDelta
      | GoogleMapsCallDelta
      | GoogleMapsResultDelta
      | McpServerToolCallDelta
      | McpServerToolResultDelta
      | ProcessingCallDelta
      | ProcessingResultDelta
      | ToolSearchCallDelta
      | ToolSearchResultDelta;

    export interface InteractionCreatedEvent {
      event_id?: string;
      event_type: "interaction.created" | "interaction.start";
      interaction: InteractionSseEventInteraction;
    }

    export interface InteractionCompletedEvent {
      event_id?: string;
      event_type: "interaction.completed" | "interaction.complete";
      interaction: InteractionSseEventInteraction;
    }

    export interface InteractionStatusUpdate {
      continuation_token?: string;
      event_id?: string;
      event_type: "interaction.status_update";
      interaction_id: string;
      status: Interaction["status"];
      usage?: Usage;
    }

    export interface StepStart {
      event_id?: string;
      event_type: "step.start" | "content.start";
      index: number;
      step?: Step;
      content?: Step | Content;
    }

    export interface StepDelta {
      delta: StepDeltaData;
      event_id?: string;
      event_type: "step.delta" | "content.delta";
      index: number;
      metadata?: {
        total_usage?: Usage;
      };
    }

    export interface StepStop {
      event_id?: string;
      event_type: "step.stop" | "content.stop";
      index: number;
      step_usage?: Usage;
      usage?: Usage;
    }

    export interface ErrorEvent {
      error?: Error;
      event_id?: string;
      event_type: "error";
    }

    export type InteractionSseEvent =
      | InteractionCreatedEvent
      | InteractionCompletedEvent
      | InteractionStatusUpdate
      | StepStart
      | StepDelta
      | StepStop
      | ErrorEvent;
  }
}

export type {
  GenContentNamespace as GenContent,
  InteractionsNamespace as Interactions,
};

/**
 * Simplified speaker/name pair for multi-speaker config.
 * - `speaker` derived from SpeakerVoiceConfig["speaker"]
 * - `name` is the prebuilt voice name
 */
export interface SpeechSpeakerName {
  speaker: Gemini.GenContent.SpeakerVoiceConfig.Speaker;
  name: Gemini.GenContent.PrebuiltVoiceConfig.VoiceName;
}

/** A voice can be a prebuilt voice name, a speaker/name pair, or an array of pairs */
export type SpeechVoice =
  | Gemini.GenContent.PrebuiltVoiceConfig.VoiceName
  | SpeechSpeakerName
  | SpeechSpeakerName[];

/** Voice with language code (derived from SpeechConfig's languageCode) */
export interface SpeechVoiceLanguage {
  voice: SpeechVoice;
  languageCode: Gemini.GenContent.SpeechConfig.LanguageCode;
}

/** Voices with language code */
export interface SpeechVoicesLanguage {
  voices: SpeechVoice;
  languageCode: Gemini.GenContent.SpeechConfig.LanguageCode;
}

/** Simplified language config (with voice or voices) */
export type SimplifiedSpeechLanguageConfig =
  | SpeechVoiceLanguage
  | SpeechVoicesLanguage;

/** Top-level simplified config: just a voice, or voice+language */
export type SimplifiedSpeechConfig =
  | SpeechVoice
  | SimplifiedSpeechLanguageConfig;
