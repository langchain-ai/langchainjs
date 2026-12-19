import type { ModelProfile } from "@langchain/core/language_models/profile";
import type {
  BaseChatGoogleParams,
  GooglePlatformType,
  Gemini,
} from "../../chat_models/types.js";
import PROFILES from "../../chat_models/profiles.js";

/**
 * Canonical ordering of Gemini thinking/reasoning effort levels from lowest
 * to highest. Used by {@link resolveThinkingLevelForModel} to clamp an
 * unsupported requested level to the nearest valid level declared in a
 * model's profile.
 */
export const THINKING_LEVEL_ORDER = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;

/**
 * Converts a reasoning "effort" level value (e.g., "minimal", "low", "medium", "high")
 * to a corresponding reasoning token budget, depending on the target Gemini model.
 *
 * This mapping is essential when configuring Google Gemini API calls with reasoning
 * effort/level fields (as in the Gemini OpenAI-compatible API) or when translating
 * user-friendly configuration to explicit token budgets.
 *
 * - The mapping is refined to reflect the constraints documented by Google:
 *   - For "gemini-2.5-flash" models, token budgets may be set as low as 0 and up to 24k.
 *   - For other Gemini models, minimum is 128, maximum is 32k.
 * - Standard effort levels and their token mappings:
 *   - "none" / "minimal": lowest allowed (minTokens)
 *   - "low": 1k tokens
 *   - "medium": 8k tokens
 *   - "high" / "xhigh": maximum allowed for the model (maxTokens)
 * - See reference:
 *   https://ai.google.dev/gemini-api/docs/thinking#thinking-levels
 *   https://ai.google.dev/gemini-api/docs/openai#thinking
 *
 * @param {string | undefined} modelName
 *   The Gemini model name (e.g., "gemini-2.5-flash"). Used to determine token range constraints.
 * @param {string | undefined} effort
 *   The reasoning effort level: one of "none", "minimal", "low", "medium", "high",
 *   "xhigh" (case-insensitive). If undefined, the function returns undefined.
 * @returns {number | undefined}
 *   The corresponding token count for the given effort and model. Returns undefined if
 *   the effort is not recognized or not provided.
 *
 * @example
 * convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "medium") // 8192
 * convertReasoningEffortToReasoningTokens("gemini-1.5-pro", "high") // 32768
 * convertReasoningEffortToReasoningTokens("gemini-2.5-flash", "none") // 0
 * convertReasoningEffortToReasoningTokens(undefined, "low") // 1024
 */
export function convertReasoningEffortToReasoningTokens(
  modelName?: string,
  effort?: string
): number | undefined {
  if (effort === undefined) {
    return undefined;
  }

  // gemini-2.5-flash and -flash-lite can be disabled. Others can't.
  // https://ai.google.dev/gemini-api/docs/thinking#thinking-levels
  const minTokens: number = modelName?.startsWith("gemini-2.5-flash") ? 0 : 128;
  const maxTokens: number = modelName?.startsWith("gemini-2.5-flash")
    ? 24 * 1024
    : 32 * 1024;

  const normalizedEffort = effort.toLowerCase();
  switch (normalizedEffort) {
    case "none":
    case "minimal":
      return minTokens;
    case "low":
      // Defined as 1k by https://ai.google.dev/gemini-api/docs/openai#thinking
      return 1024;
    case "medium":
      // Defined as 8k by https://ai.google.dev/gemini-api/docs/openai#thinking
      return 8 * 1024;
    case "high":
      // Defined as 24k or 32k (model-dependent) by https://ai.google.dev/gemini-api/docs/openai#thinking
      return maxTokens;
    case "xhigh":
      return maxTokens;
    default:
      return undefined;
  }
}

/**
 * Converts a reasoning token budget (e.g., 0, 1024, 8192, 32768) to its corresponding
 * reasoning "effort" level, as used in the Google Gemini API ("minimal", "low", "medium", "high").
 *
 * This is the inverse of {@link convertReasoningEffortToReasoningTokens}. It is useful for
 * translating explicit numeric settings (often surfaced in raw API responses or configs)
 * into user-facing friendly reasoning levels/labels. The mapping relies on Google's
 * documented reasoning levels for different models:
 *
 * - -1 means default effort (per API documentation: this is "minimal" for flash-lite models
 *   and "high" (dynamic) for others).
 * - 0 means "minimal" unless the model is "gemini-3-pro", for which it maps to "low".
 * - <= 1024 tokens: "low"
 * - <= 8192 tokens: "medium" (unless model is "gemini-3-pro", for which it reverts to "low")
 * - > 8192: "high"
 *
 * Reference:
 *   https://ai.google.dev/gemini-api/docs/thinking#thinking-levels
 *   https://ai.google.dev/gemini-api/docs/openai#thinking
 *
 * @param {string | undefined} model
 *   The Gemini model name (e.g., "gemini-3-pro"). Used for model-specific special cases.
 * @param {number | undefined} reasoningTokens
 *   The token budget to convert. If undefined, the function returns undefined.
 * @returns {Lowercase<Gemini.Shared.ThinkingLevel> | undefined}
 *   The reasoning "effort" level ("minimal", "low", "medium", "high") or undefined if input is not valid.
 *
 * @example
 * convertReasoningTokensToReasoningEffort("gemini-3-pro", 0) // "low"
 * convertReasoningTokensToReasoningEffort("gemini-1.5-pro", 0) // "minimal"
 * convertReasoningTokensToReasoningEffort(undefined, 1024) // "low"
 * convertReasoningTokensToReasoningEffort(undefined, -1) // "high"
 * convertReasoningTokensToReasoningEffort(undefined, 9000) // "high"
 */
export function convertReasoningTokensToReasoningEffort(
  model?: string,
  reasoningTokens?: number
): Gemini.Shared.ThinkingLevel | undefined {
  if (typeof reasoningTokens === "undefined") {
    return undefined;
  } else if (reasoningTokens === -1) {
    // -1 means "minimal" for flash-lite models and "high"/dynamic for others
    // ("default" per https://ai.google.dev/gemini-api/docs/thinking#thinking-levels)
    if (model && getModelLevel(model) === "flash-lite") {
      return "minimal";
    }
    return "high";
  } else if (reasoningTokens === 0) {
    if (model?.startsWith("gemini-3-pro")) {
      return "low";
    } else {
      return "minimal";
    }
  } else if (reasoningTokens <= 1024) {
    return "low";
  } else if (reasoningTokens <= 8192) {
    if (model?.startsWith("gemini-3-pro")) {
      return "low";
    } else {
      return "medium";
    }
  } else {
    return "high";
  }
}

/**
 * Infers and returns the Google platform type from the provided chat model parameters.
 *
 * This function helps determine which Google platform (e.g., Vertex AI on GCP or the public API)
 * should be used for calling Gemini/PaLM endpoints, based on the options provided in
 * {@link BaseChatGoogleParams} (such as model constructors or call options).
 */
export function convertParamsToPlatformType(params: {
  platformType?: GooglePlatformType;
  vertexai?: boolean;
}): GooglePlatformType | undefined {
  if (typeof params === "undefined") {
    return undefined;
  }
  if (typeof params.platformType !== "undefined") {
    return params.platformType;
  }
  if (params.vertexai === true) {
    return "gcp";
  }
  return undefined;
}

/**
 * Returns the model family from a Gemini model name.
 * e.g. "gemini-2.5-flash" → "gemini"
 */
export function getModelFamily(model: string): string {
  return model.split("-")[0];
}

// From 2026-12-01 Google serves these with Gemini 3.x models
// (2.5-pro -> 3.8-flash, 2.5-flash -> 3.5-flash-lite).
const REROUTED_GEMINI_25_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro"];

/**
 * Lowercases a model name and strips any resource path (e.g. "models/").
 */
export function normalizeModelName(model?: string): string {
  return model?.toLowerCase().split("/").pop() ?? "";
}

/**
 * Looks up a model's profile in {@link PROFILES} after normalizing its name
 * (stripping resource prefixes such as `"models/"` and lowercasing).
 */
export function getModelProfile(model?: string): ModelProfile | undefined {
  const name = normalizeModelName(model);
  return name ? PROFILES[name] : undefined;
}

/**
 * Resolves a requested thinking/reasoning effort level against the levels
 * declared in `model`'s profile (`reasoningEffortLevels`), returning a
 * lowercase level name.
 *
 * Resolution rules:
 * 1. If the model has no profile or does not declare `reasoningEffortLevels`,
 *    its constraints are unknown, so the requested level is passed through
 *    unchanged (no default level set is assumed).
 * 2. If the requested level is listed in `reasoningEffortLevels`, return it
 *    unchanged.
 * 3. If the requested level is not in {@link THINKING_LEVEL_ORDER} (for
 *    example, a newly introduced API level), return it unchanged so callers
 *    are not blocked waiting for a profile update.
 * 4. Otherwise, return the highest supported level below the requested level
 *    in {@link THINKING_LEVEL_ORDER} (e.g. `"low"` -> `"minimal"` on a model
 *    supporting `["minimal", "medium", "high"]`; `"xhigh"` -> `"high"` when
 *    `"xhigh"` is unsupported).
 * 5. If no supported level exists below the requested level (e.g. `"minimal"`
 *    requested on a model whose lowest level is `"low"`), return the lowest
 *    supported level for that model.
 *
 * @param model          Gemini model name (may include a `"models/"` prefix).
 * @param requestedLevel User-requested level (any casing).
 * @returns Normalized lowercase thinking level to send to the API.
 */
export function resolveThinkingLevelForModel(
  model: string,
  requestedLevel: string
): string {
  const normalized = requestedLevel.toLowerCase();
  const supportedLevels = getModelProfile(model)?.reasoningEffortLevels;

  // When a model's profile does not list supported levels, accept whatever
  // level the caller requested rather than guessing constraints.
  if (!supportedLevels || supportedLevels.length === 0) {
    return normalized;
  }

  // Exact match: the model explicitly supports the requested level.
  if (supportedLevels.includes(normalized)) {
    return normalized;
  }

  // Unknown / future level name outside the canonical ordering: pass through.
  const requestedIdx = THINKING_LEVEL_ORDER.indexOf(
    normalized as (typeof THINKING_LEVEL_ORDER)[number]
  );
  if (requestedIdx === -1) {
    return normalized;
  }

  // Step down to the highest supported level strictly below the requested level.
  for (let i = requestedIdx - 1; i >= 0; i -= 1) {
    const candidate = THINKING_LEVEL_ORDER[i];
    if (supportedLevels.includes(candidate)) {
      return candidate;
    }
  }

  // Nothing exists below the requested level (e.g. "minimal" on a model whose
  // minimum is "low"): return the lowest supported level in canonical order.
  for (const candidate of THINKING_LEVEL_ORDER) {
    if (supportedLevels.includes(candidate)) {
      return candidate;
    }
  }

  // Fallback if a profile only lists custom level names outside the canonical list.
  return supportedLevels[0];
}

/**
 * Returns true for Gemini 2.5 models that Google serves with a Gemini 3.x model.
 * Only the Gemini API reroutes them; Vertex AI ("gcp") does not.
 */
function isReroutedGemini25Model(
  model?: string,
  platform?: GooglePlatformType
): boolean {
  return (
    platform !== "gcp" &&
    REROUTED_GEMINI_25_MODELS.includes(normalizeModelName(model))
  );
}

/**
 * Returns true if the model rejects function calls without a thought signature.
 *
 * All current and future Gemini reasoning models (including versionless names
 * such as `gemini-helium` and rolling aliases like `gemini-pro-latest`) require
 * thought signatures, with the exception of:
 * - Non-Gemini models (e.g. Gemma, Lyria)
 * - Legacy Gemini 1.x / 2.x models and non-rerouted Gemini 2.5 models
 *   (on the Gemini API, `gemini-2.5-flash` and `gemini-2.5-pro` are rerouted
 *   to Gemini 3.x and therefore *do* require thought signatures)
 * - Models whose profile explicitly sets `reasoningOutput: false` (e.g.
 *   embeddings, TTS, legacy image models)
 */
export function requiresThoughtSignatures(
  model?: string,
  platform?: GooglePlatformType
): boolean {
  const name = normalizeModelName(model);
  if (!name.startsWith("gemini-")) {
    return false;
  }
  if (isReroutedGemini25Model(name, platform)) {
    return true;
  }
  // Legacy Gemini 1.x / 2.x models (and non-rerouted Gemini 2.5 models,
  // including all Gemini 2.5 models on Vertex AI) do not require thought signatures.
  if (/^gemini-[12](?:\.|-|$)/.test(name)) {
    return false;
  }
  if (PROFILES[name]?.reasoningOutput === false) {
    return false;
  }
  return true;
}

/**
 * Returns the model level from a Gemini model name.
 * e.g. "gemini-2.5-flash" → "flash", "gemini-2.5-flash-lite" → "flash-lite"
 */
export function getModelLevel(model: string): string {
  const parts = model.split("-");
  let ret = parts[2];
  if (ret === "flash" && parts[3] === "lite") {
    ret = "flash-lite";
  }
  return ret;
}

/**
 * Returns the model specialty from a Gemini model name.
 * e.g. "gemini-nano-banana-3" → "nano-banana",
 *      "gemini-2.5-flash-preview-image" → "image",
 *      "gemini-2.5-flash-preview-tts" → "tts",
 *      "gemini-2.5-flash" → ""
 */
export function getModelSpecialty(model: string): string {
  if (model.includes("nano-banana")) {
    return "nano-banana";
  } else if (model.includes("image")) {
    return "image";
  } else if (model.includes("tts")) {
    return "tts";
  } else {
    return "";
  }
}

export function getGoogleChatModelParams<TParams extends BaseChatGoogleParams>(
  modelOrParams: string | TParams,
  paramsArg?: Omit<TParams, "model">
): TParams {
  const model =
    typeof modelOrParams === "string" ? modelOrParams : modelOrParams.model;
  const params = typeof modelOrParams === "string" ? paramsArg : modelOrParams;
  return { model, ...params } as TParams;
}

const KNOWN_MODALITY_KEYS = new Set(["text", "image", "audio", "video"]);

export type ParsedResponseFormat =
  | {
      kind: "modalities";
      wasArray: boolean;
      entries: Gemini.Shared.ResponseFormatEntry[];
    }
  | {
      kind: "json_schema";
      schema: Record<string, unknown>;
    };

function isTypedResponseFormatEntry(
  value: unknown
): value is Gemini.Shared.ResponseFormatEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const rawType = (value as { type?: unknown }).type;
  return (
    typeof rawType === "string" &&
    KNOWN_MODALITY_KEYS.has(rawType.toLowerCase())
  );
}

/**
 * Parses a unified `Gemini.Shared.ResponseFormat` into either:
 * - `{ kind: "modalities", entries }` for flat modality maps
 *   (`{ text?, image?, audio?, video? }`), single typed entries
 *   (`{ type: "image", ... }`), or arrays of typed entries; or
 * - `{ kind: "json_schema", schema }` for raw JSON Schema objects
 *   (e.g. `{ type: "object", properties: { ... } }`).
 */
export function parseSharedResponseFormat(
  responseFormat: unknown
): ParsedResponseFormat | undefined {
  if (typeof responseFormat !== "object" || responseFormat === null) {
    return undefined;
  }

  // Case 1: Array of Interactions-style typed ResponseFormat entries.
  if (Array.isArray(responseFormat)) {
    const entries: Gemini.Shared.ResponseFormatEntry[] = [];
    for (const item of responseFormat) {
      if (isTypedResponseFormatEntry(item)) {
        entries.push({
          ...item,
          type: item.type.toLowerCase() as Gemini.Shared.ResponseFormatEntry["type"],
        } as Gemini.Shared.ResponseFormatEntry);
      }
    }
    return entries.length > 0
      ? { kind: "modalities", wasArray: true, entries }
      : undefined;
  }

  // Case 2: Single Interactions-style typed ResponseFormat entry (`{ type: "text" | "image" | "audio" | "video", ... }`).
  if (isTypedResponseFormatEntry(responseFormat)) {
    return {
      kind: "modalities",
      wasArray: false,
      entries: [
        {
          ...responseFormat,
          type: responseFormat.type.toLowerCase() as Gemini.Shared.ResponseFormatEntry["type"],
        } as Gemini.Shared.ResponseFormatEntry,
      ],
    };
  }

  // Case 3: Flat per-modality map (`{ text?, image?, audio?, video? }`) without JSON Schema markers.
  const obj = responseFormat as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (
    keys.length > 0 &&
    !("type" in obj) &&
    !("properties" in obj) &&
    !("$schema" in obj) &&
    keys.every((k) => KNOWN_MODALITY_KEYS.has(k)) &&
    keys.some(
      (k) =>
        typeof obj[k] === "object" && obj[k] !== null && !Array.isArray(obj[k])
    )
  ) {
    const entries: Gemini.Shared.ResponseFormatEntry[] = [];
    for (const key of ["text", "image", "audio", "video"] as const) {
      const value = obj[key];
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        entries.push({
          ...(value as Record<string, unknown>),
          type: key,
        } as Gemini.Shared.ResponseFormatEntry);
      }
    }
    return entries.length > 0
      ? { kind: "modalities", wasArray: false, entries }
      : undefined;
  }

  // Case 4: Raw JSON Schema object (e.g. `{ type: "object", properties: { ... } }`).
  return { kind: "json_schema", schema: obj };
}
