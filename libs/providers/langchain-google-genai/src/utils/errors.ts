import {
  ns as baseNs,
  LangChainError,
  stampRetryable,
} from "@langchain/core/errors";
import type { ErrorDetails, FinishReason } from "@google/generative-ai";

const ns = baseNs.sub("google-genai");
const EmptyContentErrorBase: typeof LangChainError = ns.brand(
  LangChainError,
  "empty-content"
);

export interface EmptyContentErrorParams {
  /**
   * The candidate's `finishReason`, when available (e.g. `"SAFETY"`,
   * `"RECITATION"`, `"MALFORMED_FUNCTION_CALL"`, `"MAX_TOKENS"`, `"OTHER"`).
   */
  finishReason?: FinishReason | string;
  /**
   * The prompt-level `blockReason`, when the request was rejected before
   * any candidate was generated at all.
   */
  blockReason?: string;
  /**
   * Optional custom error message. If not provided, a default message is
   * generated from `finishReason`/`blockReason`.
   */
  message?: string;
}

/**
 * Error thrown by non-streaming calls (`.invoke()`, `.generate()`,
 * `.batch()`) when a Gemini candidate is returned with no usable content.
 *
 * This covers two distinct situations that both surface the same way —
 * a candidate with no `content` at all:
 * - An explicit block from Google (a safety/recitation/prohibited-content
 *   filter, or a rejected prompt via `blockReason`).
 * - The model just not producing usable output for other reasons, e.g. a
 *   thinking model exhausting its token budget on reasoning (`MAX_TOKENS`)
 *   or an invalid tool call (`MALFORMED_FUNCTION_CALL`) — nothing was
 *   "blocked" in either case, the model simply returned nothing.
 *
 * Previously this was silently converted into an empty message; it's now
 * surfaced as a typed, catchable error. Check `finishReason`/`blockReason`
 * to distinguish an explicit block from the model just being odd.
 *
 * Note: `.stream()` does not throw this error. A contentless candidate
 * mid-stream is silently skipped there instead, since a single missing
 * chunk isn't necessarily fatal to an otherwise-successful stream.
 *
 * @example
 * ```typescript
 * try {
 *   await model.invoke("...");
 * } catch (error) {
 *   if (EmptyContentError.isInstance(error)) {
 *     console.log(`No content: ${error.finishReason ?? error.blockReason}`);
 *   }
 * }
 * ```
 */
export class EmptyContentError extends EmptyContentErrorBase {
  readonly name = "EmptyContentError";

  readonly finishReason?: FinishReason | string;

  readonly blockReason?: string;

  constructor(params: EmptyContentErrorParams = {}) {
    const message =
      params.message ??
      `The model returned no content.${
        params.blockReason ? ` Block reason: ${params.blockReason}.` : ""
      }${params.finishReason ? ` Finish reason: ${params.finishReason}.` : ""}`;
    super(message);
    this.finishReason = params.finishReason;
    this.blockReason = params.blockReason;
    // Retrying the same input against the same filter/finish reason won't help.
    stampRetryable(this, false);
  }
}

const RETRY_DELAY_PATTERN = /^(\d+(?:\.\d+)?)(ms|s)$/i;

function retryDelayToMs(value: string): number | undefined {
  const match = RETRY_DELAY_PATTERN.exec(value.trim());
  if (!match) {
    return undefined;
  }

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) {
    return undefined;
  }

  return match[2]?.toLowerCase() === "ms" ? amount : amount * 1000;
}

/**
 * Reads Google's `google.rpc.RetryInfo` delay from a Generative AI SDK error.
 *
 * Gemini attaches this detail to transient 429s (for example a per-minute
 * request limit) and the value is a protobuf duration string such as `"30s"`.
 */
export function getGoogleRetryAfterMs(error: unknown): number | undefined {
  if (
    typeof error !== "object" ||
    error === null ||
    !("errorDetails" in error)
  ) {
    return undefined;
  }

  const details = (error as { errorDetails?: ErrorDetails[] }).errorDetails;
  if (!Array.isArray(details)) {
    return undefined;
  }

  for (const detail of details) {
    if (typeof detail !== "object" || detail === null) {
      continue;
    }
    const retryDelay = detail.retryDelay;
    if (typeof retryDelay !== "string") {
      continue;
    }
    const retryAfterMs = retryDelayToMs(retryDelay);
    if (retryAfterMs !== undefined) {
      return retryAfterMs;
    }
  }

  return undefined;
}

/**
 * Copies Gemini's `RetryInfo.retryDelay` onto the SDK error as `retryAfterMs`.
 *
 * `AsyncCaller` already schedules retries from that field and reads it when
 * classifying 429s, so this lets the existing retry machinery distinguish a
 * short per-minute limit from an exhausted quota without wrapping the error.
 */
export function normalizeGoogleGenerativeAIError<T>(error: T): T {
  if (typeof error !== "object" || error === null) {
    return error;
  }

  const err = error as { retryAfterMs?: unknown };
  if (typeof err.retryAfterMs === "number") {
    return error;
  }

  const retryAfterMs = getGoogleRetryAfterMs(error);
  if (retryAfterMs !== undefined) {
    err.retryAfterMs = retryAfterMs;
  }

  return error;
}
