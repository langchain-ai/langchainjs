import { describe, expect, test } from "vitest";
import {
  convertFieldsToImageConfig,
  convertFieldsToResponseFormat,
  convertFieldsToThinkingConfig,
  convertFieldsToSpeechConfig,
  convertFieldsToServiceTier,
} from "../generate_content/params.js";
import {
  convertFieldsToInteractionsImageConfig,
  convertFieldsToInteractionsImageTask,
  convertFieldsToInteractionsResponseFormat,
  convertFieldsToInteractionsSpeechConfig,
  convertFieldsToInteractionsThinking,
} from "../interactions/params.js";
import {
  convertReasoningEffortToReasoningTokens,
  convertReasoningTokensToReasoningEffort,
  convertParamsToPlatformType,
  getModelSpecialty,
  requiresThoughtSignatures,
  resolveThinkingLevelForModel,
} from "../shared/params.js";

describe("convertReasoningEffortToReasoningTokens", () => {
  test("returns undefined when effort is undefined", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", undefined)
    ).toBeUndefined();
  });

  test("returns 0 for none/minimal on gemini-2.5-flash", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "none")
    ).toBe(0);
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "minimal")
    ).toBe(0);
  });

  test("returns 128 for none/minimal on other models", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-pro", "none")
    ).toBe(128);
    expect(
      convertReasoningEffortToReasoningTokens("gemini-1.5-pro", "minimal")
    ).toBe(128);
  });

  test("returns 1024 for low across models", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "low")
    ).toBe(1024);
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-pro", "low")
    ).toBe(1024);
  });

  test("returns 8192 for medium across models", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "medium")
    ).toBe(8192);
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-pro", "medium")
    ).toBe(8192);
  });

  test("returns maxTokens for high based on model", () => {
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "high")
    ).toBe(24 * 1024);
    expect(
      convertReasoningEffortToReasoningTokens("gemini-2.5-pro", "high")
    ).toBe(32 * 1024);
  });
});

describe("convertReasoningTokensToReasoningEffort", () => {
  test("returns undefined when budget is undefined", () => {
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash", undefined)
    ).toBeUndefined();
  });

  test("returns minimal for flash-lite default (-1)", () => {
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash-lite", -1)
    ).toBe("minimal");
  });

  test("returns high for other model defaults (-1)", () => {
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash", -1)
    ).toBe("high");
  });

  test("returns minimal for budget 0 (unless gemini-3-pro)", () => {
    expect(convertReasoningTokensToReasoningEffort("gemini-2.5-flash", 0)).toBe(
      "minimal"
    );
    expect(convertReasoningTokensToReasoningEffort("gemini-3-pro", 0)).toBe(
      "low"
    );
  });

  test("maps ranges appropriately", () => {
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash", 1000)
    ).toBe("low");
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash", 5000)
    ).toBe("medium");
    expect(
      convertReasoningTokensToReasoningEffort("gemini-2.5-flash", 10000)
    ).toBe("high");
  });
});

describe("convertFieldsToThinkingConfig", () => {
  test("returns undefined if no thinking budget or effort specified", () => {
    expect(
      convertFieldsToThinkingConfig("gemini-2.5-flash", {})
    ).toBeUndefined();
  });

  test("configures thinkingBudget for gemini-2.5 models", () => {
    const config = convertFieldsToThinkingConfig("gemini-2.5-flash", {
      thinkingBudget: 2048,
    });
    expect(config).toEqual({
      includeThoughts: true,
      thinkingBudget: 2048,
    });
  });

  test("turns off thoughts when budget is 0", () => {
    const config = convertFieldsToThinkingConfig("gemini-2.5-flash-lite", {
      thinkingBudget: 0,
    });
    expect(config).toEqual({
      includeThoughts: false,
      thinkingBudget: 0,
    });
  });

  test.each([
    { thinkingBudget: 0 },
    { maxReasoningTokens: 0 },
    { reasoningEffort: "none" as const },
    { reasoningEffort: "minimal" as const },
  ])("omits zero budget for rerouted gemini-2.5-flash (%o)", (fields) => {
    expect(
      convertFieldsToThinkingConfig("gemini-2.5-flash", fields)
    ).toBeUndefined();
  });

  test("keeps zero budget for gemini-2.5-flash on Vertex", () => {
    expect(
      convertFieldsToThinkingConfig(
        "gemini-2.5-flash",
        { thinkingBudget: 0 },
        "gcp"
      )
    ).toEqual({ includeThoughts: false, thinkingBudget: 0 });
  });

  test("keeps non-zero budgets for gemini-2.5-flash", () => {
    expect(
      convertFieldsToThinkingConfig("gemini-2.5-flash", {
        thinkingBudget: 1024,
      })
    ).toEqual({ includeThoughts: true, thinkingBudget: 1024 });
  });

  test.each([
    "gemini-4-carbon",
    "gemini-4-argon",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
  ])("%s downgrades minimal thinking", (model) => {
    expect(
      convertFieldsToThinkingConfig(model, { reasoningEffort: "minimal" })
    ).toMatchObject({ thinkingLevel: "LOW", includeThoughts: false });
    expect(
      convertFieldsToThinkingConfig(model, { maxReasoningTokens: 0 })
    ).toMatchObject({ thinkingLevel: "LOW", includeThoughts: false });
  });

  test.each(["low", "medium", "high"] as const)(
    "Carbon forwards %s thinking effort",
    (reasoningEffort) => {
      expect(
        convertFieldsToThinkingConfig("gemini-4-carbon", { reasoningEffort })
      ).toMatchObject({ thinkingLevel: reasoningEffort.toUpperCase() });
    }
  );

  test("Carbon leaves the default thinking level to the API", () => {
    expect(
      convertFieldsToThinkingConfig("gemini-4-carbon", {})
    ).toBeUndefined();
  });

  test.each([
    "gemini-3-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-helium",
  ])("%s preserves minimal thinking support", (model) => {
    expect(
      convertFieldsToThinkingConfig(model, { reasoningEffort: "minimal" })
    ).toMatchObject({ thinkingLevel: "MINIMAL", includeThoughts: false });
  });

  test.each([
    "gemini-4-hydrogen",
    "gemini-4-neon",
    "models/gemini-4-neon",
    "gemini-helium",
    "models/gemini-helium",
  ])("%s keeps xhigh because its profile lists it", (model) => {
    expect(
      convertFieldsToThinkingConfig(model, { reasoningEffort: "xhigh" })
    ).toMatchObject({ thinkingLevel: "XHIGH" });
  });

  test.each(["minimal", "low", "medium", "high", "xhigh"] as const)(
    "gemini-helium preserves %s thinking level",
    (reasoningEffort) => {
      expect(
        convertFieldsToThinkingConfig("gemini-helium", { reasoningEffort })
      ).toEqual({
        includeThoughts: reasoningEffort !== "minimal",
        thinkingLevel: reasoningEffort.toUpperCase(),
      });
    }
  );

  test.each([
    "gemini-4-carbon",
    "gemini-3.5-flash",
    "gemini-3.8-flash",
    "gemini-3-pro-image",
    "gemini-nano-banana-3",
  ])("%s downgrades xhigh to high", (model) => {
    expect(
      convertFieldsToThinkingConfig(model, { reasoningEffort: "xhigh" })
    ).toMatchObject({ thinkingLevel: "HIGH" });
  });

  test("clamps unsupported thinking levels using profile reasoningEffortLevels", () => {
    // gemini-3-pro-image supports ["low", "high"]:
    // minimal -> lowest ("low"), medium -> highest at or below ("low"), xhigh -> "high"
    expect(
      convertFieldsToThinkingConfig("gemini-3-pro-image", {
        reasoningEffort: "minimal",
      })
    ).toEqual({ includeThoughts: false, thinkingLevel: "LOW" });
    expect(
      convertFieldsToThinkingConfig("gemini-3-pro-image", {
        reasoningEffort: "medium",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "LOW" });
    expect(
      convertFieldsToThinkingConfig("gemini-3-pro-image", {
        reasoningEffort: "high",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "HIGH" });

    // gemini-3.1-flash-image-preview supports ["minimal", "high"]:
    // low and medium clamp down to "minimal" while preserving includeThoughts: true
    expect(
      convertFieldsToThinkingConfig("gemini-3.1-flash-image-preview", {
        reasoningEffort: "low",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "MINIMAL" });
    expect(
      convertFieldsToThinkingConfig("gemini-3.1-flash-image-preview", {
        reasoningEffort: "medium",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "MINIMAL" });
    expect(
      convertFieldsToThinkingConfig("gemini-3.1-flash-image-preview", {
        reasoningEffort: "xhigh",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "HIGH" });

    // Listed with "minimal" in its profile.
    expect(
      convertFieldsToThinkingConfig("gemini-3.5-flash-lite", {
        reasoningEffort: "minimal",
      })
    ).toMatchObject({ thinkingLevel: "MINIMAL" });
    // Has a profile, but its levels omit "minimal".
    expect(
      convertFieldsToThinkingConfig("gemini-3.1-pro-preview", {
        reasoningEffort: "minimal",
      })
    ).toMatchObject({ thinkingLevel: "LOW" });
  });

  test.each([
    "gemini-10-pro",
    "gemini-3.5-flash-unlisted",
    "gemini-4-unlisted",
    "gemini-lithium",
    "gemini-pro-latest",
  ])(
    "%s passes through requested thinking levels when profile omits reasoningEffortLevels",
    (model) => {
      expect(
        convertFieldsToThinkingConfig(model, { reasoningEffort: "minimal" })
      ).toEqual({ includeThoughts: false, thinkingLevel: "MINIMAL" });
      expect(
        convertFieldsToThinkingConfig(model, { reasoningEffort: "xhigh" })
      ).toEqual({ includeThoughts: true, thinkingLevel: "XHIGH" });
    }
  );

  test("resolveThinkingLevelForModel returns lowercase resolved levels", () => {
    expect(resolveThinkingLevelForModel("gemini-helium", "XHIGH")).toBe(
      "xhigh"
    );
    expect(resolveThinkingLevelForModel("gemini-3-pro-image", "medium")).toBe(
      "low"
    );
    expect(resolveThinkingLevelForModel("gemini-nano-banana-3", "low")).toBe(
      "minimal"
    );
    expect(resolveThinkingLevelForModel("gemini-4-carbon", "minimal")).toBe(
      "low"
    );
    expect(resolveThinkingLevelForModel("gemini-lithium", "xhigh")).toBe(
      "xhigh"
    );
  });

  test("passes through future/unrecognized thinking levels on level-based models", () => {
    expect(
      convertFieldsToThinkingConfig("gemini-4-future", {
        reasoningEffort: "hyper",
      })
    ).toEqual({
      includeThoughts: true,
      thinkingLevel: "HYPER",
    });
    expect(
      convertFieldsToThinkingConfig("gemini-2.5-flash", {
        reasoningEffort: "hyper",
      })
    ).toBeUndefined();
  });
});

describe("convertFieldsToSpeechConfig", () => {
  test("returns undefined when no speechConfig is provided", () => {
    expect(convertFieldsToSpeechConfig({})).toBeUndefined();
  });

  test("converts voice string to prebuiltVoiceConfig", () => {
    const config = convertFieldsToSpeechConfig({
      speechConfig: "Puck",
    });
    expect(config).toEqual({
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: "Puck",
        },
      },
    });
  });

  test("passes through existing wire SpeechConfig", () => {
    const wireConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: "Puck",
        },
      },
    };
    expect(convertFieldsToSpeechConfig({ speechConfig: wireConfig })).toEqual(
      wireConfig
    );
  });
});

describe("convertFieldsToServiceTier", () => {
  test("returns empty object for gcp platform", () => {
    expect(convertFieldsToServiceTier("gcp", { serviceTier: "flex" })).toEqual(
      {}
    );
  });

  test("returns serviceTier for valid gai settable tier", () => {
    expect(convertFieldsToServiceTier("gai", { serviceTier: "flex" })).toEqual({
      serviceTier: "flex",
    });
    expect(
      convertFieldsToServiceTier("gai", { serviceTier: "priority" })
    ).toEqual({ serviceTier: "priority" });
  });

  test("returns empty object for invalid/unset serviceTier", () => {
    expect(convertFieldsToServiceTier("gai", {})).toEqual({});
  });
});

describe("convertParamsToPlatformType", () => {
  test("returns explicit platformType when set", () => {
    expect(convertParamsToPlatformType({ platformType: "gai" })).toBe("gai");
    expect(convertParamsToPlatformType({ platformType: "gcp" })).toBe("gcp");
  });

  test("maps vertexai: true to gcp", () => {
    expect(convertParamsToPlatformType({ vertexai: true })).toBe("gcp");
  });

  test("returns undefined when unset", () => {
    expect(convertParamsToPlatformType(undefined)).toBeUndefined();
    expect(convertParamsToPlatformType({})).toBeUndefined();
  });
});

describe("requiresThoughtSignatures", () => {
  test.each([
    ["gemini-3.5-flash-lite", true],
    ["gemini-3.8-flash", true],
    ["gemini-4-carbon", true],
    ["gemini-helium", true],
    ["models/gemini-helium", true],
    ["gemini-lithium", true],
    ["gemini-pro-latest", true],
    ["gemini-2.5-flash", true],
    ["gemini-2.5-pro", true],
    ["models/gemini-2.5-pro", true],
    ["GEMINI-2.5-FLASH", true],
    ["gemini-2.5-flash-lite", false],
    ["gemini-2.5-flash-image", false],
    ["gemini-2.5-flash-preview-tts", false],
    ["gemini-2.0-flash", false],
    ["gemini-embedding-001", false],
    ["gemini-embedding-2", false],
    ["gemma-3-27b-it", false],
    ["lyria-3.5", false],
    ["lyria-4", false],
    ["", false],
    [undefined, false],
  ])("%s -> %s", (model, expected) => {
    expect(requiresThoughtSignatures(model)).toBe(expected);
  });

  test("covers rerouted models on the Gemini API", () => {
    expect(requiresThoughtSignatures("gemini-2.5-flash", "gai")).toBe(true);
  });

  test("suppresses thinkingConfig for Lyria models (reasoningOutput: false)", () => {
    expect(
      convertFieldsToThinkingConfig("lyria-3.5", { reasoningEffort: "medium" })
    ).toBeUndefined();
    expect(
      convertFieldsToThinkingConfig("lyria-4", { reasoningEffort: "high" })
    ).toBeUndefined();
  });
});

describe("requiresThoughtSignatures on Vertex", () => {
  test.each([
    ["gemini-2.5-flash", false],
    ["gemini-2.5-pro", false],
    ["gemini-3.8-flash", true],
    ["gemini-helium", true],
  ])("%s -> %s", (model, expected) => {
    expect(requiresThoughtSignatures(model, "gcp")).toBe(expected);
  });
});

describe("nano-banana model helpers and thinking config", () => {
  test("getModelSpecialty identifies nano-banana and image models", () => {
    expect(getModelSpecialty("gemini-nano-banana-3")).toBe("nano-banana");
    expect(getModelSpecialty("gemini-nano-banana-2.1")).toBe("nano-banana");
    expect(getModelSpecialty("gemini-3.1-flash-image")).toBe("image");
  });

  test("gemini-nano-banana-3 maps low -> minimal and emits thinkingLevel for minimal/medium/high", () => {
    expect(
      convertFieldsToThinkingConfig("gemini-nano-banana-3", {
        reasoningEffort: "low",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "MINIMAL" });

    expect(
      convertFieldsToThinkingConfig("gemini-nano-banana-3", {
        reasoningEffort: "minimal",
      })
    ).toEqual({ includeThoughts: false, thinkingLevel: "MINIMAL" });

    expect(
      convertFieldsToThinkingConfig("gemini-nano-banana-3", {
        reasoningEffort: "medium",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "MEDIUM" });

    expect(
      convertFieldsToThinkingConfig("gemini-nano-banana-3", {
        reasoningEffort: "high",
      })
    ).toEqual({ includeThoughts: true, thinkingLevel: "HIGH" });

    // Older nano-banana (< 3) omits thinkingLevel
    expect(
      convertFieldsToThinkingConfig("gemini-nano-banana-2.1", {
        reasoningEffort: "high",
      })
    ).toEqual({ includeThoughts: true });
  });

  test("Interactions thinking maps gemini-nano-banana-3 low -> minimal", () => {
    expect(
      convertFieldsToInteractionsThinking("gemini-nano-banana-3", {
        reasoningEffort: "low",
      })
    ).toMatchObject({ thinking_level: "minimal" });
  });
});

describe("convertFieldsToImageConfig (GenContent)", () => {
  test("normalizes camelCase/snake_case and uppercase enums while stripping Interactions-only fields", () => {
    expect(
      convertFieldsToImageConfig({
        aspect_ratio: "16:9",
        image_size: "4K",
        background: "transparent",
        task: "upscale",
        delivery: "inline",
        mime_type: "image/png",
      })
    ).toEqual({
      aspectRatio: "16:9",
      imageSize: "4K",
      background: "TRANSPARENT",
      task: "UPSCALE",
    });
  });

  test("omits unspecified background and task values", () => {
    expect(
      convertFieldsToImageConfig({
        background: "BACKGROUND_UNSPECIFIED",
        task: "TASK_UNSPECIFIED",
      })
    ).toBeUndefined();
  });
});

describe("Interactions image config & task conversion", () => {
  test("maps background, 8K size, image/png mimeType, and delivery to ImageResponseFormat", () => {
    expect(
      convertFieldsToInteractionsImageConfig({
        aspectRatio: "1:1",
        imageSize: "8K",
        background: "TRANSPARENT",
        mimeType: "image/png",
        delivery: "inline",
      })
    ).toEqual({
      aspect_ratio: "1:1",
      background: "transparent",
      image_size: "8K",
      mime_type: "image/png",
      delivery: "inline",
    });

    expect(
      convertFieldsToInteractionsResponseFormat({
        responseModalities: ["IMAGE"],
        imageConfig: {
          background: "OPAQUE",
          imageSize: "2K",
        },
        responseMimeType: "image/png",
      })
    ).toEqual({
      type: "image",
      background: "opaque",
      image_size: "2K",
      mime_type: "image/png",
    });
  });

  test("maps task to Interactions ImageConfig", () => {
    expect(convertFieldsToInteractionsImageTask({ task: "UPSCALE" })).toEqual({
      task: "upscale",
    });
    expect(
      convertFieldsToInteractionsImageTask({ task: "svg_layering" })
    ).toEqual({ task: "svg_layering" });
    expect(
      convertFieldsToInteractionsImageTask({ task: "TASK_UNSPECIFIED" })
    ).toBeUndefined();
  });
});

describe("shared responseFormat conversion (GenContent & Interactions)", () => {
  test("GenContent converts friendly case-insensitive strings, Interactions entries, and JSON schemas to protobuf enums", () => {
    expect(
      convertFieldsToResponseFormat({
        responseFormat: {
          text: {
            mimeType: "APPLICATION/JSON",
            schema: {
              type: "object",
              properties: { answer: { type: "string" } },
            },
          },
          image: {
            aspectRatio: "16:9",
            imageSize: "2k",
            mimeType: "image/png",
            delivery: "inline",
            background: "transparent", // dropped on GenContent
          },
          audio: {
            mimeType: "AUDIO/OGG_OPUS",
            bitRate: 64000,
            sampleRate: 24000,
            delivery: "URI",
          },
          video: {
            aspectRatio: "16:9",
            resolution: "720p",
          }, // dropped on GenContent
        },
      })
    ).toEqual({
      text: {
        mimeType: "APPLICATION_JSON",
        schema: { type: "object", properties: { answer: { type: "string" } } },
      },
      image: {
        aspectRatio: "ASPECT_RATIO_SIXTEEN_BY_NINE",
        imageSize: "IMAGE_SIZE_TWO_K",
        mimeType: "IMAGE_PNG",
        delivery: "INLINE",
      },
      audio: {
        mimeType: "AUDIO_OGG_OPUS",
        bitRate: 64000,
        sampleRate: 24000,
        delivery: "URI",
      },
    });

    // Accepts Interactions-style typed entry with snake_case keys and friendly strings
    expect(
      convertFieldsToResponseFormat({
        responseFormat: {
          type: "image",
          aspect_ratio: "1:1",
          image_size: "1k",
          mime_type: "IMAGE/JPEG",
          background: "opaque",
        },
      })
    ).toEqual({
      image: {
        aspectRatio: "ASPECT_RATIO_ONE_BY_ONE",
        imageSize: "IMAGE_SIZE_ONE_K",
        mimeType: "IMAGE_JPEG",
      },
    });

    // Wraps raw JSON Schema into `{ text: { mimeType: "APPLICATION_JSON", schema } }`
    const rawSchema = {
      type: "object",
      properties: { name: { type: "string" } },
    };
    expect(
      convertFieldsToResponseFormat({ responseFormat: rawSchema })
    ).toEqual({
      text: {
        mimeType: "APPLICATION_JSON",
        schema: rawSchema,
      },
    });

    // Passes unrecognized strings through as-is
    expect(
      convertFieldsToResponseFormat({
        responseFormat: {
          image: {
            aspectRatio: "16:10",
            imageSize: "8K",
            mimeType: "image/webp",
          },
        },
      })
    ).toEqual({
      image: {
        aspectRatio: "16:10",
        imageSize: "8K",
        mimeType: "image/webp",
      },
    });

    // Video-only config produces undefined on GenContent
    expect(
      convertFieldsToResponseFormat({
        responseFormat: { video: { resolution: "1080p" } },
      })
    ).toBeUndefined();
  });

  test("Interactions lowercases strings (uppercases image_size) and prefers camelCase over snake_case", () => {
    expect(
      convertFieldsToInteractionsResponseFormat({
        responseFormat: {
          text: {
            mimeType: "APPLICATION/JSON",
            schema: {
              type: "object",
              properties: { ok: { type: "boolean" } },
            },
          },
          image: {
            aspectRatio: "16:9",
            imageSize: "8k",
            mimeType: "IMAGE/PNG",
            delivery: "INLINE",
            background: "TRANSPARENT",
          },
          audio: {
            mimeType: "AUDIO/MP3",
            bitRate: 128000,
            sampleRate: 24000,
            delivery: "URI",
          },
          video: {
            aspectRatio: "16:9",
            resolution: "4K",
            duration: "5s",
            delivery: "INLINE",
          },
        },
      })
    ).toEqual([
      {
        type: "text",
        mime_type: "application/json",
        schema: { type: "object", properties: { ok: { type: "boolean" } } },
      },
      {
        type: "image",
        aspect_ratio: "16:9",
        background: "transparent",
        image_size: "8K",
        mime_type: "image/png",
        delivery: "inline",
      },
      {
        type: "audio",
        mime_type: "audio/mp3",
        bit_rate: 128000,
        sample_rate: 24000,
        delivery: "uri",
      },
      {
        type: "video",
        aspect_ratio: "16:9",
        resolution: "4k",
        duration: "5s",
        delivery: "inline",
      },
    ]);

    // Prefers camelCase over snake_case when both are set, and passes unrecognized strings through
    expect(
      convertFieldsToInteractionsResponseFormat({
        responseFormat: {
          image: {
            aspectRatio: "1:1",
            aspect_ratio: "16:9",
            imageSize: "1k",
            mimeType: "image/webp",
            background: "custom_bg",
          },
        },
      })
    ).toEqual({
      type: "image",
      aspect_ratio: "1:1",
      image_size: "1K",
      mime_type: "image/webp",
      background: "custom_bg",
    });

    // Native raw JSON schema passes through unchanged
    const rawSchema = {
      type: "object",
      properties: { title: { type: "string" } },
    };
    expect(
      convertFieldsToInteractionsResponseFormat({ responseFormat: rawSchema })
    ).toEqual(rawSchema);
  });
});

describe("structured_speech_config and SpeakerConfig conversion", () => {
  test("passes through Interactions SpeakerConfig directly", () => {
    const speakerConfig = {
      speakers: [{ speaker: "Host", voice: "Kore", language: "en-US" }],
      text_normalization: "enabled" as const,
    };
    expect(
      convertFieldsToInteractionsSpeechConfig({ speechConfig: speakerConfig })
    ).toEqual(speakerConfig);
  });

  test("maps GenContent SpeechConfig with textNormalization and VoiceConfig.voice to SpeakerConfig", () => {
    expect(
      convertFieldsToInteractionsSpeechConfig({
        speechConfig: {
          languageCode: "en-US",
          textNormalization: "AUTO",
          voiceConfig: { voice: "voice_123" },
        },
      })
    ).toEqual({
      speakers: [{ voice: "voice_123", language: "en-US" }],
      text_normalization: "auto",
    });
  });

  test("maps Interactions SpeakerConfig back to GenContent SpeechConfig", () => {
    expect(
      convertFieldsToSpeechConfig({
        speechConfig: {
          speakers: [
            { speaker: "Alice", voice: "Kore", language: "en-US" },
            { speaker: "Bob", voice: "Orus", language: "en-US" },
          ],
          text_normalization: "disabled",
        },
      })
    ).toEqual({
      languageCode: "en-US",
      textNormalization: "DISABLED",
      multiSpeakerVoiceConfig: {
        speakerVoiceConfigs: [
          {
            speaker: "Alice",
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
          },
          {
            speaker: "Bob",
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Orus" } },
          },
        ],
      },
    });
  });
});
