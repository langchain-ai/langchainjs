import { describe, test, expect, vi } from "vitest";
import {
  ContextOverflowError,
  getRetryable,
  stampRetryable,
} from "../../errors/index.js";
import {
  AsyncCaller,
  parseRetryAfterMs,
  classifyRateLimitError,
} from "../async_caller.js";

describe("AsyncCaller", () => {
  test("defaultFailedAttemptHandler handles undefined error", () => {
    const caller = new AsyncCaller({ maxRetries: 0 });

    expect(() =>
      (
        caller as unknown as {
          onFailedAttempt: (error: unknown) => void;
        }
      ).onFailedAttempt(undefined)
    ).not.toThrow();
  });

  test("defaultFailedAttemptHandler throws InsufficientQuotaError", async () => {
    const caller = new AsyncCaller({ maxRetries: 0 });

    const err = new Error("Insufficient quota");
    // Some SDKs attach a nested `error.code` payload onto an Error instance.
    (err as unknown as { error: { code: string } }).error = {
      code: "insufficient_quota",
    };
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toMatchObject({
      name: "InsufficientQuotaError",
      message: "Insufficient quota",
    });
  });

  test("passes on arguments and returns return value", async () => {
    const caller = new AsyncCaller({ maxRetries: 0 });
    const callable = vi.fn((arg1, arg2) => Promise.resolve([arg2, arg1]));

    const resultDirect = await callable(1, 2);
    const resultWrapped = await caller.call(callable, 1, 2);

    expect(resultDirect).toEqual([2, 1]);
    expect(resultWrapped).toEqual([2, 1]);
  });

  test("retries on failure", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    // A direct call throws an error.
    let callable = vi
      .fn<() => Promise<number[]>>()
      .mockRejectedValueOnce("error")
      .mockResolvedValueOnce([2, 1]);

    await expect(() => callable()).rejects.toEqual("error");

    // A wrapped call retries and succeeds.
    callable = vi
      .fn<() => Promise<number[]>>()
      .mockRejectedValueOnce("error")
      .mockResolvedValueOnce([2, 1]);

    const resultWrapped = await caller.call(callable);

    expect(resultWrapped).toEqual([2, 1]);
    expect(callable.mock.calls).toHaveLength(2);
  });

  test("defaultFailedAttemptHandler treats AbortError as non-retryable", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const err = new Error("AbortError: user cancelled");
    err.name = "AbortError";
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toThrow("AbortError");
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler treats ECONNABORTED as non-retryable", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const err = new Error("Request timed out");
    (err as unknown as { code: string }).code = "ECONNABORTED";
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toThrow(
      "Request timed out"
    );
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler treats 4xx errors as non-retryable", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const err = new Error("Bad Request");
    (err as unknown as { response: { status: number } }).response = {
      status: 400,
    };
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toThrow("Bad Request");
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler treats OpenAI-style errors with direct status as non-retryable", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    // OpenAI SDK errors have a direct `status` property, not `response.status`
    const err = Object.assign(new Error("Bad Request"), { status: 400 });
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toThrow("Bad Request");
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler retries on 5xx errors with direct status", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    // 5xx errors should be retried
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("Internal Server Error"), { status: 500 })
      )
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
  });

  test("defaultFailedAttemptHandler prioritizes response.status over direct status", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    // If both exist, response.status should take precedence
    const err = Object.assign(new Error("Conflict"), {
      status: 500, // Would retry
      response: { status: 409 }, // Should not retry
    });
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toThrow("Conflict");
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler aborts headerless 429s with capacity error", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("Too Many Requests"), { status: 429 })
      );

    await expect(caller.call(callable)).rejects.toMatchObject({
      name: "RateLimitCapacityError",
      rateLimitType: "capacity",
      rateLimitReason: "headerless_429",
    });
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler aborts quota-style 429s without retry-after", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });

    const err = Object.assign(
      new Error(
        "You exceeded your current quota, please check your plan and billing details."
      ),
      { status: 429 }
    );
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toMatchObject({
      name: "RateLimitQuotaExhaustedError",
      rateLimitType: "stop",
      rateLimitReason: "quota_message",
    });
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler aborts headerless statusCode 429s", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(
        Object.assign(new Error("Rate limit exceeded"), { statusCode: 429 })
      );

    await expect(caller.call(callable)).rejects.toMatchObject({
      name: "RateLimitCapacityError",
      rateLimitType: "capacity",
      rateLimitReason: "headerless_429",
    });
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler aborts retry when Retry-After suggests quota exhaustion", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });

    const err = Object.assign(new Error("Quota exhausted"), {
      status: 429,
      headers: { "retry-after": "120" },
    });
    const callable = vi.fn(async () => Promise.reject(err));

    await expect(() => caller.call(callable)).rejects.toMatchObject({
      name: "RateLimitQuotaExhaustedError",
    });
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("defaultFailedAttemptHandler sets retryAfterMs on error for short Retry-After", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const err = Object.assign(new Error("Too Many Requests"), {
      status: 429,
      headers: { "retry-after": "2" },
    });
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
    expect((err as unknown as Record<string, unknown>).retryAfterMs).toBe(2000);
  });

  test("defaultFailedAttemptHandler extracts Retry-After from Headers object", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const headers = new Headers({ "retry-after": "3" });
    const err = Object.assign(new Error("Too Many Requests"), {
      status: 429,
      headers,
    });
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
    expect((err as unknown as Record<string, unknown>).retryAfterMs).toBe(3000);
  });

  test("defaultFailedAttemptHandler extracts Retry-After from response.headers", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });

    const err = Object.assign(new Error("Too Many Requests"), {
      statusCode: 429,
      response: {
        status: 429,
        headers: { "retry-after": "5" },
      },
    });
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
    expect((err as unknown as Record<string, unknown>).retryAfterMs).toBe(5000);
  });
});

describe("parseRetryAfterMs", () => {
  test("parses integer seconds", () => {
    expect(parseRetryAfterMs("30")).toBe(30_000);
  });

  test("parses zero", () => {
    expect(parseRetryAfterMs("0")).toBe(0);
  });

  test("returns undefined for null/undefined/empty", () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("  ")).toBeUndefined();
  });

  test("parses HTTP-date format", () => {
    const futureDate = new Date(Date.now() + 10_000).toUTCString();
    const result = parseRetryAfterMs(futureDate);
    expect(result).toBeGreaterThan(8_000);
    expect(result).toBeLessThanOrEqual(10_000);
  });

  test("returns 0 for past HTTP-date", () => {
    const pastDate = new Date(Date.now() - 5_000).toUTCString();
    expect(parseRetryAfterMs(pastDate)).toBe(0);
  });

  test("returns undefined for unparseable value", () => {
    expect(parseRetryAfterMs("not-a-number-or-date")).toBeUndefined();
  });
});

describe("classifyRateLimitError", () => {
  test("classifies insufficient_quota codes as stop", () => {
    const error = Object.assign(new Error("Insufficient quota"), {
      status: 429,
      error: { code: "insufficient_quota" },
    });

    expect(classifyRateLimitError(error)).toMatchObject({
      action: "stop",
      reason: "insufficient_quota",
    });
  });

  test("classifies quota and billing messages as stop", () => {
    const error = Object.assign(
      new Error(
        "You exceeded your current quota, please check your plan and billing details."
      ),
      { statusCode: 429 }
    );

    expect(classifyRateLimitError(error)).toMatchObject({
      action: "stop",
      reason: "quota_message",
    });
  });

  test("classifies long retry-after as capacity pressure", () => {
    const error = Object.assign(new Error("Too Many Requests"), {
      status: 429,
      headers: { "retry-after": "120" },
    });

    expect(classifyRateLimitError(error)).toMatchObject({
      action: "capacity",
      retryAfterMs: 120_000,
      reason: "retry_after_too_large",
    });
  });

  test("classifies short retry-after as wait", () => {
    const error = Object.assign(new Error("Too Many Requests"), {
      status: 429,
      headers: { "retry-after": "4" },
    });

    expect(classifyRateLimitError(error)).toEqual({
      action: "wait",
      retryAfterMs: 4000,
      reason: "retry_after_hint",
    });
  });

  test("classifies headerless 429s as capacity pressure", () => {
    expect(
      classifyRateLimitError(
        Object.assign(new Error("Rate limit exceeded"), { statusCode: 429 })
      )
    ).toEqual({
      action: "capacity",
      reason: "headerless_429",
    });
  });
});

describe("AsyncCaller retryability marking", () => {
  const handle = (error: unknown) => {
    const caller = new AsyncCaller({ maxRetries: 0 });
    try {
      (
        caller as unknown as { onFailedAttempt: (error: unknown) => void }
      ).onFailedAttempt(error);
    } catch (thrown) {
      return thrown;
    }
    return error;
  };

  test.each([400, 401, 402, 403, 404, 405, 406, 407, 409])(
    "marks status %i non-retryable",
    (status) => {
      expect(
        getRetryable(handle(Object.assign(new Error("nope"), { status })))
      ).toBe(false);
    }
  );

  test("marks an aborted call non-retryable", () => {
    expect(
      getRetryable(
        handle(Object.assign(new Error("boom"), { name: "AbortError" }))
      )
    ).toBe(false);
  });

  test("marks insufficient quota non-retryable", () => {
    const error = new Error("Insufficient quota");
    (error as unknown as { error: { code: string } }).error = {
      code: "insufficient_quota",
    };

    expect(getRetryable(handle(error))).toBe(false);
  });

  test("marks a rate limit with a retry hint retryable", () => {
    const error = Object.assign(new Error("Rate limit exceeded"), {
      status: 429,
      headers: { "retry-after": "4" },
    });

    expect(getRetryable(handle(error))).toBe(true);
  });

  test("marks headerless capacity pressure retryable", () => {
    const error = Object.assign(new Error("Rate limit exceeded"), {
      statusCode: 429,
    });

    expect(getRetryable(handle(error))).toBe(true);
  });

  test("leaves an unrecognized error unmarked", () => {
    expect(getRetryable(handle(new Error("who knows")))).toBeUndefined();
  });

  test("leaves a 500 unmarked so outer retries still apply", () => {
    expect(
      getRetryable(handle(Object.assign(new Error("server"), { status: 500 })))
    ).toBeUndefined();
  });

  test("marks an unmarked 413 non-retryable", () => {
    expect(
      getRetryable(
        handle(Object.assign(new Error("too large"), { status: 413 }))
      )
    ).toBe(false);
  });
});

describe("AsyncCaller 413 handling", () => {
  test("does not retry an unmarked payload-too-large error", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });
    const callable = vi.fn(async () => {
      throw Object.assign(new Error("payload too large"), { status: 413 });
    });

    await expect(() => caller.call(callable)).rejects.toThrow(
      "payload too large"
    );
    expect(callable).toHaveBeenCalledTimes(1);
  });
});

describe("AsyncCaller honors marks applied inside the callable", () => {
  test("stops retrying an error marked non-retryable by the callable", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });
    const callable = vi.fn(async () => {
      throw stampRetryable(
        Object.assign(new Error("payload too large"), { status: 413 }),
        false
      );
    });

    await expect(() => caller.call(callable)).rejects.toThrow(
      "payload too large"
    );
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("stops retrying a marked error with no status at all", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });
    const callable = vi.fn(async () => {
      throw stampRetryable(new ContextOverflowError(), false);
    });

    await expect(() => caller.call(callable)).rejects.toThrow();
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("still retries an error marked retryable", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(stampRetryable(new Error("upstream busy"), true))
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
  });

  test("still retries an unmarked error", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });
    const callable = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce();

    await expect(caller.call(callable)).resolves.toBeUndefined();
    expect(callable).toHaveBeenCalledTimes(2);
  });
});

describe("Gemini 429 classification (issue #12539)", () => {
  const GEMINI_PER_MINUTE_MESSAGE =
    "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-flash-latest. Please retry in 30.5s.";

  /**
   * Mirror the error shape thrown by `@google/generative-ai`'s
   * `GoogleGenerativeAIFetchError`: a direct `status`, a message that embeds
   * the body's error message plus its stringified details, and an
   * `errorDetails` array carrying the structured Google RPC details.
   */
  function makeGeminiFetchError(
    options: {
      message?: string;
      details?: Record<string, unknown>[];
      retryAfterHeader?: string;
    } = {}
  ): Error & Record<string, unknown> {
    const details = options.details;
    const message = options.message ?? GEMINI_PER_MINUTE_MESSAGE;
    const fullMessage = `[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent: [429 Too Many Requests] ${message}${details ? ` ${JSON.stringify(details)}` : ""}`;
    const error = Object.assign(new Error(fullMessage), {
      name: "Error",
      status: 429,
      statusText: "Too Many Requests",
    }) as unknown as Error & Record<string, unknown>;
    if (details) {
      error.errorDetails = details;
    }
    if (options.retryAfterHeader !== undefined) {
      error.headers = { "retry-after": options.retryAfterHeader };
    }
    return error;
  }

  const retryInfo = (delay: string) => ({
    "@type": "type.googleapis.com/google.rpc.RetryInfo",
    retryDelay: delay,
  });

  describe("classifyRateLimitError", () => {
    test("per-minute 429 with RetryInfo is a transient wait", () => {
      const error = makeGeminiFetchError({ details: [retryInfo("30s")] });

      expect(classifyRateLimitError(error)).toEqual({
        action: "wait",
        retryAfterMs: 30_000,
        reason: "retry_after_hint",
      });
    });

    test("'retry in Ns' text is recognised without structured details", () => {
      const error = makeGeminiFetchError();

      expect(classifyRateLimitError(error)).toEqual({
        action: "wait",
        retryAfterMs: 30_500,
        reason: "retry_after_hint",
      });
    });

    test("RetryInfo nested under error.details is recognised", () => {
      const error = Object.assign(new Error("Too Many Requests"), {
        status: 429,
        error: { details: [retryInfo("0.5s")] },
      });

      expect(classifyRateLimitError(error)).toMatchObject({
        action: "wait",
        retryAfterMs: 500,
        reason: "retry_after_hint",
      });
    });

    test("Retry-After header takes precedence over RetryInfo", () => {
      const error = makeGeminiFetchError({
        details: [retryInfo("30s")],
        retryAfterHeader: "5",
      });

      expect(classifyRateLimitError(error)).toEqual({
        action: "wait",
        retryAfterMs: 5_000,
        reason: "retry_after_hint",
      });
    });

    test("a long retry hint with quota wording is still terminal", () => {
      const error = makeGeminiFetchError({
        message: "Quota exhausted",
        retryAfterHeader: "120",
      });

      expect(classifyRateLimitError(error)).toMatchObject({
        action: "stop",
        reason: "quota_message",
      });
    });

    test("structured ErrorInfo quota reason is terminal with no retry hint", () => {
      const error = Object.assign(new Error("Too Many Requests"), {
        status: 429,
        errorDetails: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "QUOTA_EXHAUSTED",
            domain: "generativelanguage.googleapis.com",
          },
        ],
      });

      expect(classifyRateLimitError(error)).toEqual({
        action: "stop",
        reason: "quota_details",
      });
    });

    test("exhausted daily/billing quota message with no retry hint is terminal", () => {
      const error = makeGeminiFetchError({
        message:
          "You have exhausted your daily quota. Please check your plan and billing details.",
      });

      expect(classifyRateLimitError(error)).toEqual({
        action: "stop",
        reason: "quota_message",
      });
    });

    test("a 429 with no retry hint and no quota signal is capacity pressure", () => {
      const error = Object.assign(new Error("Too Many Requests"), {
        status: 429,
      });

      expect(classifyRateLimitError(error)).toEqual({
        action: "capacity",
        reason: "headerless_429",
      });
    });
  });

  describe("AsyncCaller retry behaviour", () => {
    test("retries a transient Gemini 429 and succeeds on the next attempt", async () => {
      const caller = new AsyncCaller({ maxRetries: 2 });
      const transient = makeGeminiFetchError({
        details: [retryInfo("0.1s")],
      });
      const callable = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(transient)
        .mockResolvedValueOnce("ok");

      await expect(caller.call(callable)).resolves.toBe("ok");
      expect(callable).toHaveBeenCalledTimes(2);
      expect(getRetryable(transient)).toBe(true);
      expect(transient.rateLimitType).toBe("wait");
      expect(transient.retryAfterMs).toBe(100);
    });

    test("does not retry a terminal quota 429", async () => {
      const caller = new AsyncCaller({ maxRetries: 3 });
      const terminal = makeGeminiFetchError({
        message:
          "You exceeded your current quota, please check your plan and billing details.",
      });
      const callable = vi.fn(async () => Promise.reject(terminal));

      const rejection = await caller.call(callable).catch((e: unknown) => e);

      expect(callable).toHaveBeenCalledTimes(1);
      expect(rejection).toMatchObject({
        name: "RateLimitQuotaExhaustedError",
        rateLimitType: "stop",
        rateLimitReason: "quota_message",
      });
      expect(getRetryable(rejection)).toBe(false);
    });

    test("does not retry a structured terminal quota 429", async () => {
      const caller = new AsyncCaller({ maxRetries: 3 });
      const terminal = Object.assign(new Error("Too Many Requests"), {
        status: 429,
        errorDetails: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "BILLING_DISABLED",
          },
        ],
      });
      const callable = vi.fn(async () => Promise.reject(terminal));

      const rejection = await caller.call(callable).catch((e: unknown) => e);

      expect(callable).toHaveBeenCalledTimes(1);
      expect(rejection).toMatchObject({
        rateLimitType: "stop",
        rateLimitReason: "quota_details",
      });
      expect(getRetryable(rejection)).toBe(false);
    });
  });
});

describe("AsyncCaller per-call maxRetries override", () => {
  test("honors a per-call override of 0", async () => {
    const caller = new AsyncCaller({ maxRetries: 5 });
    const callable = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(() =>
      caller.callWithOptions({ maxRetries: 0 }, callable)
    ).rejects.toThrow("boom");
    expect(callable).toHaveBeenCalledTimes(1);
  });

  test("honors a per-call override above zero", async () => {
    const caller = new AsyncCaller({ maxRetries: 5 });
    const callable = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(() =>
      caller.callWithOptions({ maxRetries: 2 }, callable)
    ).rejects.toThrow("boom");
    expect(callable).toHaveBeenCalledTimes(3);
  });

  test("falls back to the configured value when not overridden", async () => {
    const caller = new AsyncCaller({ maxRetries: 2 });
    const callable = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(() => caller.callWithOptions({}, callable)).rejects.toThrow(
      "boom"
    );
    expect(callable).toHaveBeenCalledTimes(3);
  });

  test("call() is unaffected by the option", async () => {
    const caller = new AsyncCaller({ maxRetries: 1 });
    const callable = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(() => caller.call(callable)).rejects.toThrow("boom");
    expect(callable).toHaveBeenCalledTimes(2);
  });

  test("an override of 0 skips the Retry-After wait entirely", async () => {
    const caller = new AsyncCaller({ maxRetries: 3 });
    const callable = vi.fn(async () => {
      throw Object.assign(new Error("rate limited"), {
        status: 429,
        headers: { "retry-after": "30" },
      });
    });

    await expect(() =>
      caller.callWithOptions({ maxRetries: 0 }, callable)
    ).rejects.toThrow("rate limited");
    expect(callable).toHaveBeenCalledTimes(1);
  });
});
