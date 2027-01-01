import type { AIMessage, AIMessageChunk } from "../ai.js";
import type { ContentBlock } from "../content/index.js";
import type { FinishReason } from "../../language_models/event.js";

import {
  ANTHROPIC_FINISH_REASONS,
  ChatAnthropicTranslator,
  translateAnthropicFinishReason,
} from "./anthropic.js";
import {
  ChatBedrockConverseTranslator,
  translateBedrockConverseFinishReason,
} from "./bedrock_converse.js";
import { ChatDeepSeekTranslator } from "./deepseek.js";
import {
  ChatGoogleGenAITranslator,
  translateGeminiFinishReason,
} from "./google_genai.js";
import { ChatVertexTranslator } from "./google_vertexai.js";
import { ChatGroqTranslator } from "./groq.js";
import { ChatOllamaTranslator, translateOllamaFinishReason } from "./ollama.js";
import {
  ChatOpenAITranslator,
  translateChatCompletionsFinishReason,
} from "./openai.js";
import { ChatOpenRouterTranslator } from "./openrouter.js";
import { ChatXAITranslator } from "./xai.js";
import { ChatGoogleTranslator } from "./google.js";

export interface StandardContentBlockTranslator {
  translateContent(message: AIMessage): Array<ContentBlock.Standard>;
  translateContentChunk(chunk: AIMessageChunk): Array<ContentBlock.Standard>;
  translateFinishReason?(
    metadata: Record<string, unknown>
  ): FinishReason | undefined;
}

type TranslatorRegistry = Map<string, StandardContentBlockTranslator>;

declare global {
  var lc_block_translators_registry: TranslatorRegistry;
}

globalThis.lc_block_translators_registry ??= new Map([
  ["anthropic", ChatAnthropicTranslator],
  ["bedrock-converse", ChatBedrockConverseTranslator],
  ["deepseek", ChatDeepSeekTranslator],
  ["google", ChatGoogleTranslator],
  ["google-genai", ChatGoogleGenAITranslator],
  ["google-vertexai", ChatVertexTranslator],
  ["groq", ChatGroqTranslator],
  ["ollama", ChatOllamaTranslator],
  ["openai", ChatOpenAITranslator],
  ["openrouter", ChatOpenRouterTranslator],
  ["xai", ChatXAITranslator],
]);

export function registerTranslator(
  modelProvider: string,
  translator: StandardContentBlockTranslator
) {
  globalThis.lc_block_translators_registry.set(modelProvider, translator);
}

/**
 * Underscores in `modelProvider` also match hyphens, so messages labeled with the
 * underscored provider names LangChain Python uses (e.g. `google_genai`) resolve to
 * the same translator as `google-genai`.
 */
export function getTranslator(
  modelProvider: string
): StandardContentBlockTranslator | undefined {
  const registry = globalThis.lc_block_translators_registry;
  return (
    registry.get(modelProvider) ??
    (modelProvider.includes("_")
      ? registry.get(modelProvider.replaceAll("_", "-"))
      : undefined)
  );
}

function translateFinishReasonFallback(
  metadata: Record<string, unknown>
): FinishReason | undefined {
  const raw = metadata.finish_reason ?? metadata.finishReason;
  // Gemini's finish reasons are upper-case enum names (`STOP`, `MAX_TOKENS`).
  if (
    typeof raw === "string" &&
    raw === raw.toUpperCase() &&
    raw !== raw.toLowerCase()
  ) {
    return translateGeminiFinishReason(metadata);
  }
  // Claude on Vertex (`@langchain/google-common`) stores Anthropic's
  // `stop_reason` as `finish_reason`.
  if (typeof raw === "string" && Object.hasOwn(ANTHROPIC_FINISH_REASONS, raw)) {
    return ANTHROPIC_FINISH_REASONS[raw];
  }
  return (
    translateChatCompletionsFinishReason(metadata) ??
    translateAnthropicFinishReason(metadata) ??
    translateBedrockConverseFinishReason(metadata) ??
    translateOllamaFinishReason(metadata)
  );
}

/**
 * Derives the standard finish reason from a message's `response_metadata`,
 * using the translator for its `model_provider`. Without one, each known
 * provider's raw shape is tried.
 * @internal
 */
export function deriveFinishReason(
  metadata: Record<string, unknown>
): FinishReason | undefined {
  const provider = metadata.model_provider;
  const translate =
    (typeof provider === "string" && provider !== ""
      ? getTranslator(provider)?.translateFinishReason
      : undefined) ?? translateFinishReasonFallback;
  return translate(metadata);
}
