import type { AIMessage, AIMessageChunk } from "../ai.js";
import type { ContentBlock } from "../content/index.js";

import { ChatAnthropicTranslator } from "./anthropic.js";
import { ChatBedrockConverseTranslator } from "./bedrock_converse.js";
import { ChatDeepSeekTranslator } from "./deepseek.js";
import { ChatGoogleGenAITranslator } from "./google_genai.js";
import { ChatVertexTranslator } from "./google_vertexai.js";
import { ChatGroqTranslator } from "./groq.js";
import { ChatOllamaTranslator } from "./ollama.js";
import {
  ChatOpenAITranslator,
  convertToV1FromChatCompletions,
  convertToV1FromChatCompletionsChunk,
} from "./openai.js";
import { ChatOpenRouterTranslator } from "./openrouter.js";
import { ChatXAITranslator } from "./xai.js";
import { ChatGoogleTranslator } from "./google.js";

export interface StandardContentBlockTranslator {
  translateContent(message: AIMessage): Array<ContentBlock.Standard>;
  translateContentChunk(chunk: AIMessageChunk): Array<ContentBlock.Standard>;
}

type TranslatorRegistry = Map<string, StandardContentBlockTranslator>;

declare global {
  var lc_block_translators_registry: TranslatorRegistry;
}

globalThis.lc_block_translators_registry ??= new Map([
  ["anthropic", ChatAnthropicTranslator],
  ["bedrock-converse", ChatBedrockConverseTranslator],
  ["deepseek", ChatDeepSeekTranslator],
  [
    "fireworks",
    {
      translateContent: convertToV1FromChatCompletions,
      translateContentChunk: convertToV1FromChatCompletionsChunk,
    },
  ],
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
