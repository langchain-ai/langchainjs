import { afterEach, describe, expect, test, vi } from "vitest";
import { ChatXAIResponses } from "../responses.js";

const CREATED = {
  type: "response.created",
  response: { id: "resp_1", model: "grok-4.7" },
};
const DELTA = {
  type: "response.output_text.delta",
  output_index: 0,
  content_index: 0,
  delta: "Partial",
};
const ERROR_EVENT = {
  type: "error",
  code: "rate_limit_exceeded",
  message: "Too many requests",
};
const FAILED_EVENT = {
  type: "response.failed",
  response: {
    id: "resp_1",
    model: "grok-4.7",
    status: "failed",
    output: [],
    error: { code: "server_error", message: "The model failed" },
  },
};
const INCOMPLETE_EVENT = {
  type: "response.incomplete",
  response: {
    id: "resp_1",
    object: "response",
    created_at: 0,
    model: "grok-4.7",
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    output: [],
    usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
  },
};

function modelStreaming(events: object[]): ChatXAIResponses {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(`${body}data: [DONE]\n\n`))
  );
  return new ChatXAIResponses({
    apiKey: "fake-key",
    streaming: true,
    maxRetries: 0,
  });
}

async function drain(source: AsyncIterable<unknown>): Promise<void> {
  for await (const _ of source) {
    // Reading to the end is what surfaces the error.
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatXAIResponses responses that do not complete", () => {
  describe.each([
    ["error", ERROR_EVENT, "rate_limit_exceeded: Too many requests"],
    ["response.failed", FAILED_EVENT, "server_error: The model failed"],
  ])("%s event", (_name, event, message) => {
    test("rejects invoke()", async () => {
      const model = modelStreaming([CREATED, DELTA, event]);
      await expect(model.invoke("Hi")).rejects.toThrow(message);
    });

    test("rejects stream()", async () => {
      const model = modelStreaming([CREATED, DELTA, event]);
      await expect(
        model.stream("Hi").then((stream) => drain(stream))
      ).rejects.toThrow(message);
    });

    test("rejects streamEvents()", async () => {
      const model = modelStreaming([CREATED, DELTA, event]);
      await expect(drain(model.streamEvents("Hi"))).rejects.toThrow(message);
    });
  });

  test("reads the error from the response.failed event itself", async () => {
    const model = modelStreaming([
      {
        type: "response.failed",
        response: { ...FAILED_EVENT.response, error: null },
        error: { message: "Reported on the event" },
      },
    ]);
    await expect(model.invoke("Hi")).rejects.toThrow("Reported on the event");
  });

  test("closes the connection when the response fails", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        const line = `data: ${JSON.stringify(ERROR_EVENT)}\n\n`;
        controller.enqueue(new TextEncoder().encode(line));
      },
      cancel,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body))
    );
    const model = new ChatXAIResponses({
      apiKey: "fake-key",
      streaming: true,
      maxRetries: 0,
    });

    await expect(model.invoke("Hi")).rejects.toThrow("Too many requests");

    expect(cancel).toHaveBeenCalledOnce();
  });

  test("rejects a failed response that was not streamed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(FAILED_EVENT.response))
    );
    const model = new ChatXAIResponses({ apiKey: "fake-key", maxRetries: 0 });

    await expect(model.invoke("Hi")).rejects.toThrow(
      "server_error: The model failed"
    );
  });

  test("keeps status and usage when the response is incomplete", async () => {
    const model = modelStreaming([CREATED, DELTA, INCOMPLETE_EVENT]);

    const message = await model.invoke("Hi");

    expect(message.content).toBe("Partial");
    expect(message.response_metadata).toMatchObject({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
    });
    expect(message.usage_metadata).toMatchObject({ total_tokens: 5 });
  });
});
