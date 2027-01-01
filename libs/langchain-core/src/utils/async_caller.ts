import PQueueMod from "p-queue";

import { getRetryable, stampRetryable } from "../errors/index.js";
import { getAbortSignalError } from "./signal.js";
import pRetry from "./p-retry/index.js";

const STATUS_NO_RETRY = [
  400, // Bad Request
  401, // Unauthorized
  402, // Payment Required
  403, // Forbidden
  404, // Not Found
  405, // Method Not Allowed
  406, // Not Acceptable
  407, // Proxy Authentication Required
  409, // Conflict
  413, // Payload Too Large
];

const RETRY_AFTER_AUTO_RETRY_THRESHOLD_MS = 60_000;

const QUOTA_EXHAUSTED_MESSAGE_PATTERNS = [
  /insufficient[_ -]?quota/i,
  /exceeded (?:your|the current|the available).+quota/i,
  /usage quota/i,
  /quota (?:has been )?exhausted/i,
  /billing/i,
  /credit balance/i,
  /out of credits/i,
  /will reset at/i,
];

const RETRY_AFTER_MESSAGE_PATTERN =
  /(?:try again in|retry after|retry in)\s+(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i;

/**
 * `google.protobuf.Duration` values used by `google.rpc.RetryInfo` are encoded
 * as strings such as `"30s"`, `"0.5s"` or `"1m"`. Accept the common unit
 * spellings as well so a provider can surface either the canonical form or a
 * human-friendly one.
 */
const GOOGLE_DURATION_PATTERN =
  /^(\d+(?:\.\d+)?)\s*(ns|us|µs|ms|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)$/i;

/**
 * Parse a `google.protobuf.Duration` string (e.g. `"30s"`) into milliseconds.
 */
function parseGoogleDurationMs(value: string): number | undefined {
  const match = GOOGLE_DURATION_PATTERN.exec(value.trim());
  if (!match) {
    return undefined;
  }

  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (!Number.isFinite(amount) || !unit) {
    return undefined;
  }

  if (unit === "ns") {
    return amount / 1_000_000;
  }
  if (unit === "us" || unit === "µs") {
    return amount / 1_000;
  }
  if (unit === "ms") {
    return amount;
  }
  if (unit === "m" || unit.startsWith("min")) {
    return amount * 60_000;
  }
  if (unit === "h" || unit.startsWith("hr") || unit.startsWith("hour")) {
    return amount * 3_600_000;
  }
  return amount * 1000;
}

type RateLimitAction = "wait" | "capacity" | "stop";

type RateLimitClassification = {
  action: RateLimitAction;
  retryAfterMs?: number;
  reason: string;
};

function getResponseStatus(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "status" in error.response &&
    typeof error.response.status === "number"
    ? error.response.status
    : undefined;
}

function getDirectStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  if ("status" in error && typeof error.status === "number") {
    return error.status;
  }

  if ("statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }

  return undefined;
}

function getErrorMessage(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : undefined;
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }

  return "error" in error &&
    typeof error.error === "object" &&
    error.error !== null &&
    "code" in error.error &&
    typeof error.error.code === "string"
    ? error.error.code
    : undefined;
}

// oxlint-disable-next-line @typescript-eslint/no-explicit-any
function _getRetryAfterHeader(error: any): string | null | undefined {
  if (error?.headers) {
    if (typeof error.headers.get === "function") {
      return error.headers.get("retry-after");
    }
    return error.headers["retry-after"] ?? error.headers["Retry-After"];
  }

  if (error?.response?.headers) {
    if (typeof error.response.headers.get === "function") {
      return error.response.headers.get("retry-after");
    }
    return (
      error.response.headers["retry-after"] ??
      error.response.headers["Retry-After"]
    );
  }

  return undefined;
}

function parseRetryAfterFromMessageMs(
  message: string | undefined
): number | undefined {
  if (message == null) {
    return undefined;
  }

  const match = RETRY_AFTER_MESSAGE_PATTERN.exec(message);
  if (!match) {
    return undefined;
  }

  const rawValue = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (Number.isNaN(rawValue) || !unit) {
    return undefined;
  }

  if (unit === "ms" || unit.startsWith("millisecond")) {
    return rawValue;
  }

  if (unit === "m" || unit.startsWith("min")) {
    return rawValue * 60_000;
  }

  if (unit === "h" || unit.startsWith("hr") || unit.startsWith("hour")) {
    return rawValue * 3_600_000;
  }

  return rawValue * 1000;
}

/**
 * Collect the structured Google RPC `details` array from the error shapes
 * produced by the various Google SDKs and HTTP clients. Providers attach it
 * under different keys, so check the common ones in a stable order.
 */
function getErrorDetails(error: unknown): unknown[] | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  const record = error as Record<string, unknown>;
  const errorPayload =
    typeof record.error === "object" && record.error !== null
      ? (record.error as Record<string, unknown>)
      : undefined;
  const response =
    typeof record.response === "object" && record.response !== null
      ? (record.response as Record<string, unknown>)
      : undefined;
  const responseData =
    typeof response?.data === "object" && response.data !== null
      ? (response.data as Record<string, unknown>)
      : undefined;
  const responseError =
    typeof responseData?.error === "object" && responseData.error !== null
      ? (responseData.error as Record<string, unknown>)
      : undefined;
  const data =
    typeof record.data === "object" && record.data !== null
      ? (record.data as Record<string, unknown>)
      : undefined;
  const dataError =
    typeof data?.error === "object" && data.error !== null
      ? (data.error as Record<string, unknown>)
      : undefined;

  const candidates = [
    record.errorDetails, // @google/generative-ai GoogleGenerativeAIFetchError
    errorPayload?.details, // raw JSON body: { error: { details: [...] } }
    responseError?.details, // axios-style: response.data.error.details
    dataError?.details,
    record.details,
    data?.details,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Read `retryDelay` from a `google.rpc.RetryInfo` detail, if the error
 * carries one. Gemini includes this for per-minute (RPM/TPM) 429s even though
 * the human-readable message uses the same "exceeded your quota" wording as a
 * terminal daily/billing quota error.
 */
function findRetryDelayInDetails(error: unknown): number | undefined {
  const details = getErrorDetails(error);
  if (!details) {
    return undefined;
  }

  for (const detail of details) {
    if (typeof detail !== "object" || detail === null) {
      continue;
    }
    const record = detail as Record<string, unknown>;
    const type = typeof record["@type"] === "string" ? record["@type"] : "";
    const isRetryInfo =
      type === "google.rpc.RetryInfo" ||
      type.endsWith("RetryInfo") ||
      typeof record.retryDelay === "string";
    if (!isRetryInfo || typeof record.retryDelay !== "string") {
      continue;
    }

    const parsed = parseGoogleDurationMs(record.retryDelay);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * A structured `google.rpc.ErrorInfo` can mark an exhausted quota/billing
 * condition even when the message text is generic. This is only consulted
 * when no short retry hint was found, so a transient per-minute limit that
 * also carries quota metadata is never misclassified as terminal.
 */
function hasTerminalQuotaDetails(error: unknown): boolean {
  const details = getErrorDetails(error);
  if (!details) {
    return false;
  }

  for (const detail of details) {
    if (typeof detail !== "object" || detail === null) {
      continue;
    }
    const record = detail as Record<string, unknown>;
    const type = typeof record["@type"] === "string" ? record["@type"] : "";
    if (!type.endsWith("ErrorInfo")) {
      continue;
    }

    const reason = typeof record.reason === "string" ? record.reason : "";
    if (/quota|billing|insufficient|payment/i.test(reason)) {
      return true;
    }
  }
  return false;
}

/**
 * Consolidate every retry hint we understand, in order of authority: the
 * HTTP `Retry-After` header, a structured `RetryInfo.retryDelay`, then a
 * textual "retry in N seconds" / "retry after N seconds" hint.
 */
function getRetryAfterMs(
  error: unknown,
  message: string | undefined
): number | undefined {
  return (
    parseRetryAfterMs(_getRetryAfterHeader(error)) ??
    findRetryDelayInDetails(error) ??
    parseRetryAfterFromMessageMs(message)
  );
}

function coerceError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return error;
  }

  const coerced = new Error(fallbackMessage);
  if (typeof error === "object" && error !== null) {
    Object.assign(coerced, error);
  }
  return coerced;
}

function setRateLimitMetadata(
  error: unknown,
  classification: RateLimitClassification
) {
  if (typeof error !== "object" || error === null) {
    return;
  }

  const mutableError = error as Record<string, unknown>;
  mutableError.rateLimitType = classification.action;
  mutableError.rateLimitReason = classification.reason;

  if (classification.retryAfterMs !== undefined) {
    mutableError.retryAfterMs = classification.retryAfterMs;
  }
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined
): number | undefined {
  if (headerValue == null) {
    return undefined;
  }

  const trimmed = headerValue.trim();
  if (!trimmed) {
    return undefined;
  }

  const seconds = Number(trimmed);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return seconds * 1000;
  }

  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    const delayMs = date - Date.now();
    return delayMs > 0 ? delayMs : 0;
  }

  return undefined;
}

export function classifyRateLimitError(
  error: unknown
): RateLimitClassification | undefined {
  const status = getResponseStatus(error) ?? getDirectStatus(error);
  if (status !== 429) {
    return undefined;
  }

  const code = getErrorCode(error);
  if (code === "insufficient_quota") {
    return { action: "stop", reason: "insufficient_quota" };
  }

  const message = getErrorMessage(error);
  const retryAfterMs = getRetryAfterMs(error, message);

  // A short, explicit retry hint identifies a transient per-minute limit
  // (e.g. Gemini's RPM/TPM 429s, which reuse the same "exceeded your quota"
  // wording as a terminal daily/billing error). Check this before the quota
  // message patterns so a retryable limit is never mistaken for an exhausted
  // one. The retry layer honours `retryAfterMs` via `setRateLimitMetadata`.
  if (
    retryAfterMs !== undefined &&
    retryAfterMs <= RETRY_AFTER_AUTO_RETRY_THRESHOLD_MS
  ) {
    return {
      action: "wait",
      retryAfterMs,
      reason: "retry_after_hint",
    };
  }

  // With no short retry hint, fall back to terminal-signal detection.
  if (hasTerminalQuotaDetails(error)) {
    return { action: "stop", reason: "quota_details" };
  }

  if (
    message &&
    QUOTA_EXHAUSTED_MESSAGE_PATTERNS.some((pattern) => pattern.test(message))
  ) {
    return { action: "stop", reason: "quota_message" };
  }

  if (retryAfterMs !== undefined) {
    return {
      action: "capacity",
      retryAfterMs,
      reason: "retry_after_too_large",
    };
  }

  return { action: "capacity", reason: "headerless_429" };
}

/**
 * The default failed attempt handler for the AsyncCaller.
 * @param error - The error to handle.
 * @returns void
 */
const defaultFailedAttemptHandler = (error: unknown) => {
  if (typeof error !== "object" || error === null) {
    return;
  }

  // Honor a verdict already reached inside the callable, e.g. by a provider.
  if (getRetryable(error) === false) {
    throw error;
  }

  if (
    ("message" in error &&
      typeof error.message === "string" &&
      (error.message.startsWith("Cancel") ||
        error.message.startsWith("AbortError"))) ||
    ("name" in error &&
      typeof error.name === "string" &&
      error.name === "AbortError")
  ) {
    // Deliberate cancellation, not a failure worth another attempt.
    throw stampRetryable(error, false);
  }
  if (
    "code" in error &&
    typeof error.code === "string" &&
    error.code === "ECONNABORTED"
  ) {
    throw error;
  }
  const status = getResponseStatus(error) ?? getDirectStatus(error);
  if (status && STATUS_NO_RETRY.includes(+status)) {
    // Deterministic client error; retrying it unchanged fails identically.
    throw stampRetryable(error, false);
  }

  const code = getErrorCode(error);
  if (code === "insufficient_quota") {
    const err = coerceError(
      error,
      getErrorMessage(error) ?? "Insufficient quota"
    );
    err.name = "InsufficientQuotaError";
    setRateLimitMetadata(err, {
      action: "stop",
      reason: "insufficient_quota",
    });
    // Exhausted quota needs an account action, not another attempt.
    throw stampRetryable(err, false);
  }

  const rateLimitClassification = classifyRateLimitError(error);
  if (rateLimitClassification) {
    if (rateLimitClassification.action === "wait") {
      setRateLimitMetadata(error, rateLimitClassification);
      stampRetryable(error, true);
      return;
    }

    const err = coerceError(
      error,
      getErrorMessage(error) ?? "Rate limit exceeded"
    );
    if (err.name === "Error") {
      err.name =
        rateLimitClassification.action === "stop"
          ? "RateLimitQuotaExhaustedError"
          : "RateLimitCapacityError";
    }
    setRateLimitMetadata(err, rateLimitClassification);
    // Only "stop" is exhausted quota; "capacity" can still succeed later.
    throw stampRetryable(err, rateLimitClassification.action !== "stop");
  }
};

// oxlint-disable-next-line @typescript-eslint/no-explicit-any
export type FailedAttemptHandler = (error: any) => any;

export interface AsyncCallerParams {
  /**
   * The maximum number of concurrent calls that can be made.
   * Defaults to `Infinity`, which means no limit.
   */
  maxConcurrency?: number;
  /**
   * The maximum number of retries that can be made for a single call,
   * with an exponential backoff between each attempt. Defaults to 6.
   */
  maxRetries?: number;
  /**
   * Custom handler to handle failed attempts. Takes the originally thrown
   * error object as input, and should itself throw an error if the input
   * error is not retryable.
   */
  onFailedAttempt?: FailedAttemptHandler;
}

export interface AsyncCallerCallOptions {
  signal?: AbortSignal;
  maxRetries?: number;
}

/**
 * A class that can be used to make async calls with concurrency and retry logic.
 *
 * This is useful for making calls to any kind of "expensive" external resource,
 * be it because it's rate-limited, subject to network issues, etc.
 *
 * Concurrent calls are limited by the `maxConcurrency` parameter, which defaults
 * to `Infinity`. This means that by default, all calls will be made in parallel.
 *
 * Retries are limited by the `maxRetries` parameter, which defaults to 6. This
 * means that by default, each call will be retried up to 6 times, with an
 * exponential backoff between each attempt.
 */
export class AsyncCaller {
  protected maxConcurrency: AsyncCallerParams["maxConcurrency"];

  protected maxRetries: AsyncCallerParams["maxRetries"];

  protected onFailedAttempt: AsyncCallerParams["onFailedAttempt"];

  private queue: (typeof import("p-queue"))["default"]["prototype"];

  constructor(params: AsyncCallerParams) {
    this.maxConcurrency = params.maxConcurrency ?? Infinity;
    this.maxRetries = params.maxRetries ?? 6;
    this.onFailedAttempt =
      params.onFailedAttempt ?? defaultFailedAttemptHandler;

    const PQueue = (
      "default" in PQueueMod ? PQueueMod.default : PQueueMod
    ) as typeof PQueueMod;
    this.queue = new PQueue({ concurrency: this.maxConcurrency });
  }

  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  async call<A extends any[], T extends (...args: A) => Promise<any>>(
    callable: T,
    ...args: Parameters<T>
  ): Promise<Awaited<ReturnType<T>>> {
    return this.callWithRetries(this.maxRetries, callable, args);
  }

  private callWithRetries<
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    A extends any[],
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    T extends (...args: A) => Promise<any>,
  >(
    retries: AsyncCallerParams["maxRetries"],
    callable: T,
    args: Parameters<T>
  ): Promise<Awaited<ReturnType<T>>> {
    return this.queue.add(
      () =>
        pRetry(
          () =>
            callable(...args).catch((error) => {
              // oxlint-disable-next-line no-instanceof/no-instanceof
              if (error instanceof Error) {
                throw error;
              } else {
                throw new Error(error);
              }
            }),
          {
            onFailedAttempt: ({ error }) => this.onFailedAttempt?.(error),
            retries,
            randomize: true,
            // If needed we can change some of the defaults here,
            // but they're quite sensible.
          }
        ),
      { throwOnTimeout: true }
    );
  }

  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  callWithOptions<A extends any[], T extends (...args: A) => Promise<any>>(
    options: AsyncCallerCallOptions,
    callable: T,
    ...args: Parameters<T>
  ): Promise<Awaited<ReturnType<T>>> {
    const retries = options.maxRetries ?? this.maxRetries;
    // Note this doesn't cancel the underlying request,
    // when available prefer to use the signal option of the underlying call
    if (options.signal) {
      let listener: (() => void) | undefined;
      return Promise.race([
        this.callWithRetries<A, T>(retries, callable, args),
        new Promise<never>((_, reject) => {
          listener = () => {
            reject(getAbortSignalError(options.signal));
          };
          options.signal?.addEventListener("abort", listener, { once: true });
        }),
      ]).finally(() => {
        if (options.signal && listener) {
          options.signal.removeEventListener("abort", listener);
        }
      });
    }
    return this.callWithRetries<A, T>(retries, callable, args);
  }

  fetch(...args: Parameters<typeof fetch>): ReturnType<typeof fetch> {
    return this.call(() =>
      fetch(...args).then((res) => (res.ok ? res : Promise.reject(res)))
    );
  }
}
