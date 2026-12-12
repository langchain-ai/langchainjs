import { isGraphBubbleUp } from "@langchain/langgraph";

import type { AgentLanguageModelLike as LanguageModelLike } from "../model.js";
import { initChatModel } from "../../chat_models/universal.js";
import { createMiddleware } from "../middleware.js";

type FallbackModel = string | LanguageModelLike;

/** Configuration for the model fallback middleware. */
export interface ModelFallbackMiddlewareConfig {
  /** The fallback models to try, in order. */
  fallbackModels: readonly FallbackModel[];
  /**
   * Error constructors or a synchronous predicate that determines whether to
   * try the next model. Non-matching errors propagate unchanged from any model.
   * By default, all failures trigger fallback except LangGraph control flow,
   * which always propagates without consulting this filter.
   */
  fallbackOn?:
    | readonly (abstract new (...args: never[]) => Error)[]
    | ((error: Error) => boolean);
}

/**
 * Middleware that provides automatic model fallback on errors.
 *
 * This middleware attempts to retry failed model calls with alternative models
 * in sequence. When a model call fails, it tries the next model in the fallback
 * list until either a call succeeds or all models have been exhausted.
 *
 * @example
 * ```ts
 * import { createAgent, modelFallbackMiddleware } from "langchain";
 *
 * // Create middleware with fallback models (not including primary)
 * const fallback = modelFallbackMiddleware(
 *   "openai:gpt-6.1-terra",  // First fallback
 *   "anthropic:claude-sonnet-5-5",  // Second fallback
 * );
 *
 * const agent = createAgent({
 *   model: "openai:gpt-4o",  // Primary model
 *   middleware: [fallback],
 *   tools: [],
 * });
 *
 * // If gpt-4o fails, automatically tries gpt-6.1-terra, then claude
 * const result = await agent.invoke({
 *   messages: [{ role: "user", content: "Hello" }]
 * });
 * ```
 *
 * @example Only fall back on selected errors
 * ```ts
 * const fallback = modelFallbackMiddleware({
 *   fallbackModels: ["openai:gpt-6.1-terra"],
 *   fallbackOn: (error) => error.name === "TimeoutError",
 * });
 * ```
 *
 * @param args - Positional fallback models, or a config object with models and an optional filter.
 * @returns A middleware instance that handles model failures with fallbacks
 */
export function modelFallbackMiddleware(
  ...args: FallbackModel[] | [config: ModelFallbackMiddlewareConfig]
) {
  const isConfig = (
    input: typeof args
  ): input is [ModelFallbackMiddlewareConfig] => {
    const [first] = input;
    return (
      typeof first === "object" && first !== null && "fallbackModels" in first
    );
  };
  const { fallbackModels, fallbackOn } = isConfig(args)
    ? args[0]
    : { fallbackModels: args };

  const shouldFallback = (error: unknown) => {
    if (isGraphBubbleUp(error)) return false;
    if (typeof fallbackOn === "function") {
      return error instanceof Error && fallbackOn(error);
    }
    return fallbackOn?.some((ErrorType) => error instanceof ErrorType) ?? true;
  };

  return createMiddleware({
    name: "modelFallbackMiddleware",
    wrapModelCall: async (request, handler) => {
      let lastError: unknown;
      try {
        return await handler(request);
      } catch (error) {
        if (!shouldFallback(error)) throw error;
        lastError = error;
      }

      for (const fallbackModel of fallbackModels) {
        try {
          const model =
            typeof fallbackModel === "string"
              ? await initChatModel(fallbackModel)
              : fallbackModel;
          return await handler({ ...request, model });
        } catch (error) {
          if (!shouldFallback(error)) throw error;
          lastError = error;
        }
      }
      throw lastError;
    },
  });
}
