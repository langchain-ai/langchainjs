import { afterEach, describe, expect, test, vi } from "vitest";
import { ChatGoogleGenerativeAI } from "../chat_models.js";
import { GoogleGenerativeAIEmbeddings } from "../embeddings.js";

const perMinuteLimit = {
  error: {
    code: 429,
    message:
      "You exceeded your current quota, please check your plan and billing details. Please retry in 0.1s.",
    status: "RESOURCE_EXHAUSTED",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.RetryInfo",
        retryDelay: "0.1s",
      },
    ],
  },
};

const exhaustedQuota = {
  error: {
    code: 429,
    message:
      "You exceeded your current quota, please check your plan and billing details.",
    status: "RESOURCE_EXHAUSTED",
  },
};

const chatSuccess = {
  candidates: [
    {
      content: { role: "model", parts: [{ text: "ok" }] },
      finishReason: "STOP",
      index: 0,
    },
  ],
  usageMetadata: {
    promptTokenCount: 1,
    candidatesTokenCount: 1,
    totalTokenCount: 2,
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(text: string): Response {
  const payload = JSON.stringify({
    candidates: [
      {
        content: { role: "model", parts: [{ text }] },
        finishReason: "STOP",
        index: 0,
      },
    ],
  });
  return new Response(`data: ${payload}\r\n\r\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function stubFetch(responses: Array<() => Response>) {
  let calls = 0;
  const fetchMock = vi.fn(async () => {
    const response = responses[Math.min(calls, responses.length - 1)];
    calls += 1;
    return response();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatGoogleGenerativeAI 429 handling", () => {
  test("retries a per-minute rate limit and succeeds", async () => {
    const fetchMock = stubFetch([
      () => jsonResponse(perMinuteLimit, 429),
      () => jsonResponse(chatSuccess),
    ]);
    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "test",
      maxRetries: 1,
    });

    const result = await model.invoke("hi");

    expect(result.text).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("retries a per-minute rate limit while streaming", async () => {
    const fetchMock = stubFetch([
      () => jsonResponse(perMinuteLimit, 429),
      () => sseResponse("ok"),
    ]);
    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "test",
      maxRetries: 1,
    });

    const chunks: string[] = [];
    for await (const chunk of await model.stream("hi")) {
      chunks.push(chunk.text);
    }

    expect(chunks.join("")).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("does not retry exhausted quota", async () => {
    const fetchMock = stubFetch([() => jsonResponse(exhaustedQuota, 429)]);
    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "test",
      maxRetries: 3,
    });

    await expect(model.invoke("hi")).rejects.toMatchObject({
      name: "RateLimitQuotaExhaustedError",
      rateLimitType: "stop",
      rateLimitReason: "quota_message",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("does not retry other client errors", async () => {
    const fetchMock = stubFetch([
      () =>
        jsonResponse(
          {
            error: {
              code: 400,
              message: "API key not valid",
              status: "INVALID_ARGUMENT",
            },
          },
          400
        ),
    ]);
    const model = new ChatGoogleGenerativeAI({
      model: "gemini-flash-latest",
      apiKey: "test",
      maxRetries: 3,
    });

    await expect(model.invoke("hi")).rejects.toThrow("API key not valid");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("GoogleGenerativeAIEmbeddings 429 handling", () => {
  test("retries a per-minute rate limit for embedQuery", async () => {
    const fetchMock = stubFetch([
      () => jsonResponse(perMinuteLimit, 429),
      () => jsonResponse({ embedding: { values: [0.1, 0.2] } }),
    ]);
    const embeddings = new GoogleGenerativeAIEmbeddings({
      model: "gemini-embedding-001",
      apiKey: "test",
      maxRetries: 1,
    });

    await expect(embeddings.embedQuery("hi")).resolves.toEqual([0.1, 0.2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("retries a per-minute rate limit for embedDocuments", async () => {
    const fetchMock = stubFetch([
      () => jsonResponse(perMinuteLimit, 429),
      () =>
        jsonResponse({
          embeddings: [{ values: [0.1] }, { values: [0.2] }],
        }),
    ]);
    const embeddings = new GoogleGenerativeAIEmbeddings({
      model: "gemini-embedding-001",
      apiKey: "test",
      maxRetries: 1,
    });

    await expect(embeddings.embedDocuments(["a", "b"])).resolves.toEqual([
      [0.1],
      [0.2],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
