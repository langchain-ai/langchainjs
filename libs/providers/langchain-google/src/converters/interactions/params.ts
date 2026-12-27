import { isInteropZodSchema } from "@langchain/core/utils/types";
import { isSerializableSchema } from "@langchain/core/utils/standard_schema";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import {
  type ChatGoogleFields,
  type GooglePlatformType,
  type InteractionsFields,
  settableServiceTier,
  type Gemini,
} from "../../chat_models/types.js";
import {
  convertFieldsToSpeechConfig,
  convertFieldsToThinkingConfig,
  mapDetailToMediaResolution,
} from "../generate_content/params.js";
import {
  convertReasoningTokensToReasoningEffort,
  parseSharedResponseFormat,
} from "../shared/params.js";

/**
 * Merges constructor parameters and per-call options for the Interactions API,
 * giving precedence to `b` over `a` for each field.
 */
export function combineInteractionsFields(
  a: InteractionsFields,
  b: InteractionsFields,
  ...rest: InteractionsFields[]
): InteractionsFields {
  const combined: InteractionsFields = {
    temperature: b.temperature ?? a.temperature,
    topP: b.topP ?? a.topP,
    topK: b.topK ?? a.topK,
    maxOutputTokens: b.maxOutputTokens ?? a.maxOutputTokens,
    presencePenalty: b.presencePenalty ?? a.presencePenalty,
    frequencyPenalty: b.frequencyPenalty ?? a.frequencyPenalty,
    stopSequences: b.stopSequences ?? a.stopSequences,
    seed: b.seed ?? a.seed,
    safetySettings: b.safetySettings ?? a.safetySettings,
    responseSchema: b.responseSchema ?? a.responseSchema,
    responseMimeType: b.responseMimeType ?? a.responseMimeType,
    tools: b.tools ?? a.tools,
    responseModalities: b.responseModalities ?? a.responseModalities,
    thinkingConfig: b.thinkingConfig ?? a.thinkingConfig,
    speechConfig: b.speechConfig ?? a.speechConfig,
    imageConfig: b.imageConfig ?? a.imageConfig,
    mediaResolution: b.mediaResolution ?? a.mediaResolution,
    detail: b.detail ?? a.detail,
    maxReasoningTokens: b.maxReasoningTokens ?? a.maxReasoningTokens,
    thinkingBudget: b.thinkingBudget ?? a.thinkingBudget,
    reasoningEffort: b.reasoningEffort ?? a.reasoningEffort,
    thinkingLevel: b.thinkingLevel ?? a.thinkingLevel,
    serviceTier: b.serviceTier ?? a.serviceTier,
    responseFormat: b.responseFormat ?? a.responseFormat,
    previousInteractionId: b.previousInteractionId ?? a.previousInteractionId,
    store: b.store ?? a.store,
    labels: b.labels ?? a.labels,
    background: b.background ?? a.background,
    agent: b.agent ?? a.agent,
    agentConfig: b.agentConfig ?? a.agentConfig,
    webhookConfig: b.webhookConfig ?? a.webhookConfig,
    streamFunctionCallArguments:
      b.streamFunctionCallArguments ?? a.streamFunctionCallArguments,
    transcriptionConfig: b.transcriptionConfig ?? a.transcriptionConfig,
    videoConfig: b.videoConfig ?? a.videoConfig,
    maxTotalTokens: b.maxTotalTokens ?? a.maxTotalTokens,
  };
  if (rest.length > 0) {
    return combineInteractionsFields(combined, rest[0], ...rest.slice(1));
  }
  return combined;
}

/**
 * Converts reasoning/thinking fields (`reasoningEffort`, `thinkingLevel`,
 * `maxReasoningTokens`, `thinkingBudget`, or `thinkingConfig`) into the
 * Interactions API `thinking_level` and `thinking_summaries` fields on
 * `generation_config`.
 */
export function convertFieldsToInteractionsThinking(
  model: string,
  fields: ChatGoogleFields
): {
  thinking_level?: Gemini.Interactions.ThinkingLevel;
  thinking_summaries?: "auto" | "none";
} {
  const explicitThinkingConfig = fields.thinkingConfig;
  const computedThinkingConfig = convertFieldsToThinkingConfig(model, fields);
  const thinkingConfig = explicitThinkingConfig ?? computedThinkingConfig;

  if (!thinkingConfig) {
    return {};
  }

  let thinkingSummaries: "auto" | "none" | undefined;
  if (typeof thinkingConfig.includeThoughts === "boolean") {
    thinkingSummaries = thinkingConfig.includeThoughts ? "auto" : "none";
  }

  let levelRaw: string | undefined =
    thinkingConfig.thinkingLevel ??
    computedThinkingConfig?.thinkingLevel ??
    fields.reasoningEffort ??
    fields.thinkingLevel;

  if (!levelRaw && typeof thinkingConfig.thinkingBudget === "number") {
    levelRaw = convertReasoningTokensToReasoningEffort(
      model,
      thinkingConfig.thinkingBudget
    );
  }

  const normalizedLevel = levelRaw?.toLowerCase() as
    | Gemini.Interactions.ThinkingLevel
    | undefined;

  return {
    ...(normalizedLevel ? { thinking_level: normalizedLevel } : {}),
    ...(thinkingSummaries ? { thinking_summaries: thinkingSummaries } : {}),
  };
}

/**
 * Converts `speechConfig` (simplified, GenerateContent `SpeechConfig`, Interactions
 * `SpeakerConfig`, or `Array<Interactions.SpeechConfig>`) into the Interactions API
 * `structured_speech_config` format (`SpeakerConfig | Array<SpeechConfig>`).
 */
export function convertFieldsToInteractionsSpeechConfig(
  fields: ChatGoogleFields
):
  | Gemini.Interactions.SpeakerConfig
  | Array<Gemini.Interactions.SpeechConfig>
  | undefined {
  const rawConfig = fields.speechConfig;
  if (typeof rawConfig === "undefined") {
    return undefined;
  }

  // If already passed as an Interactions SpeakerConfig (`{ speakers?, text_normalization? }`), return as-is
  if (
    typeof rawConfig === "object" &&
    rawConfig !== null &&
    !Array.isArray(rawConfig) &&
    ("speakers" in rawConfig || "text_normalization" in rawConfig)
  ) {
    return rawConfig as Gemini.Interactions.SpeakerConfig;
  }

  // If already passed as an array of Interactions SpeechConfig objects, return as-is
  if (
    Array.isArray(rawConfig) &&
    rawConfig.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        !("name" in item) &&
        ("voice" in item || "language" in item || "speaker" in item)
    )
  ) {
    return rawConfig as Array<Gemini.Interactions.SpeechConfig>;
  }

  const genSpeechConfig = convertFieldsToSpeechConfig(fields);
  if (!genSpeechConfig) {
    return undefined;
  }

  const language = genSpeechConfig.languageCode;
  const rawNorm = genSpeechConfig.textNormalization?.toLowerCase();
  const textNormalization =
    rawNorm && rawNorm !== "text_normalization_unspecified"
      ? (rawNorm as Gemini.Interactions.SpeakerConfig["text_normalization"])
      : undefined;

  let speakers: Array<Gemini.Interactions.SpeechConfig> | undefined;

  if (genSpeechConfig.multiSpeakerVoiceConfig?.speakerVoiceConfigs) {
    speakers = genSpeechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs.map(
      (speakerConfig): Gemini.Interactions.SpeechConfig => {
        const voice =
          speakerConfig.voiceConfig?.prebuiltVoiceConfig?.voiceName ??
          speakerConfig.voiceConfig?.voice;
        return {
          ...(speakerConfig.speaker ? { speaker: speakerConfig.speaker } : {}),
          ...(voice ? { voice } : {}),
          ...(language ? { language } : {}),
        };
      }
    );
  } else {
    const voice =
      genSpeechConfig.voiceConfig?.prebuiltVoiceConfig?.voiceName ??
      genSpeechConfig.voiceConfig?.voice;
    if (voice || language) {
      speakers = [
        {
          ...(voice ? { voice } : {}),
          ...(language ? { language } : {}),
        },
      ];
    }
  }

  if (textNormalization) {
    return {
      ...(speakers && speakers.length > 0 ? { speakers } : {}),
      text_normalization: textNormalization,
    };
  }

  return speakers;
}

/**
 * Converts a GenerateContent `ImageConfig` (camelCase) or Interactions `ImageResponseFormat`
 * (snake_case) into an Interactions `ImageResponseFormat` (omitting `type`).
 */
export function convertFieldsToInteractionsImageConfig(
  imageConfig?: ChatGoogleFields["imageConfig"]
): Omit<Gemini.Interactions.ImageResponseFormat, "type"> | undefined {
  if (!imageConfig) {
    return undefined;
  }

  const aspectRatio = imageConfig.aspectRatio ?? imageConfig.aspect_ratio;
  const imageSize = imageConfig.imageSize ?? imageConfig.image_size;
  const mimeType = imageConfig.mimeType ?? imageConfig.mime_type;
  const delivery = imageConfig.delivery;

  const rawBackground = imageConfig.background;
  const normalizedBackground = rawBackground?.toLowerCase();
  const background =
    normalizedBackground && normalizedBackground !== "background_unspecified"
      ? (normalizedBackground as Gemini.Interactions.ImageResponseFormat["background"])
      : undefined;

  if (!aspectRatio && !imageSize && !mimeType && !delivery && !background) {
    return undefined;
  }

  return {
    ...(aspectRatio
      ? {
          aspect_ratio:
            aspectRatio as Gemini.Interactions.ImageResponseFormat["aspect_ratio"],
        }
      : {}),
    ...(background ? { background } : {}),
    ...(imageSize
      ? {
          image_size:
            imageSize as Gemini.Interactions.ImageResponseFormat["image_size"],
        }
      : {}),
    ...(mimeType ? { mime_type: mimeType } : {}),
    ...(delivery ? { delivery } : {}),
  };
}

/**
 * Extracts `imageConfig.task` (e.g. `"UPSCALE"` / `"upscale"`, `"SVG_LAYERING"` / `"svg_layering"`)
 * into `generation_config.image_config` for the Interactions API, where `task` lives on
 * `ImageConfig` alongside `ImageResponseFormat` in `response_format`.
 */
export function convertFieldsToInteractionsImageTask(
  imageConfig?: ChatGoogleFields["imageConfig"]
): Gemini.Interactions.ImageConfig | undefined {
  const rawTask = imageConfig?.task;
  if (!rawTask) {
    return undefined;
  }

  const normalizedTask = rawTask.toLowerCase();
  if (normalizedTask === "task_unspecified") {
    return undefined;
  }

  return {
    task: normalizedTask as Gemini.Interactions.ImageConfig["task"],
  };
}

/**
 * Maps `mediaResolution` (GenerateContent enum or lowercase) or `detail` ("low" | "high" | "auto")
 * to the Interactions API `MediaResolution` ("low" | "medium" | "high" | "ultra_high").
 */
export function convertMediaResolutionToInteractions(
  mediaResolution?:
    | Gemini.Shared.MediaResolution
    | Gemini.Interactions.MediaResolution,
  detail?: ChatGoogleFields["detail"]
): Gemini.Interactions.MediaResolution | undefined {
  const resolved = mediaResolution ?? mapDetailToMediaResolution(detail);
  if (!resolved) {
    return undefined;
  }

  const normalized = resolved.toLowerCase();
  if (normalized === "media_resolution_low" || normalized === "low") {
    return "low";
  }
  if (normalized === "media_resolution_medium" || normalized === "medium") {
    return "medium";
  }
  if (normalized === "media_resolution_high" || normalized === "high") {
    return "high";
  }
  if (
    normalized === "media_resolution_ultra_high" ||
    normalized === "ultra_high"
  ) {
    return "ultra_high";
  }
  return undefined;
}

/**
 * Maps GenerateContent `SafetySetting[]` (`HARM_CATEGORY_*`, `BLOCK_*`) into
 * Interactions API `SafetySetting[]` (`{ type, threshold }` in lowercase snake_case).
 */
export function convertSafetySettingsToInteractions(
  safetySettings?: Gemini.Shared.SafetySetting[]
): Gemini.Interactions.SafetySetting[] | undefined {
  if (!safetySettings || safetySettings.length === 0) {
    return undefined;
  }

  const result: Gemini.Interactions.SafetySetting[] = [];
  for (const setting of safetySettings) {
    const rawSetting = setting as Gemini.Shared.SafetySetting &
      Partial<Gemini.Interactions.SafetySetting>;
    const rawCategory = (
      rawSetting.category ??
      rawSetting.type ??
      ""
    ).toLowerCase();
    const type = (
      rawCategory.startsWith("harm_category_")
        ? rawCategory.slice("harm_category_".length)
        : rawCategory
    ) as Gemini.Interactions.SafetySetting["type"];

    const rawThreshold = (rawSetting.threshold ?? "").toLowerCase();
    const threshold = (
      rawThreshold === "harm_block_threshold_unspecified" || !rawThreshold
        ? undefined
        : rawThreshold
    ) as Gemini.Interactions.SafetySetting["threshold"] | undefined;

    if (type && threshold && type !== ("unspecified" as string)) {
      result.push({
        type,
        threshold,
        ...(rawSetting.method ? { method: rawSetting.method } : {}),
      });
    }
  }

  return result.length > 0 ? result : undefined;
}

function convertImageFieldsToFormat(
  fields: ChatGoogleFields
): Gemini.Interactions.ImageResponseFormat {
  const imageConfig = convertFieldsToInteractionsImageConfig(
    fields.imageConfig
  );
  return {
    type: "image",
    ...(imageConfig ?? {}),
    ...(fields.responseMimeType?.startsWith("image/")
      ? {
          mime_type:
            fields.responseMimeType as Gemini.Interactions.ImageResponseFormat["mime_type"],
        }
      : {}),
  };
}

function convertAudioFieldsToFormat(
  fields: ChatGoogleFields
): Gemini.Interactions.AudioResponseFormat {
  return {
    type: "audio",
    ...(fields.responseMimeType?.startsWith("audio/")
      ? {
          mime_type:
            fields.responseMimeType as Gemini.Interactions.AudioResponseFormat["mime_type"],
        }
      : {}),
  };
}

function convertVideoFieldsToFormat(
  fields: ChatGoogleFields
): Gemini.Interactions.VideoResponseFormat {
  return {
    type: "video",
    ...(fields.responseMimeType?.startsWith("video/")
      ? {
          mime_type:
            fields.responseMimeType as Gemini.Interactions.VideoResponseFormat["mime_type"],
        }
      : {}),
  };
}

function fieldsToJsonSchema(
  fields: ChatGoogleFields
): Record<string, unknown> | undefined {
  if (fields.responseSchema) {
    if (
      isInteropZodSchema(fields.responseSchema) ||
      isSerializableSchema(fields.responseSchema)
    ) {
      return toJsonSchema(fields.responseSchema) as Record<string, unknown>;
    } else {
      return fields.responseSchema as Record<string, unknown>;
    }
  } else {
    return undefined;
  }
}

function convertTextFieldsToFormat(
  fields: ChatGoogleFields
): Gemini.Interactions.TextResponseFormat {
  const jsonSchema = fieldsToJsonSchema(fields);
  const textMimeType =
    fields.responseMimeType === "application/json" ||
    fields.responseMimeType === "text/plain" ||
    fields.responseMimeType?.startsWith("text/")
      ? (fields.responseMimeType as Gemini.Interactions.TextResponseFormat["mime_type"])
      : jsonSchema
        ? "application/json"
        : undefined;
  return {
    type: "text",
    ...(textMimeType ? { mime_type: textMimeType } : {}),
    ...(jsonSchema ? { schema: jsonSchema } : {}),
  };
}

function convertModalityFieldsToFormat(
  modality: string,
  fields: ChatGoogleFields
): Gemini.Interactions.ResponseFormat | undefined {
  const m = modality.toUpperCase();
  switch (m) {
    case "IMAGE":
      return convertImageFieldsToFormat(fields);
    case "AUDIO":
      return convertAudioFieldsToFormat(fields);
    case "VIDEO":
      return convertVideoFieldsToFormat(fields);
    case "TEXT":
      return convertTextFieldsToFormat(fields);
    default:
      return undefined;
  }
}

/**
 * Translates `responseFormat`, `responseSchema`, `responseModalities`, `responseMimeType`,
 * and `imageConfig` into the Interactions API `response_format` field.
 *
 * In the Interactions API OpenAPI specification, top-level `response_mime_type`,
 * top-level `response_modalities`, and `generation_config.image_config` are all
 * marked `deprecated: true` (and Vertex AI / `gcp` rejects `response_mime_type`
 * and `response_modalities` as unknown parameters). All of them are superseded by
 * `response_format` (`ResponseFormat | Array<ResponseFormat>`):
 * - Single or multiple `responseModalities` map to a single `ResponseFormat` object
 *   or an array of `ResponseFormat` objects (`{ type: "text" | "image" | "audio" | "video", ... }`),
 *   folding in `imageConfig`, `responseMimeType`, and `responseSchema` where applicable.
 * - `responseSchema` without `responseModalities` is passed directly as a raw JSON
 *   Schema object in `response_format` (one of the variants in `ResponseFormat`'s `anyOf`
 *   in the OpenAPI spec; verified with `gai` and assumed to behave the same on `gcp`,
 *   though the spec also defines `{ type: "text", mime_type: "application/json", schema }`).
 * - Standalone `responseMimeType` or `imageConfig` maps to the corresponding typed
 *   `ResponseFormat` object (`TextResponseFormat`, `ImageResponseFormat`, etc.).
 */
function convertTextResponseFormatToInteractions(
  entry: Gemini.Shared.TextResponseFormat
): Gemini.Interactions.TextResponseFormat {
  const mimeType = (entry.mimeType ?? entry.mime_type)?.toLowerCase();
  return {
    type: "text",
    ...(mimeType
      ? {
          mime_type:
            mimeType as Gemini.Interactions.TextResponseFormat["mime_type"],
        }
      : {}),
    ...(entry.schema !== undefined ? { schema: entry.schema } : {}),
  };
}

function convertImageResponseFormatToInteractions(
  entry: Gemini.Shared.ImageResponseFormat
): Gemini.Interactions.ImageResponseFormat {
  const aspectRatio = entry.aspectRatio ?? entry.aspect_ratio;
  // Interactions expects uppercase K for image_size ("1K", "2K", "4K", "8K", "512").
  const imageSize = (entry.imageSize ?? entry.image_size)?.toUpperCase();
  const mimeType = (entry.mimeType ?? entry.mime_type)?.toLowerCase();
  const delivery = entry.delivery?.toLowerCase();
  const background = entry.background?.toLowerCase();
  return {
    type: "image",
    ...(aspectRatio
      ? {
          aspect_ratio:
            aspectRatio as Gemini.Interactions.ImageResponseFormat["aspect_ratio"],
        }
      : {}),
    ...(background
      ? {
          background:
            background as Gemini.Interactions.ImageResponseFormat["background"],
        }
      : {}),
    ...(imageSize
      ? {
          image_size:
            imageSize as Gemini.Interactions.ImageResponseFormat["image_size"],
        }
      : {}),
    ...(mimeType
      ? {
          mime_type:
            mimeType as Gemini.Interactions.ImageResponseFormat["mime_type"],
        }
      : {}),
    ...(delivery
      ? {
          delivery:
            delivery as Gemini.Interactions.ImageResponseFormat["delivery"],
        }
      : {}),
  };
}

function convertAudioResponseFormatToInteractions(
  entry: Gemini.Shared.AudioResponseFormat
): Gemini.Interactions.AudioResponseFormat {
  const bitRate = entry.bitRate ?? entry.bit_rate;
  const sampleRate = entry.sampleRate ?? entry.sample_rate;
  const mimeType = (entry.mimeType ?? entry.mime_type)?.toLowerCase();
  const delivery = entry.delivery?.toLowerCase();
  return {
    type: "audio",
    ...(typeof bitRate === "number" ? { bit_rate: bitRate } : {}),
    ...(typeof sampleRate === "number" ? { sample_rate: sampleRate } : {}),
    ...(mimeType
      ? {
          mime_type:
            mimeType as Gemini.Interactions.AudioResponseFormat["mime_type"],
        }
      : {}),
    ...(delivery
      ? {
          delivery:
            delivery as Gemini.Interactions.AudioResponseFormat["delivery"],
        }
      : {}),
  };
}

function convertVideoResponseFormatToInteractions(
  entry: Gemini.Shared.VideoResponseFormat
): Gemini.Interactions.VideoResponseFormat {
  const aspectRatio = entry.aspectRatio ?? entry.aspect_ratio;
  const delivery = entry.delivery?.toLowerCase();
  const resolution = entry.resolution?.toLowerCase();
  const mimeType = (entry.mimeType ?? entry.mime_type)?.toLowerCase();
  return {
    type: "video",
    ...(aspectRatio
      ? {
          aspect_ratio:
            aspectRatio as Gemini.Interactions.VideoResponseFormat["aspect_ratio"],
        }
      : {}),
    ...(delivery
      ? {
          delivery:
            delivery as Gemini.Interactions.VideoResponseFormat["delivery"],
        }
      : {}),
    ...(entry.duration ? { duration: entry.duration } : {}),
    ...(resolution
      ? {
          resolution:
            resolution as Gemini.Interactions.VideoResponseFormat["resolution"],
        }
      : {}),
    ...(mimeType ? { mime_type: mimeType } : {}),
  };
}

/**
 * Converts a unified `fields.responseFormat` (flat modality map, Interactions-style
 * typed entry/array, or raw JSON Schema) into the Interactions API `response_format`
 * wire format.
 *
 * - Prefers camelCase fields, falling back to snake_case when camelCase is unset.
 * - Lowercases string fields (`mime_type`, `delivery`, `background`, `resolution`),
 *   except `image_size` which Interactions defines in uppercase (`"1K"`, `"2K"`,
 *   `"4K"`, `"8K"`, `"512"`).
 */
function convertSharedResponseFormatToInteractions(
  responseFormat: NonNullable<ChatGoogleFields["responseFormat"]>
): Gemini.Interactions.CreateInteractionParameters["response_format"] {
  const parsed = parseSharedResponseFormat(responseFormat);
  if (!parsed) {
    return undefined;
  }

  if (parsed.kind === "json_schema") {
    return parsed.schema;
  }

  const formats: Gemini.Interactions.ResponseFormat[] = [];

  for (const entry of parsed.entries) {
    switch (entry.type) {
      case "text":
        formats.push(convertTextResponseFormatToInteractions(entry));
        break;
      case "image":
        formats.push(convertImageResponseFormatToInteractions(entry));
        break;
      case "audio":
        formats.push(convertAudioResponseFormatToInteractions(entry));
        break;
      case "video":
        formats.push(convertVideoResponseFormatToInteractions(entry));
        break;
      default:
        break;
    }
  }

  if (formats.length === 0) return undefined;
  return parsed.wasArray || formats.length > 1 ? formats : formats[0];
}

export function convertFieldsToInteractionsResponseFormat(
  fields: ChatGoogleFields
): Gemini.Interactions.CreateInteractionParameters["response_format"] {
  if (fields.responseFormat) {
    return convertSharedResponseFormatToInteractions(fields.responseFormat);
  }

  if (fields.responseModalities && fields.responseModalities.length > 0) {
    const formats: Gemini.Interactions.ResponseFormat[] = [];
    for (const modality of fields.responseModalities) {
      const format = convertModalityFieldsToFormat(modality, fields);
      if (format) {
        formats.push(format);
      }
    }

    if (formats.length === 1) {
      return formats[0];
    }
    if (formats.length > 1) {
      return formats;
    }
  }

  const jsonSchema: Record<string, unknown> | undefined =
    fieldsToJsonSchema(fields);
  if (jsonSchema) {
    return jsonSchema;
  }

  if (fields.responseMimeType) {
    if (fields.responseMimeType.startsWith("image/")) {
      return convertImageFieldsToFormat(fields);
    }
    if (fields.responseMimeType.startsWith("audio/")) {
      return convertAudioFieldsToFormat(fields);
    }
    if (fields.responseMimeType.startsWith("video/")) {
      return convertVideoFieldsToFormat(fields);
    }
    if (
      fields.responseMimeType === "application/json" ||
      fields.responseMimeType === "text/plain" ||
      fields.responseMimeType.startsWith("text/")
    ) {
      return convertTextFieldsToFormat(fields);
    }
  }

  if (convertFieldsToInteractionsImageConfig(fields.imageConfig)) {
    return convertImageFieldsToFormat(fields);
  }

  return undefined;
}

/**
 * Builds an object containing `service_tier` when supported by the target platform.
 */
export function convertFieldsToInteractionsServiceTier(
  platform: GooglePlatformType,
  fields: ChatGoogleFields
): {
  service_tier?: Gemini.Interactions.CreateInteractionParameters["service_tier"];
} {
  if (platform === "gcp") {
    return {};
  }

  const serviceTier = fields.serviceTier;
  if (!serviceTier || !settableServiceTier.includes(serviceTier)) {
    return {};
  }

  return {
    service_tier: serviceTier,
  };
}
