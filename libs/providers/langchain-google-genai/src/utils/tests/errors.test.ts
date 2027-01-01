import { describe, expect, test } from "vitest";
import { LangChainError, getRetryable } from "@langchain/core/errors";
import {
  EmptyContentError,
  getGoogleRetryAfterMs,
  normalizeGoogleGenerativeAIError,
} from "../errors.js";

describe("EmptyContentError", () => {
  test("is a LangChainError and reports as such via isInstance", () => {
    const error = new EmptyContentError({ finishReason: "SAFETY" });

    expect(error).toBeInstanceOf(LangChainError);
    expect(EmptyContentError.isInstance(error)).toBe(true);
    expect(LangChainError.isInstance(error)).toBe(true);
  });

  test("is marked non-retryable", () => {
    const error = new EmptyContentError({ finishReason: "SAFETY" });

    expect(getRetryable(error)).toBe(false);
  });

  test("default message includes the finish reason", () => {
    const error = new EmptyContentError({
      finishReason: "MALFORMED_FUNCTION_CALL",
    });

    expect(error.finishReason).toBe("MALFORMED_FUNCTION_CALL");
    expect(error.blockReason).toBeUndefined();
    expect(error.message).toContain("MALFORMED_FUNCTION_CALL");
  });

  test("default message includes the block reason", () => {
    const error = new EmptyContentError({ blockReason: "SAFETY" });

    expect(error.blockReason).toBe("SAFETY");
    expect(error.finishReason).toBeUndefined();
    expect(error.message).toContain("SAFETY");
  });

  test("default message includes both reasons when both are present", () => {
    const error = new EmptyContentError({
      blockReason: "SAFETY",
      finishReason: "OTHER",
    });

    expect(error.message).toContain("Block reason: SAFETY");
    expect(error.message).toContain("Finish reason: OTHER");
  });

  test("falls back to a generic message when no reason is given", () => {
    const error = new EmptyContentError();

    expect(error.message).toBe("The model returned no content.");
  });

  test("a custom message overrides the generated one", () => {
    const error = new EmptyContentError({
      finishReason: "SAFETY",
      message: "custom message",
    });

    expect(error.message).toBe("custom message");
  });
});

describe("Google RetryInfo handling", () => {
  const retryInfoError = {
    errorDetails: [
      {
        "@type": "type.googleapis.com/google.rpc.RetryInfo",
        retryDelay: "30s",
      },
    ],
  };

  test("reads the retryDelay protobuf duration", () => {
    expect(getGoogleRetryAfterMs(retryInfoError)).toBe(30_000);
    expect(
      getGoogleRetryAfterMs({
        errorDetails: [{ retryDelay: "250ms" }],
      })
    ).toBe(250);
    expect(
      getGoogleRetryAfterMs({
        errorDetails: [{ retryDelay: "1.5s" }],
      })
    ).toBe(1_500);
  });

  test("returns undefined when there is no RetryInfo", () => {
    expect(getGoogleRetryAfterMs(new Error("nope"))).toBeUndefined();
    expect(
      getGoogleRetryAfterMs({ errorDetails: [{ retryDelay: "soon" }] })
    ).toBeUndefined();
  });

  test("copies retryDelay onto the error as retryAfterMs", () => {
    const error = Object.assign(new Error("rate limited"), retryInfoError);

    expect(normalizeGoogleGenerativeAIError(error)).toBe(error);
    expect((error as Error & { retryAfterMs?: number }).retryAfterMs).toBe(
      30_000
    );
  });

  test("keeps an existing retryAfterMs", () => {
    const error = Object.assign(new Error("rate limited"), {
      ...retryInfoError,
      retryAfterMs: 42,
    });

    normalizeGoogleGenerativeAIError(error);

    expect((error as Error & { retryAfterMs?: number }).retryAfterMs).toBe(42);
  });
});
