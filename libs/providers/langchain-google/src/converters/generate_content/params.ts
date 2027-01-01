import {
  BaseChatGoogleParams,
  ChatGoogleFields,
  GooglePlatformType,
  settableServiceTier,
  SimplifiedSpeechConfig,
  SimplifiedSpeechLanguageConfig,
  SpeechSpeakerName,
  SpeechVoice,
  SpeechVoiceLanguage,
  type Gemini,
} from "../../chat_models/types.js";

import {
  convertReasoningEffortToReasoningTokens,
  convertReasoningTokensToReasoningEffort,
  getModelProfile,
  getModelSpecialty,
  normalizeModelName,
  parseSharedResponseFormat,
  resolveThinkingLevelForModel,
} from "../shared/params.js";

/**
 * Builds the `thinkingConfig` object for the Gemini `generationConfig`,
 * translating user-facing reasoning fields into the wire format.
 *
 * @param model    The full Gemini model name (e.g. "gemini-2.5-flash" or "gemini-helium").
 * @param fields   The combined user/call-option fields.
 * @param platform Optional platform identifier (`"gai"` vs `"gcp"`).
 * @returns A populated {@link Gemini.ThinkingConfig}, or `undefined`
 *          when thinking should not be explicitly configured.
 */
export function convertFieldsToThinkingConfig(
  model: string,
  fields: ChatGoogleFields,
  platform?: GooglePlatformType
): Gemini.ThinkingConfig | undefined {
  const normalizedModel = normalizeModelName(model);
  const profile = getModelProfile(normalizedModel);

  // Thinking / reasoning
  let includeThoughts = true;

  // --- Budget-based thinking (Gemini 2.5 models) ---
  let thinkingBudget =
    fields?.maxReasoningTokens ??
    fields?.thinkingBudget ??
    convertReasoningEffortToReasoningTokens(
      normalizedModel,
      fields?.reasoningEffort ?? fields?.thinkingLevel
    );
  if (
    thinkingBudget === 0 ||
    (normalizedModel.includes("pro") && thinkingBudget === 128)
  ) {
    includeThoughts = false;
  }
  if (
    normalizedModel.startsWith("gemini-2.5-pro") &&
    typeof thinkingBudget !== "undefined"
  ) {
    // Gemini 2.5 Pro cannot disable thinking completely; enforce its 128-token floor.
    if (thinkingBudget >= 0 && thinkingBudget < 128) {
      thinkingBudget = 128;
    }
  }
  // On the Gemini API, gemini-2.5-flash is served by gemini-3.5-flash-lite,
  // which rejects thinkingBudget 0 but already defaults to minimal thinking.
  if (
    thinkingBudget === 0 &&
    platform !== "gcp" &&
    normalizedModel === "gemini-2.5-flash"
  ) {
    thinkingBudget = undefined;
  }

  // --- Level-based thinking (Gemini 3+, Gemini 4, versionless Gemini models) ---
  const thinkingLevelRaw =
    fields?.reasoningEffort ??
    fields?.thinkingLevel ??
    convertReasoningTokensToReasoningEffort(
      normalizedModel,
      fields?.maxReasoningTokens ?? fields?.thinkingBudget
    );

  // Decide whether to return thought summaries based on the *requested* level
  // before profile clamping:
  // - Requesting "minimal" suppresses thoughts even if the model clamps
  //   "minimal" up to "LOW" (e.g. gemini-4-carbon).
  // - Requesting "low" on a model that clamps "low" down to "MINIMAL"
  //   (e.g. gemini-nano-banana-3) still preserves `includeThoughts: true`.
  if (thinkingLevelRaw?.toLowerCase() === "minimal") {
    includeThoughts = false;
  }

  // Clamp the requested level to the nearest level supported by the model's
  // profile (or pass it through unchanged if the profile omits levels).
  const thinkingLevel = thinkingLevelRaw
    ? resolveThinkingLevelForModel(
        normalizedModel,
        thinkingLevelRaw
      ).toUpperCase()
    : undefined;

  // Bail out if the model does not support thinking at all (e.g. gemini-2.5
  // image/TTS models, or any model whose profile sets `reasoningOutput: false`)
  // or if the caller did not request any thinking budget/level.
  const modelSpecialty = getModelSpecialty(normalizedModel);
  const usesThinkingBudget = normalizedModel.startsWith("gemini-2.5");
  const thoughtsNotSupported =
    profile?.reasoningOutput === false ||
    (usesThinkingBudget && modelSpecialty === "image");
  const missingThinkingValue = usesThinkingBudget
    ? typeof thinkingBudget === "undefined"
    : typeof thinkingLevel === "undefined";
  if (thoughtsNotSupported || missingThinkingValue) {
    return undefined;
  }

  // At this point we explicitly configure whether thought summaries are returned.
  const thinkingConfig: Gemini.ThinkingConfig = {
    includeThoughts,
  };

  // Text models (`modelSpecialty === ""`) always accept an explicit budget or
  // level. Specialty models (image, nano-banana, etc.) only accept an explicit
  // level when their profile declares `reasoningEffortLevels` (e.g.
  // `gemini-nano-banana-3`, `gemini-3-pro-image`, `gemini-3.1-flash-image-preview`).
  const supportsExplicitThinkingValue =
    modelSpecialty === "" || (profile?.reasoningEffortLevels?.length ?? 0) > 0;
  if (supportsExplicitThinkingValue) {
    if (usesThinkingBudget) {
      thinkingConfig.thinkingBudget = thinkingBudget;
    } else {
      thinkingConfig.thinkingLevel = thinkingLevel as Gemini.ThinkingLevel;
    }
  }

  return thinkingConfig;
}

/**
 * Builds the `speechConfig` object for the Gemini `generationConfig`,
 * normalising the user-friendly simplified forms into the wire format.
 *
 * @param fields The combined user/call-option fields.
 * @returns A populated {@link Gemini.SpeechConfig}, or `{}`
 *          when no speech config was provided.
 */
export function convertFieldsToSpeechConfig(
  fields: ChatGoogleFields
): Gemini.SpeechConfig | undefined {
  const config = fields.speechConfig;
  if (typeof config === "undefined") {
    return undefined;
  }

  function isSpeechConfig(
    c: NonNullable<ChatGoogleFields["speechConfig"]>
  ): c is Gemini.SpeechConfig {
    return (
      typeof c === "object" &&
      c !== null &&
      !Array.isArray(c) &&
      (Object.hasOwn(c, "voiceConfig") ||
        Object.hasOwn(c, "multiSpeakerVoiceConfig") ||
        Object.hasOwn(c, "textNormalization"))
    );
  }

  function isInteractionsSpeakerConfig(
    c: NonNullable<ChatGoogleFields["speechConfig"]>
  ): c is Gemini.Interactions.SpeakerConfig {
    return (
      typeof c === "object" &&
      c !== null &&
      !Array.isArray(c) &&
      (Object.hasOwn(c, "speakers") || Object.hasOwn(c, "text_normalization"))
    );
  }

  function isInteractionsSpeechConfigArray(
    c: NonNullable<ChatGoogleFields["speechConfig"]>
  ): c is Array<Gemini.Interactions.SpeechConfig> {
    return (
      Array.isArray(c) &&
      c.length > 0 &&
      c.every(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          !Object.hasOwn(item, "name") &&
          (Object.hasOwn(item, "voice") ||
            Object.hasOwn(item, "language") ||
            Object.hasOwn(item, "speaker"))
      )
    );
  }

  function convertInteractionsSpeakersToGenContent(
    speakers?: Array<Gemini.Interactions.SpeechConfig>,
    textNormalizationRaw?: string
  ): Gemini.SpeechConfig | undefined {
    const ret: Gemini.SpeechConfig = {};
    if (speakers && speakers.length > 0) {
      const hasMultiSpeaker =
        speakers.length > 1 || speakers.some((s) => Boolean(s.speaker));
      if (hasMultiSpeaker) {
        ret.multiSpeakerVoiceConfig = {
          speakerVoiceConfigs: speakers.map((s) => ({
            speaker: s.speaker ?? "",
            voiceConfig: s.voice
              ? { prebuiltVoiceConfig: { voiceName: s.voice } }
              : {},
          })),
        };
      } else if (speakers[0].voice) {
        ret.voiceConfig = {
          prebuiltVoiceConfig: {
            voiceName: speakers[0].voice,
          },
        };
      }
      const language = speakers.find((s) => s.language)?.language;
      if (language) {
        ret.languageCode = language;
      }
    }
    if (textNormalizationRaw) {
      const normalized = textNormalizationRaw.toUpperCase();
      if (normalized !== "TEXT_NORMALIZATION_UNSPECIFIED") {
        ret.textNormalization =
          normalized as Gemini.SpeechConfig["textNormalization"];
      }
    }
    return Object.keys(ret).length > 0 ? ret : undefined;
  }

  function hasLanguage(
    c: SimplifiedSpeechConfig
  ): c is SimplifiedSpeechLanguageConfig {
    return typeof c === "object" && Object.hasOwn(c, "languageCode");
  }

  function hasVoice(
    c: SimplifiedSpeechLanguageConfig
  ): c is SpeechVoiceLanguage {
    return Object.hasOwn(c, "voice");
  }

  // If this is already a GenerateContent SpeechConfig, just return it
  if (isSpeechConfig(config)) {
    return config;
  }

  // Translate Interactions SpeakerConfig or SpeechConfig[] into GenerateContent SpeechConfig
  if (isInteractionsSpeakerConfig(config)) {
    return convertInteractionsSpeakersToGenContent(
      config.speakers,
      config.text_normalization
    );
  }
  if (isInteractionsSpeechConfigArray(config)) {
    return convertInteractionsSpeakersToGenContent(config);
  }

  let languageCode: string | undefined;
  let voice: SpeechVoice;
  if (hasLanguage(config)) {
    languageCode = config.languageCode;
    voice = hasVoice(config) ? config.voice : config.voices;
  } else {
    languageCode = undefined;
    voice = config;
  }

  let ret: Gemini.SpeechConfig;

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
    const voices: SpeechSpeakerName[] = Array.isArray(voice) ? voice : [voice];
    // Go through all the speaker/name pairs and turn this into the voice config array
    const speakerVoiceConfigs: Gemini.SpeakerVoiceConfig[] = voices.map(
      (v: SpeechSpeakerName): Gemini.SpeakerVoiceConfig => ({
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

type ServiceTierResponse = {} | { serviceTier: Gemini.ServiceTier };

/**
 * Builds an object that can be included as part of the request
 * which will add a `speechConfig` attribute if appropriate.
 */
export function convertFieldsToServiceTier(
  platform: GooglePlatformType,
  fields: ChatGoogleFields
): ServiceTierResponse {
  // Service tier is handled in a different way on GCP
  if (platform === "gcp") {
    return {};
  }

  const serviceTier = fields.serviceTier;
  if (!serviceTier || !settableServiceTier.includes(serviceTier)) {
    return {};
  }

  return {
    serviceTier: serviceTier,
  };
}

// GenerateContent's `ResponseFormatConfig` uses protobuf enum names instead of
// friendly strings. These maps translate friendly (lowercased) values to their
// protobuf enum names; unrecognized values pass through unchanged.
const ASPECT_RATIO_TO_GENCONTENT_ENUM: Record<string, string> = {
  "1:1": "ASPECT_RATIO_ONE_BY_ONE",
  "2:3": "ASPECT_RATIO_TWO_BY_THREE",
  "3:2": "ASPECT_RATIO_THREE_BY_TWO",
  "3:4": "ASPECT_RATIO_THREE_BY_FOUR",
  "4:3": "ASPECT_RATIO_FOUR_BY_THREE",
  "4:5": "ASPECT_RATIO_FOUR_BY_FIVE",
  "5:4": "ASPECT_RATIO_FIVE_BY_FOUR",
  "9:16": "ASPECT_RATIO_NINE_BY_SIXTEEN",
  "16:9": "ASPECT_RATIO_SIXTEEN_BY_NINE",
  "21:9": "ASPECT_RATIO_TWENTY_ONE_BY_NINE",
  "1:8": "ASPECT_RATIO_ONE_BY_EIGHT",
  "8:1": "ASPECT_RATIO_EIGHT_BY_ONE",
  "1:4": "ASPECT_RATIO_ONE_BY_FOUR",
  "4:1": "ASPECT_RATIO_FOUR_BY_ONE",
};

const IMAGE_SIZE_TO_GENCONTENT_ENUM: Record<string, string> = {
  "512": "IMAGE_SIZE_FIVE_TWELVE",
  "1k": "IMAGE_SIZE_ONE_K",
  "2k": "IMAGE_SIZE_TWO_K",
  "4k": "IMAGE_SIZE_FOUR_K",
};

const MIME_TYPE_TO_GENCONTENT_ENUM: Record<string, string> = {
  "application/json": "APPLICATION_JSON",
  "text/plain": "TEXT_PLAIN",
  "image/jpeg": "IMAGE_JPEG",
  "image/png": "IMAGE_PNG",
  "audio/mp3": "AUDIO_MP3",
  "audio/ogg_opus": "AUDIO_OGG_OPUS",
  "audio/l16": "AUDIO_L16",
  "audio/wav": "AUDIO_WAV",
  "audio/alaw": "AUDIO_ALAW",
  "audio/mulaw": "AUDIO_MULAW",
};

function toGenContentEnum(
  raw: string | undefined,
  table: Record<string, string>
): string | undefined {
  if (!raw) return undefined;
  return table[raw.toLowerCase()] ?? raw;
}

function convertTextResponseFormatToGenContent(
  entry: Gemini.Shared.TextResponseFormat
): Gemini.GenContent.TextResponseFormat {
  const mimeType = toGenContentEnum(
    entry.mimeType ?? entry.mime_type,
    MIME_TYPE_TO_GENCONTENT_ENUM
  );
  return {
    ...(mimeType
      ? {
          mimeType:
            mimeType as Gemini.GenContent.TextResponseFormat["mimeType"],
        }
      : {}),
    ...(entry.schema !== undefined ? { schema: entry.schema } : {}),
  };
}

function convertImageResponseFormatToGenContent(
  entry: Gemini.Shared.ImageResponseFormat
): Gemini.GenContent.ImageResponseFormat {
  // `entry.background` is intentionally dropped: GenContent's ImageResponseFormat
  // does not support `background` (it lives on `generationConfig.imageConfig`).
  const aspectRatio = toGenContentEnum(
    entry.aspectRatio ?? entry.aspect_ratio,
    ASPECT_RATIO_TO_GENCONTENT_ENUM
  );
  const imageSize = toGenContentEnum(
    entry.imageSize ?? entry.image_size,
    IMAGE_SIZE_TO_GENCONTENT_ENUM
  );
  const mimeType = toGenContentEnum(
    entry.mimeType ?? entry.mime_type,
    MIME_TYPE_TO_GENCONTENT_ENUM
  );
  const delivery = entry.delivery?.toUpperCase();
  return {
    ...(aspectRatio
      ? {
          aspectRatio:
            aspectRatio as Gemini.GenContent.ImageResponseFormat["aspectRatio"],
        }
      : {}),
    ...(imageSize
      ? {
          imageSize:
            imageSize as Gemini.GenContent.ImageResponseFormat["imageSize"],
        }
      : {}),
    ...(mimeType
      ? {
          mimeType:
            mimeType as Gemini.GenContent.ImageResponseFormat["mimeType"],
        }
      : {}),
    ...(delivery
      ? {
          delivery:
            delivery as Gemini.GenContent.ImageResponseFormat["delivery"],
        }
      : {}),
  };
}

function convertAudioResponseFormatToGenContent(
  entry: Gemini.Shared.AudioResponseFormat
): Gemini.GenContent.AudioResponseFormat {
  const bitRate = entry.bitRate ?? entry.bit_rate;
  const sampleRate = entry.sampleRate ?? entry.sample_rate;
  const mimeType = toGenContentEnum(
    entry.mimeType ?? entry.mime_type,
    MIME_TYPE_TO_GENCONTENT_ENUM
  );
  const delivery = entry.delivery?.toUpperCase();
  return {
    ...(typeof bitRate === "number" ? { bitRate } : {}),
    ...(typeof sampleRate === "number" ? { sampleRate } : {}),
    ...(mimeType
      ? {
          mimeType:
            mimeType as Gemini.GenContent.AudioResponseFormat["mimeType"],
        }
      : {}),
    ...(delivery
      ? {
          delivery:
            delivery as Gemini.GenContent.AudioResponseFormat["delivery"],
        }
      : {}),
  };
}

/**
 * Converts a unified `fields.responseFormat` (flat modality map, Interactions-style
 * typed entry/array, or raw JSON Schema) into GenerateContent's
 * `Gemini.GenContent.ResponseFormatConfig`.
 *
 * - Prefers camelCase fields, falling back to snake_case when camelCase is unset.
 * - Converts friendly strings (case-insensitively) to GenerateContent's protobuf
 *   enum names where applicable (`aspectRatio`, `imageSize`, `mimeType`), uppercases
 *   `delivery`, and passes unrecognized strings through as-is.
 * - Drops `image.background` (not supported on `GenContent.ImageResponseFormat`;
 *   use `imageConfig.background` instead).
 * - Drops `video` entries (`GenContent.ResponseFormatConfig` only has `text`,
 *   `image`, and `audio`).
 * - Wraps a bare JSON Schema object into `{ text: { mimeType: "APPLICATION_JSON", schema } }`.
 */
export function convertFieldsToResponseFormat(
  fields: ChatGoogleFields
): Gemini.GenContent.ResponseFormatConfig | undefined {
  const parsed = parseSharedResponseFormat(fields.responseFormat);
  if (!parsed) {
    return undefined;
  }

  if (parsed.kind === "json_schema") {
    return {
      text: {
        mimeType: "APPLICATION_JSON",
        schema: parsed.schema,
      },
    };
  }

  const result: Gemini.GenContent.ResponseFormatConfig = {};

  for (const entry of parsed.entries) {
    switch (entry.type) {
      case "text":
        result.text = convertTextResponseFormatToGenContent(entry);
        break;
      case "image":
        result.image = convertImageResponseFormatToGenContent(entry);
        break;
      case "audio":
        result.audio = convertAudioResponseFormatToGenContent(entry);
        break;
      case "video":
        // Intentionally dropped: GenContent's ResponseFormatConfig only
        // supports `text`, `image`, and `audio`.
        break;
      default:
        break;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Normalizes a user-provided `imageConfig` (camelCase or Interactions snake_case,
 * uppercase or lowercase enums) into a GenerateContent `Gemini.ImageConfig`,
 * stripping Interactions-only `ImageResponseFormat` fields (`delivery`, `mime_type`,
 * `mimeType`, `type`) so the GenerateContent API does not reject unknown fields.
 */
export function convertFieldsToImageConfig(
  imageConfig?: ChatGoogleFields["imageConfig"]
): Gemini.ImageConfig | undefined {
  if (!imageConfig) {
    return undefined;
  }

  const aspectRatio = imageConfig.aspectRatio ?? imageConfig.aspect_ratio;
  const imageSize = imageConfig.imageSize ?? imageConfig.image_size;

  const rawBackground = imageConfig.background;
  const normalizedBackground = rawBackground
    ? (rawBackground.toUpperCase() as Gemini.ImageConfig["background"])
    : undefined;
  const background =
    normalizedBackground && normalizedBackground !== "BACKGROUND_UNSPECIFIED"
      ? normalizedBackground
      : undefined;

  const rawTask = imageConfig.task;
  const normalizedTask = rawTask
    ? (rawTask.toUpperCase() as Gemini.ImageConfig["task"])
    : undefined;
  const task =
    normalizedTask && normalizedTask !== "TASK_UNSPECIFIED"
      ? normalizedTask
      : undefined;

  if (!aspectRatio && !imageSize && !background && !task) {
    return undefined;
  }

  return {
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(imageSize ? { imageSize } : {}),
    ...(background ? { background } : {}),
    ...(task ? { task } : {}),
  };
}

export function mapDetailToMediaResolution(
  detail?: ChatGoogleFields["detail"]
): Gemini.Shared.MediaResolution | undefined {
  switch (detail) {
    case "low":
      return "MEDIA_RESOLUTION_LOW";
    case "high":
      return "MEDIA_RESOLUTION_HIGH";
    default:
      return undefined;
  }
}

type CombinableFields = Omit<BaseChatGoogleParams, "model">;

export function combineGoogleChatModelFields(
  a: CombinableFields,
  b: CombinableFields,
  ...rest: CombinableFields[]
): CombinableFields {
  const combined: CombinableFields = {
    temperature: b.temperature ?? a.temperature,
    topP: b.topP ?? a.topP,
    topK: b.topK ?? a.topK,
    maxOutputTokens: b.maxOutputTokens ?? a.maxOutputTokens,
    presencePenalty: b.presencePenalty ?? a.presencePenalty,
    frequencyPenalty: b.frequencyPenalty ?? a.frequencyPenalty,
    stopSequences: b.stopSequences ?? a.stopSequences,
    seed: b.seed ?? a.seed,
    responseLogprobs: b.responseLogprobs ?? a.responseLogprobs,
    logprobs: b.logprobs ?? a.logprobs,
    safetySettings: b.safetySettings ?? a.safetySettings,
    responseSchema: b.responseSchema ?? a.responseSchema,
    responseMimeType: b.responseMimeType ?? a.responseMimeType,
    responseFormat: b.responseFormat ?? a.responseFormat,
    tools: b.tools ?? a.tools,
    responseModalities: b.responseModalities ?? a.responseModalities,
    enableEnhancedCivicAnswers:
      b.enableEnhancedCivicAnswers ?? a.enableEnhancedCivicAnswers,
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
    store: b.store ?? a.store,
    labels: b.labels ?? a.labels,
    cacheControl: b.cacheControl ?? a.cacheControl,
    audioTranscriptionConfig:
      b.audioTranscriptionConfig ?? a.audioTranscriptionConfig,
    enableAffectiveDialog: b.enableAffectiveDialog ?? a.enableAffectiveDialog,
    translationConfig: b.translationConfig ?? a.translationConfig,
  };
  if (rest.length > 0) {
    return combineGoogleChatModelFields(combined, rest[0], ...rest.slice(1));
  }
  return combined;
}
