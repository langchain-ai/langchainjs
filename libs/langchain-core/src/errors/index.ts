/* oxlint-disable @typescript-eslint/no-explicit-any */

import type { AIMessageChunk } from "../messages/ai.js";
import type { BaseMessage } from "../messages/base.js";
import type { ContentBlock } from "../messages/content/index.js";
import { ns as baseNs } from "../utils/namespace.js";

export type { BrandedClass } from "../utils/namespace.js";

export type LangChainErrorCodes =
  | "CONTEXT_OVERFLOW"
  | "INVALID_PROMPT_INPUT"
  | "INVALID_TOOL_RESULTS"
  | "MESSAGE_COERCION_FAILURE"
  | "MODEL_AUTHENTICATION"
  | "MODEL_NOT_FOUND"
  | "MODEL_RATE_LIMIT"
  | "OUTPUT_PARSING_FAILURE"
  | "MODEL_ABORTED";

/** @deprecated Subclass LangChainError instead */
export function addLangChainErrorFields(
  error: any,
  lc_error_code: LangChainErrorCodes
) {
  (error as any).lc_error_code = lc_error_code;
  error.message = `${error.message}\n\nTroubleshooting URL: https://docs.langchain.com/oss/javascript/langchain/errors/${lc_error_code}/\n`;
  return error;
}

/** The error namespace for all LangChain errors */
export const ns = baseNs.sub("error");

/** Registered globally so duplicate copies of core in one dependency tree agree. */
const retryableSymbol = Symbol.for("langchain.errors.retryable");

/**
 * Mark an error as safe or unsafe to retry.
 *
 * Sets a non-enumerable symbol on the error itself, leaving its class and
 * shape untouched, so it is safe to apply to a provider SDK's own error.
 *
 * @param error - The error to mark. Non-objects are returned untouched.
 * @param retryable - `true` if retrying may succeed.
 * @returns The same error instance, for chaining.
 */
export function stampRetryable<T>(error: T, retryable: boolean): T {
  if (typeof error !== "object" || error === null) {
    return error;
  }
  try {
    Object.defineProperty(error, retryableSymbol, {
      value: retryable,
      configurable: true,
    });
  } catch {
    // Frozen or sealed error object; leave it unmarked rather than throwing.
  }
  return error;
}

/**
 * Read an error's retryability mark.
 *
 * @returns `true`/`false` when marked, `undefined` when unclassified —
 *   supply your own default, e.g. `getRetryable(error) ?? true`.
 */
export function getRetryable(error: unknown): boolean | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(error, retryableSymbol)?.value as
    | boolean
    | undefined;
}

/**
 * Base error class for all LangChain errors.
 *
 * All LangChain error classes should extend this class (directly or
 * indirectly). Use `LangChainError.isInstance(obj)` to check if an
 * object is any LangChain error.
 *
 * @example
 * ```typescript
 * try {
 *   await model.invoke("hello");
 * } catch (error) {
 *   if (LangChainError.isInstance(error)) {
 *     console.log("Got a LangChain error:", error.message);
 *   }
 * }
 * ```
 */
export class LangChainError extends ns.brand(Error) {
  readonly name: string = "LangChainError";

  constructor(message?: string) {
    super(message);
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

/**
 * Error class representing an aborted model operation in LangChain.
 *
 * This error is thrown when a model operation (such as invocation, streaming, or batching)
 * is cancelled before it completes, commonly due to a user-initiated abort signal
 * (e.g., via an AbortController) or an upstream cancellation event.
 *
 * The ModelAbortError provides access to any partial output the model may have produced
 * before the operation was interrupted, which can be useful for resuming work, debugging,
 * or presenting incomplete results to users.
 *
 * @remarks
 * - The `partialOutput` field includes message content that was generated prior to the abort,
 *   such as a partial AIMessageChunk.
 * - This error extends the {@link LangChainError} base class with the marker `"model-abort"`.
 *
 * @example
 * ```typescript
 * try {
 *   await model.invoke(input, { signal: abortController.signal });
 * } catch (err) {
 *   if (ModelAbortError.isInstance(err)) {
 *     // Handle user cancellation, check err.partialOutput if needed
 *   } else {
 *     throw err;
 *   }
 * }
 * ```
 */
export class ModelAbortError extends ns.brand(LangChainError, "model-abort") {
  readonly name = "ModelAbortError";

  /**
   * The partial message output that was produced before the operation was aborted.
   * This is typically an AIMessageChunk, or could be undefined if no output was available.
   */
  readonly partialOutput?: AIMessageChunk;

  /**
   * Constructs a new ModelAbortError instance.
   *
   * @param message - A human-readable message describing the abort event.
   * @param partialOutput - Any partial model output generated before the abort (optional).
   */
  constructor(message: string, partialOutput?: AIMessageChunk) {
    super(message);
    this.partialOutput = partialOutput;
    // Retrying would mean ignoring the caller's explicit abort signal.
    stampRetryable(this, false);
  }
}

/**
 * Error class representing a context window overflow in a language model operation.
 *
 * This error is thrown when the combined input to a language model (such as prompt tokens,
 * historical messages, and/or instructions) exceeds the maximum context window or token limit
 * that the model can process in a single request. Most models have defined upper limits for the number of
 * tokens or characters allowed in a context, and exceeding this limit will prevent
 * the operation from proceeding.
 *
 * The {@link ContextOverflowError} extends the {@link LangChainError} base class with
 * the marker `"context-overflow"`.
 *
 * @remarks
 * - Use this error to programmatically identify cases where a user request, prompt, or input
 *   sequence is too long to be handled by the target model.
 * - Model providers and framework integrations should throw this error if they detect
 *   a request cannot be processed due to its size.
 *
 * @example
 * ```typescript
 * try {
 *   await model.invoke(veryLongInput);
 * } catch (err) {
 *   if (ContextOverflowError.isInstance(err)) {
 *     // Handle overflow, e.g., prompt user to shorten input or truncate text
 *     console.warn("Model context overflow:", err.message);
 *   } else {
 *     throw err;
 *   }
 * }
 * ```
 */
export class ContextOverflowError extends ns.brand(
  LangChainError,
  "context-overflow"
) {
  readonly name = "ContextOverflowError";

  /**
   * The underlying error that caused this {@link ContextOverflowError}, if any.
   *
   * This property is optionally set when wrapping a lower-level error using {@link ContextOverflowError.fromError}.
   * It allows error handlers to access or inspect the original error that led to the context overflow.
   */
  cause?: Error;

  /**
   * HTTP status of the underlying error, preserved by
   * {@link ContextOverflowError.fromError} so retry logic and callers can
   * still inspect it after wrapping.
   */
  status?: number;

  constructor(message?: string) {
    super(message ?? "Input exceeded the model's context window.");
    // The same oversized input fails identically; it needs trimming, not another attempt.
    stampRetryable(this, false);
  }

  /**
   * Creates a new {@link ContextOverflowError} instance from an existing error.
   *
   * This static utility copies the message from the provided error and
   * attaches the original error as the {@link ContextOverflowError.cause} property,
   * enabling error handlers to inspect or propagate the original failure.
   *
   * @param obj - The original error object causing the context overflow.
   * @returns A new {@link ContextOverflowError} instance with the original error set as its cause.
   *
   * @example
   * ```typescript
   * try {
   *   await model.invoke(input);
   * } catch (err) {
   *   throw ContextOverflowError.fromError(err);
   * }
   * ```
   */
  static fromError(
    obj: Error & { status?: number | string; statusCode?: number | string }
  ): ContextOverflowError {
    const error = new ContextOverflowError(obj.message);
    error.cause = obj;
    // Preserve the underlying HTTP status so downstream retry logic and
    // callers can still see it (e.g. AsyncCaller's no-retry check). The
    // other branches in wrapAnthropicClientError keep the SDK error (and its
    // status) intact; this branch must not silently drop it.
    if (typeof obj.status === "number") {
      error.status = obj.status;
    } else if (typeof obj.statusCode === "number") {
      error.status = obj.statusCode;
    }
    return error;
  }
}

/**
 * Abort reason for a run that is stopped on purpose, such as a user pressing
 * stop or a newer run superseding this one.
 *
 * Pass it to `AbortController.abort()`. `LangChainTracer` then traces the run
 * with status `cancelled` instead of a plain error. Aborts without it, and
 * timeouts, stay errors.
 *
 * Detection goes by `name`, so a copy of this class from another package, or
 * another copy of `@langchain/core`, is recognized too.
 *
 * @example
 * ```typescript
 * controller.abort(new ExpectedCancellation("user stopped the run"));
 * ```
 */
export class ExpectedCancellation extends ns.brand(
  LangChainError,
  "expected-cancellation"
) {
  readonly name = "ExpectedCancellation";
}

const DEFAULT_REFUSAL_MESSAGE = "Model refused to produce the requested output";

/**
 * Error class representing a model refusal.
 *
 * Providers report a refusal, such as a safety-policy refusal, as a successful
 * response rather than an error. LangChain raises this error where a refusal
 * cannot be treated as an answer, for example when structured output has
 * nothing to parse, or when an agent uses refusal middleware.
 *
 * The {@link ModelRefusalError} extends the {@link LangChainError} base class with
 * the marker `"model-refusal"`. Retrying the same request is unlikely to succeed,
 * so the error is marked as not retryable.
 *
 * @example
 * ```typescript
 * try {
 *   await model.withStructuredOutput(schema).invoke(input);
 * } catch (err) {
 *   if (ModelRefusalError.isInstance(err)) {
 *     console.warn("Model refused:", err.message, err.rawMessage);
 *   } else {
 *     throw err;
 *   }
 * }
 * ```
 */
export class ModelRefusalError extends ns.brand(
  LangChainError,
  "model-refusal"
) {
  readonly name = "ModelRefusalError";

  /**
   * The refused model response, if available.
   */
  rawMessage?: BaseMessage;

  constructor(message?: string, fields?: { rawMessage?: BaseMessage }) {
    super(message ?? DEFAULT_REFUSAL_MESSAGE);
    this.rawMessage = fields?.rawMessage;
    stampRetryable(this, false);
  }

  /**
   * Creates a {@link ModelRefusalError} from a refusal content block.
   *
   * The message includes the provider's refusal `category`, when present, and
   * the refusal text.
   *
   * @param refusal - The refusal content block from the model response.
   * @param rawMessage - The refused model response.
   */
  static fromRefusal(
    refusal: ContentBlock.Refusal,
    rawMessage?: BaseMessage
  ): ModelRefusalError {
    let message = DEFAULT_REFUSAL_MESSAGE;
    const category = refusal.extras?.category;
    if (category) {
      message += ` (category='${String(category)}')`;
    }
    if (refusal.refusal) {
      message += `: ${refusal.refusal}`;
    }
    return new ModelRefusalError(message, { rawMessage });
  }
}

/**
 * Error thrown when a streamed model response ends without a finish signal.
 *
 * A provider can close a stream early without sending an error, for example
 * when a connection drops partway through a response. The chunks received so
 * far would otherwise be returned as a complete message, so an agent can
 * mistake a truncated reply for a final answer.
 *
 * Chat models throw this when `requireFinishSignal` is enabled and no chunk
 * carried a finish reason. Retrying the same request may succeed.
 *
 * @example
 * ```typescript
 * try {
 *   await model.invoke(input);
 * } catch (err) {
 *   if (IncompleteStreamError.isInstance(err)) {
 *     console.warn("Truncated response:", err.rawMessage?.text);
 *   }
 * }
 * ```
 */
export class IncompleteStreamError extends ns.brand(
  LangChainError,
  "incomplete-stream"
) {
  readonly name = "IncompleteStreamError";

  /**
   * The partial message assembled from the chunks received before the stream
   * ended, if any.
   */
  rawMessage?: BaseMessage;

  constructor(message?: string, fields?: { rawMessage?: BaseMessage }) {
    super(message ?? "Stream ended without a finish signal.");
    this.rawMessage = fields?.rawMessage;
    // The stream was cut off; a new request can complete.
    stampRetryable(this, true);
  }
}
