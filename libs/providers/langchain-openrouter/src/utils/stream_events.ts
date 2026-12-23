/**
 * Converts OpenRouter SSE stream chunks into LangChain ChatModelStreamEvents.
 *
 * @module
 */

import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import {
  _mergeDicts,
  DEFAULT_MERGE_IGNORE_KEYS,
} from "@langchain/core/messages";
import {
  convertOpenAICompletionsStream,
  type OpenAICompletionsStreamChunk,
} from "@langchain/core/language_models/openai_completions_stream";
import type { StreamingChunkData } from "../converters/messages.js";

export interface ConvertOpenRouterStreamOptions {
  streamUsage?: boolean;
}

export async function* convertOpenRouterStream(
  source: AsyncIterable<StreamingChunkData>,
  options: ConvertOpenRouterStreamOptions = {}
): AsyncGenerator<ChatModelStreamEvent> {
  // OpenRouter streams Chat Completions chunks, and the core converter reads
  // its `delta.reasoning` text directly (`reasoning_content ?? reasoning`).
  // OpenRouter's types are looser than core's (a null `reasoning`, open-ended
  // `finish_reason` values, null usage details), and the converter handles
  // each of those at runtime.
  let reasoningMetadata: Record<string, unknown> | undefined;
  async function* captureReasoningDetails() {
    for await (const chunk of source) {
      const details = chunk.choices?.[0]?.delta?.reasoning_details;
      if (details?.length) {
        reasoningMetadata = _mergeDicts(
          reasoningMetadata,
          { reasoning_details: details },
          { ignoreKeys: [...DEFAULT_MERGE_IGNORE_KEYS, "format"] }
        );
      }
      yield chunk;
    }
  }
  for await (const event of convertOpenAICompletionsStream(
    captureReasoningDetails() as AsyncIterable<OpenAICompletionsStreamChunk>,
    { ...options, provider: "openrouter" }
  )) {
    if (event.event !== "message-finish") {
      yield event;
      continue;
    }
    yield {
      ...event,
      responseMetadata: {
        ...event.responseMetadata,
        model_provider: "openrouter",
        ...reasoningMetadata,
      },
    };
  }
}
