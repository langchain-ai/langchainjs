import { afterEach, describe, expect, test, vi } from "vitest";
import { ChatGoogleGenerativeAI } from "../chat_models.js";

type StubbedResponse = {
  status: number;
  body: unknown;
};

/**
 * Stub `globalThis.fetch` with a queue of responses, returning the last one
 * once the queue is exhausted. Records every call so tests can assert how
 * many attempts the retry layer made.
 */
function stubFetch(responses: StubbedResponse[]) {
  const calls: StubbedResponse[] = [];
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
    const response = responses[Math.min(calls.length, responses.length - 1)];
    calls.push(response);
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

const OK_BODY = {
  candidates: [{ content: { parts: [{ text: "hello back" }] } }],
};

const PER_MINUTE_QUOTA_MESSAGE =
  "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-flash-latest. Please retry in 30.5s.";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatGoogleGenerativeAI 429 handling", () => {
  test("retries a transient per-minute 429 and succeeds on a later attempt", async () => {
    const { calls } = stubFetch([
      {
        status: 429,
        body: {
          error: {
            code: 429,
            message: PER_MINUTE_QUOTA_MESSAGE,
            status: "RESOURCE_EXHAUSTED",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.RetryInfo",
                // Short delay keeps the test fast; the classification path is
                // identical to a real 30s per-minute limit.
                retryDelay: "0.1s",
              },
            ],
          },
        },
      },
      { status: 200, body: OK_BODY },
    ]);

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "x",
      maxRetries: 3,
    });

    await expect(model.invoke("hi")).resolves.toMatchObject({
      content: "hello back",
    });
    expect(calls).toHaveLength(2);
  });

  test("does not retry a terminal daily/billing quota 429", async () => {
    const { calls } = stubFetch([
      {
        status: 429,
        body: {
          error: {
            code: 429,
            message:
              "You have exhausted your daily quota. Please check your plan and billing details.",
            status: "RESOURCE_EXHAUSTED",
          },
        },
      },
    ]);

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "x",
      maxRetries: 3,
    });

    const error = await model.invoke("hi").catch((e: unknown) => e);

    expect(calls).toHaveLength(1);
    expect(error).toMatchObject({
      name: "RateLimitQuotaExhaustedError",
      rateLimitType: "stop",
      rateLimitReason: "quota_message",
    });
  });

  test("does not retry a structured terminal quota 429 with a generic message", async () => {
    const { calls } = stubFetch([
      {
        status: 429,
        body: {
          error: {
            code: 429,
            message: "Too Many Requests",
            status: "RESOURCE_EXHAUSTED",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                reason: "BILLING_DISABLED",
                domain: "generativelanguage.googleapis.com",
              },
            ],
          },
        },
      },
    ]);

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "x",
      maxRetries: 3,
    });

    const error = await model.invoke("hi").catch((e: unknown) => e);

    expect(calls).toHaveLength(1);
    expect(error).toMatchObject({
      rateLimitType: "stop",
      rateLimitReason: "quota_details",
    });
  });
});
