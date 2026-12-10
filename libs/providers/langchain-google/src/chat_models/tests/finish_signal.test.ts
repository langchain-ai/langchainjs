import { afterEach, describe, expect, test, vi } from "vitest";
import { IncompleteStreamError } from "@langchain/core/errors";
import { ApiClient } from "../../clients/index.js";
import { PromptBlockedError } from "../../utils/errors.js";
import { GenerateContentApiHandler } from "../handlers/index.js";
import { ChatGoogle, type ChatGoogleParams } from "../index.js";
import { ChatGoogle as ChatGoogleNode } from "../node.js";

const MODEL = "gemini-2.5-flash";

/** Replays a fixed SSE body for every request. */
class SseApiClient extends ApiClient {
  constructor(private events: object[]) {
    super();
  }

  hasApiKey(): boolean {
    return true;
  }

  async fetch(_request: Request): Promise<Response> {
    const body = this.events
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join("");
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }
}

// ─── generateContent ─────────────────────────────────────────

const candidate = (text: string, finishReason?: string) => ({
  candidates: [
    {
      content: { role: "model", parts: [{ text }] },
      ...(finishReason ? { finishReason } : {}),
    },
  ],
});

const GC_BODY = [candidate("Hel"), candidate("lo")];
const GC_COMPLETE = [...GC_BODY, candidate("", "STOP")];

// ─── Interactions ────────────────────────────────────────────

const INTERACTION = { id: "int_1", model: MODEL };
const IA_BODY = [
  {
    event_type: "interaction.start",
    interaction: { ...INTERACTION, status: "in_progress" },
  },
  { event_type: "content.start", index: 0, content: { type: "text" } },
  {
    event_type: "content.delta",
    index: 0,
    delta: { type: "text", text: "Hel" },
  },
  {
    event_type: "content.delta",
    index: 0,
    delta: { type: "text", text: "lo" },
  },
];
const IA_COMPLETE = [
  ...IA_BODY,
  { event_type: "content.stop", index: 0 },
  {
    event_type: "interaction.complete",
    interaction: { ...INTERACTION, status: "completed" },
  },
];

// The event names the Interactions API documents today.
const IA_DOC_BODY = [
  {
    event_type: "interaction.created",
    interaction: { ...INTERACTION, status: "in_progress" },
  },
  { event_type: "step.start", index: 0, step: { type: "model_output" } },
  { event_type: "step.delta", index: 0, delta: { type: "text", text: "Hel" } },
  { event_type: "step.delta", index: 0, delta: { type: "text", text: "lo" } },
  { event_type: "step.stop", index: 0 },
  {
    event_type: "interaction.status_update",
    interaction_id: INTERACTION.id,
    status: "in_progress",
  },
];
const iaDocComplete = (status: string) => [
  ...IA_DOC_BODY,
  {
    event_type: "interaction.completed",
    interaction: { ...INTERACTION, status },
  },
];

const HANDLERS = {
  generateContent: {
    complete: GC_COMPLETE,
    truncated: GC_BODY,
    fields: {},
  },
  interactions: {
    complete: IA_COMPLETE,
    // Stops while the interaction is still `in_progress`.
    truncated: IA_BODY,
    fields: { apiHandler: "interactions" },
  },
  "interactions (documented events)": {
    complete: iaDocComplete("completed"),
    // Stops after a status update that says the interaction is still running.
    truncated: IA_DOC_BODY,
    fields: { apiHandler: "interactions" },
  },
} as const;

function model(
  events: object[],
  fields: Partial<ChatGoogleParams> = {}
): ChatGoogle {
  return new ChatGoogle({
    model: MODEL,
    apiClient: new SseApiClient(events),
    streaming: true,
    maxRetries: 0,
    ...fields,
  });
}

function requiresFinishSignal(llm: ChatGoogle): boolean {
  return (
    llm as unknown as { _requiresFinishSignal(): boolean }
  )._requiresFinishSignal();
}

async function stream(llm: ChatGoogle): Promise<string> {
  let text = "";
  for await (const part of await llm.stream("hi")) text += part.text;
  return text;
}

async function invoke(llm: ChatGoogle): Promise<string> {
  return (await llm.invoke("hi")).text;
}

async function invokeWithStreamingHandler(llm: ChatGoogle): Promise<string> {
  const message = await llm.invoke("hi", {
    // `lc_prefer_streaming` sends `invoke` through the base class's own
    // streaming path instead of `_generate`.
    callbacks: [{ lc_prefer_streaming: true, handleLLMNewToken: () => {} }],
  });
  return message.text;
}

async function streamEvents(llm: ChatGoogle): Promise<string> {
  return (await llm.streamEvents("hi").output).text;
}

const CALLS = { stream, invoke, invokeWithStreamingHandler, streamEvents };

describe("ChatGoogle finish signal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe.each(Object.entries(HANDLERS))("%s", (_handler, handler) => {
    const fields = handler.fields as Partial<ChatGoogleParams>;

    describe.each(Object.entries(CALLS))("%s", (_call, call) => {
      test("throws when the stream is cut off", async () => {
        await expect(
          call(model([...handler.truncated], fields))
        ).rejects.toBeInstanceOf(IncompleteStreamError);
      });

      test("passes a complete stream", async () => {
        expect(await call(model([...handler.complete], fields))).toBe("Hello");
      });

      test("returns the partial reply when turned off", async () => {
        const llm = model([...handler.truncated], {
          ...fields,
          requireFinishSignal: false,
        });
        expect(await call(llm)).toBe("Hello");
      });
    });
  });

  test.each(Object.entries(CALLS))(
    "%s reports a blocked prompt as blocked",
    async (_call, call) => {
      const blocked = [{ promptFeedback: { blockReason: "SAFETY" } }];
      await expect(call(model(blocked))).rejects.toBeInstanceOf(
        PromptBlockedError
      );
    }
  );

  test.each(["incomplete", "requires_action", "requires_continuation"])(
    "passes an Interactions stream that ends with status %s",
    async (status) => {
      const llm = model(iaDocComplete(status), { apiHandler: "interactions" });
      expect(await stream(llm)).toBe("Hello");
    }
  );

  test("throws when an Interactions stream ends before any event", async () => {
    await expect(
      stream(model([], { apiHandler: "interactions" }))
    ).rejects.toBeInstanceOf(IncompleteStreamError);
  });

  test("keeps the partial message on the error", async () => {
    const error = await stream(model(GC_BODY)).catch((e) => e);
    expect(error).toBeInstanceOf(IncompleteStreamError);
    expect((error as IncompleteStreamError).rawMessage?.text).toBe("Hello");
  });

  test("reports an abort during invoke as an abort", async () => {
    const controller = new AbortController();
    const error = await model(GC_BODY)
      .invoke("hi", {
        signal: controller.signal,
        callbacks: [{ handleLLMNewToken: () => controller.abort() }],
      })
      .catch((e) => e);
    expect(controller.signal.aborted).toBe(true);
    expect(error).not.toBeInstanceOf(IncompleteStreamError);
  });

  test.each([
    [{}, true],
    [{ endpoint: "generativelanguage.googleapis.com" }, true],
    [{ endpoint: "https://us-central1-aiplatform.googleapis.com" }, true],
    [{ endpoint: "localhost:8080" }, false],
    [{ endpoint: "https://proxy.example.com/googleapis.com" }, false],
    [{ requireFinishSignal: false }, false],
    [{ endpoint: "localhost:8080", requireFinishSignal: true }, true],
  ] as const)("default for %o is %s", (fields, expected) => {
    expect(requiresFinishSignal(model([], fields))).toBe(expected);
  });

  describe("custom apiHandler factory", () => {
    const apiHandler: ChatGoogleParams["apiHandler"] = (params) =>
      new GenerateContentApiHandler(params);

    test("returns a stream without a finish reason by default", async () => {
      expect(await stream(model(GC_BODY, { apiHandler }))).toBe("Hello");
    });

    test("throws when turned on", async () => {
      await expect(
        stream(model(GC_BODY, { apiHandler, requireFinishSignal: true }))
      ).rejects.toBeInstanceOf(IncompleteStreamError);
    });
  });

  test.each([
    [{}, true],
    [{ endpoint: "localhost:8080" }, false],
  ] as const)("Node default for %o is %s", (fields, expected) => {
    const llm = new ChatGoogleNode({
      model: MODEL,
      apiClient: new SseApiClient([]),
      ...fields,
    });
    expect(requiresFinishSignal(llm as unknown as ChatGoogle)).toBe(expected);
  });

  test("Node default is on through the LangSmith gateway", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "lsv2_pt_example");
    const llm = new ChatGoogleNode({
      model: MODEL,
      apiClient: new SseApiClient([]),
    });
    expect(requiresFinishSignal(llm as unknown as ChatGoogle)).toBe(true);
  });

  test("default is on through the LangSmith gateway", () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "lsv2_pt_example");
    const llm = new ChatGoogle({ model: MODEL });
    expect(requiresFinishSignal(llm)).toBe(true);
  });
});
