import {
  AIMessage,
  mergeUsageMetadata,
  type MessageContent,
  type UsageMetadata,
} from "@langchain/core/messages";

import {
  MiddlewareError,
  StructuredOutputParsingError,
} from "../../../errors.js";
import { createMiddleware } from "../../../middleware.js";

const DEFAULT_MAX_CONTINUATIONS = 5;

/**
 * Options for {@link anthropicPauseTurnMiddleware}.
 */
export interface AnthropicPauseTurnMiddlewareConfig {
  /**
   * The most continuation requests to send for one paused turn.
   * @default 5
   */
  maxContinuations?: number;
}

/**
 * Thrown when a turn is still paused after the allowed continuations.
 *
 * The error carries the responses of the turn, so a caller keeps what the
 * continuations returned.
 */
export class PauseTurnLimitExceededError extends Error {
  /**
   * @param maxContinuations - The number of continuations the middleware sent.
   * @param messages - The responses of the turn in order: the first response,
   *   then one per continuation.
   */
  constructor(
    readonly maxContinuations: number,
    readonly messages: AIMessage[]
  ) {
    super(
      `The model turn was still paused (stop_reason 'pause_turn') after ${maxContinuations} continuations. ` +
        "Raise `maxContinuations` on `anthropicPauseTurnMiddleware` to let longer server-tool turns finish."
    );
    this.name = "PauseTurnLimitExceededError";
  }
}

/**
 * Continue model turns that Anthropic pauses with `stop_reason: "pause_turn"`.
 *
 * Anthropic runs server tools such as web search and web fetch in a loop of its
 * own and can pause a long turn before it finishes. The response then ends with
 * `stop_reason: "pause_turn"`, sometimes with a server tool call that has not
 * run yet, and carries no client tool calls, so the agent loop would end the run
 * on the unfinished turn.
 *
 * This middleware sends a paused response back unchanged, with the same tools
 * and no added user message, until the turn ends. Each continuation is a
 * separate request, and a turn still paused after `maxContinuations` of them
 * throws {@link PauseTurnLimitExceededError}, which carries the responses of
 * the turn.
 *
 * The responses of a continued turn are returned as one `AIMessage` whose
 * content is every response's content in order, so the paused content stays in
 * the history that later requests send back. It keeps the last response's id
 * and metadata and sums the usage of all of them. Anthropic merges consecutive
 * assistant turns, so the model sees the same conversation either way.
 *
 * Responses from models other than Anthropic's never pause, so they pass through
 * unchanged.
 *
 * Tools that run in a code execution container, including the `_20260209` and
 * later versions of web search and web fetch, need
 * `new ChatAnthropic({ reuseLastContainer: true })` so continuations run in the
 * same container as the paused turn.
 *
 * @param middlewareOptions - Configuration options
 * @param middlewareOptions.maxContinuations - The most continuation requests to send for one paused turn (default: `5`)
 *
 * @returns A middleware instance that can be passed to `createAgent`
 *
 * @example
 * ```typescript
 * import { createAgent, anthropicPauseTurnMiddleware } from "langchain";
 *
 * const agent = createAgent({
 *   model: "anthropic:claude-sonnet-5-5",
 *   tools: [{ type: "web_search_20250305", name: "web_search" }],
 *   middleware: [anthropicPauseTurnMiddleware()],
 * });
 * ```
 *
 * @see {@link https://platform.claude.com/docs/en/agents-and-tools/tool-use/server-tools} Anthropic's server tools documentation
 * @public
 */
export function anthropicPauseTurnMiddleware(
  middlewareOptions: AnthropicPauseTurnMiddlewareConfig = {}
) {
  const maxContinuations =
    middlewareOptions.maxContinuations ?? DEFAULT_MAX_CONTINUATIONS;
  if (!Number.isInteger(maxContinuations) || maxContinuations < 1) {
    throw new Error(
      `maxContinuations must be an integer of at least 1, got ${maxContinuations}`
    );
  }

  return createMiddleware({
    name: "AnthropicPauseTurnMiddleware",
    wrapModelCall: async (request, handler) => {
      /**
       * With `providerStrategy`, a response that has no tool calls and does
       * not match the schema throws before it reaches this middleware. A
       * paused response usually looks like that, so recover it from the error
       * and continue the turn.
       */
      const call = async (req: typeof request) => {
        try {
          return await handler(req);
        } catch (error) {
          const pausedMessage = parsingError(error)?.aiMessage;
          if (isPaused(pausedMessage)) return pausedMessage;
          throw error;
        }
      };

      let response = await call(request);
      if (!isPaused(response)) return response;

      const turn: AIMessage[] = [response];
      for (let i = 0; i < maxContinuations; i += 1) {
        response = await call({
          ...request,
          messages: [...request.messages, ...turn],
        });
        if (isPaused(response)) {
          turn.push(response);
          continue;
        }
        if (AIMessage.isInstance(response)) {
          return mergeTurn([...turn, response]);
        }
        return withTurn(response, turn);
      }
      throw new PauseTurnLimitExceededError(maxContinuations, turn);
    },
  });
}

/**
 * Find a structured-output parsing error. Middleware listed after this one
 * wraps errors in `MiddlewareError`, so it can sit down the `cause` chain.
 */
function parsingError(
  error: unknown
): StructuredOutputParsingError | undefined {
  let current = error;
  while (MiddlewareError.isInstance(current)) current = current.cause;
  return current instanceof StructuredOutputParsingError ? current : undefined;
}

/**
 * Put the paused responses of the turn into a structured result, which carries
 * the final response as its first message.
 */
function withTurn<T>(result: T, turn: AIMessage[]): T {
  if (typeof result !== "object" || result === null) return result;
  const { messages } = result as { messages?: unknown[] };
  if (!Array.isArray(messages) || !AIMessage.isInstance(messages[0])) {
    return result;
  }
  return {
    ...result,
    messages: [mergeTurn([...turn, messages[0]]), ...messages.slice(1)],
  };
}

/** Return whether the message is an AI message Anthropic paused. */
function isPaused(message: unknown): message is AIMessage {
  if (!AIMessage.isInstance(message)) return false;
  const metadata = message.response_metadata ?? {};
  return (
    metadata.model_provider === "anthropic" &&
    metadata.finish_state === "suspended"
  );
}

function contentBlocks(content: MessageContent) {
  if (typeof content !== "string") return content;
  return content === "" ? [] : [{ type: "text" as const, text: content }];
}

/** Combine the responses of a turn into one message, in order. */
function mergeTurn(turn: AIMessage[]): AIMessage {
  const last = turn[turn.length - 1];
  const hasUsage = turn.some((m) => m.usage_metadata);
  return new AIMessage({
    id: last.id,
    name: last.name,
    content: turn.flatMap((m) => contentBlocks(m.content)),
    tool_calls: turn.flatMap((m) => m.tool_calls ?? []),
    invalid_tool_calls: turn.flatMap((m) => m.invalid_tool_calls ?? []),
    additional_kwargs: last.additional_kwargs,
    response_metadata: last.response_metadata,
    usage_metadata: hasUsage
      ? turn.reduce<UsageMetadata | undefined>(
          (acc, m) => mergeUsageMetadata(acc, m.usage_metadata),
          undefined
        )
      : undefined,
  });
}
