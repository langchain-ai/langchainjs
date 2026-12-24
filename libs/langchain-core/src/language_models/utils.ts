import { isAIMessage } from "../messages/ai.js";
import { BaseMessage, isBaseMessage } from "../messages/base.js";
import type { MessageOutputVersion } from "../messages/index.js";
import type { ChatGeneration, Generation } from "../outputs.js";

type Constructor<T> = new (...args: unknown[]) => T;

export const iife = <T>(fn: () => T): T => fn();

function castStandardMessageContent<T extends BaseMessage>(message: T) {
  const Cls = message.constructor as Constructor<T>;
  return new Cls({
    ...message,
    content: message.contentBlocks,
    response_metadata: {
      ...message.response_metadata,
      output_version: "v1",
    },
  });
}

function isChatGeneration(
  generation: Generation
): generation is ChatGeneration {
  return (
    "message" in generation &&
    isBaseMessage((generation as ChatGeneration).message)
  );
}

/** Copy a cached generation so cache hits cannot mutate the stored entry. */
function copyCachedGeneration(
  generation: Generation,
  outputVersion?: MessageOutputVersion
): Generation {
  const generationInfo = {
    ...generation.generationInfo,
    tokenUsage: {},
  };

  if (isChatGeneration(generation) && isAIMessage(generation.message)) {
    const Cls = generation.message.constructor as Constructor<
      typeof generation.message
    >;
    let message = new Cls({
      ...generation.message,
      usage_metadata: {
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
      },
    });
    if (outputVersion === "v1") {
      message = castStandardMessageContent(message);
    }
    const copied: ChatGeneration = {
      ...generation,
      message,
      generationInfo,
    };
    return copied;
  }

  return {
    ...generation,
    generationInfo,
  };
}

export { castStandardMessageContent, copyCachedGeneration };
