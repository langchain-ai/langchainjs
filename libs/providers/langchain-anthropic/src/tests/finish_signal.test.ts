import { afterEach, describe, expect, test, vi } from "vitest";
import { Anthropic, type ClientOptions } from "@anthropic-ai/sdk";
import { IncompleteStreamError } from "@langchain/core/errors";
import { ChatAnthropic } from "../chat_models.js";

const MODEL = "claude-sonnet-4-5-20250929";

function sse(data: Record<string, unknown>): string {
  return `event: ${String(data.type)}\ndata: ${JSON.stringify(data)}\n\n`;
}

const MESSAGE_START = sse({
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: MODEL,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
});
const TEXT_START = sse({
  type: "content_block_start",
  index: 0,
  content_block: { type: "text", text: "" },
});
const textDelta = (text: string) =>
  sse({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text },
  });
const TEXT_STOP = sse({ type: "content_block_stop", index: 0 });
const messageDelta = (stopReason: string) =>
  sse({
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 2 },
  });
const MESSAGE_STOP = sse({ type: "message_stop" });

const BODY = [MESSAGE_START, TEXT_START, textDelta("Hel"), textDelta("lo")];
const COMPLETE = [...BODY, TEXT_STOP, messageDelta("end_turn"), MESSAGE_STOP];

// Each stream closes cleanly at a different point before `message_delta`.
const TRUNCATED: Record<string, string[]> = {
  mid_text_block: BODY,
  after_text_block: [...BODY, TEXT_STOP],
};

function model(
  events: string[],
  fields: ConstructorParameters<typeof ChatAnthropic>[0] = {}
): ChatAnthropic {
  const fetch: ClientOptions["fetch"] = async () =>
    new Response(events.join(""), {
      headers: { "content-type": "text/event-stream" },
    });
  return new ChatAnthropic({
    model: MODEL,
    apiKey: "sk-placeholder",
    maxRetries: 0,
    streaming: true,
    ...fields,
    clientOptions: { ...fields?.clientOptions, fetch },
  });
}

function requiresFinishSignal(llm: ChatAnthropic): boolean {
  return (
    llm as unknown as { _requiresFinishSignal(): boolean }
  )._requiresFinishSignal();
}

async function stream(llm: ChatAnthropic): Promise<string> {
  let text = "";
  for await (const part of await llm.stream("hi")) text += part.text;
  return text;
}

async function invoke(llm: ChatAnthropic): Promise<string> {
  return (await llm.invoke("hi")).text;
}

async function invokeWithStreamingHandler(llm: ChatAnthropic): Promise<string> {
  const message = await llm.invoke("hi", {
    // `lc_prefer_streaming` sends `invoke` through the base class's own
    // streaming path instead of `_generate`.
    callbacks: [{ lc_prefer_streaming: true, handleLLMNewToken: () => {} }],
  });
  return message.text;
}

async function streamEvents(llm: ChatAnthropic): Promise<string> {
  const events = llm.streamEvents("hi");
  return (await events.output).text;
}

const CALLS = { stream, invoke, invokeWithStreamingHandler, streamEvents };

describe("ChatAnthropic finish signal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe.each(Object.entries(CALLS))("%s", (_name, call) => {
    test.each(Object.entries(TRUNCATED))(
      "throws when the stream is cut %s",
      async (_cut, events) => {
        await expect(call(model(events))).rejects.toBeInstanceOf(
          IncompleteStreamError
        );
      }
    );

    test("passes a complete stream", async () => {
      expect(await call(model(COMPLETE))).toBe("Hello");
    });

    test("passes when only message_stop is lost", async () => {
      const events = [...BODY, TEXT_STOP, messageDelta("end_turn")];
      expect(await call(model(events))).toBe("Hello");
    });

    test("returns the partial reply when turned off", async () => {
      const llm = model(BODY, { requireFinishSignal: false });
      expect(await call(llm)).toBe("Hello");
    });
  });

  test("throws IncompleteStreamError when streaming invoke receives no chunks", async () => {
    await expect(invoke(model([]))).rejects.toBeInstanceOf(
      IncompleteStreamError
    );
  });

  test("reports an abort during invoke as an abort", async () => {
    const controller = new AbortController();
    const error = await model(BODY)
      .invoke("hi", {
        signal: controller.signal,
        callbacks: [{ handleLLMNewToken: () => controller.abort() }],
      })
      .catch((e) => e);
    expect(controller.signal.aborted).toBe(true);
    expect(error).not.toBeInstanceOf(IncompleteStreamError);
  });

  test("keeps the partial message on the error", async () => {
    const error = await stream(model(BODY)).catch((e) => e);
    expect(error).toBeInstanceOf(IncompleteStreamError);
    expect((error as IncompleteStreamError).rawMessage?.text).toBe("Hello");
  });

  test.each([
    ["streamUsage off", COMPLETE, { streamUsage: false }],
    [
      "pause_turn",
      [...BODY, TEXT_STOP, messageDelta("pause_turn"), MESSAGE_STOP],
      {},
    ],
  ] as const)("passes with %s", async (_name, events, fields) => {
    expect(await stream(model([...events], fields))).toBe("Hello");
  });

  test.each([
    [{}, true],
    [{ anthropicApiUrl: "https://api.anthropic.com/" }, true],
    [{ anthropicApiUrl: "http://localhost:8000" }, false],
    [{ clientOptions: { baseURL: "http://localhost:8000" } }, false],
    [{ requireFinishSignal: false }, false],
    [
      { anthropicApiUrl: "http://localhost:8000", requireFinishSignal: true },
      true,
    ],
  ] as const)("default for %o is %s", (fields, expected) => {
    const llm = new ChatAnthropic({ model: MODEL, apiKey: "sk-x", ...fields });
    expect(requiresFinishSignal(llm)).toBe(expected);
  });

  test.each(["ANTHROPIC_API_URL", "ANTHROPIC_BASE_URL"])(
    "default is off when %s is set",
    (name) => {
      vi.stubEnv(name, "http://localhost:8000");
      const llm = new ChatAnthropic({ model: MODEL, apiKey: "sk-x" });
      expect(requiresFinishSignal(llm)).toBe(false);
    }
  );

  test("default is on through the LangSmith gateway", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    const llm = new ChatAnthropic({ model: MODEL, apiKey: "lsv2_pt_example" });
    expect(requiresFinishSignal(llm)).toBe(true);
  });

  test("default is off with a custom client", () => {
    const llm = new ChatAnthropic({
      model: MODEL,
      createClient: (options) => new Anthropic(options),
    });
    expect(requiresFinishSignal(llm)).toBe(false);
  });

  test("default is off for a subclass that streams its own way", () => {
    class CustomStream extends ChatAnthropic {
      protected override async createStreamWithRetry(
        ...args: Parameters<ChatAnthropic["createStreamWithRetry"]>
      ) {
        return super.createStreamWithRetry(...args);
      }
    }
    const llm = new CustomStream({ model: MODEL, apiKey: "sk-x" });
    expect(requiresFinishSignal(llm)).toBe(false);
  });
});
