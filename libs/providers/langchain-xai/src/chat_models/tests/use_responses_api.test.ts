import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ChatGrok, ChatXAI } from "../index.js";
import {
  XAI_LIVE_SEARCH_TOOL_NAME,
  XAI_LIVE_SEARCH_TOOL_TYPE,
} from "../../tools/live_search.js";

const RESPONSES_URL = "https://api.x.ai/v1/responses";
const COMPLETIONS_URL = "https://api.x.ai/v1/chat/completions";

const responsesBody = (output: unknown[]) => ({
  id: "resp_1",
  object: "response",
  created_at: 1,
  status: "completed",
  model: "grok-4.5",
  output,
  usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
});

const textOutput = [
  {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: "ok", annotations: [] }],
  },
];

const completionsBody = {
  id: "chatcmpl_1",
  object: "chat.completion",
  created: 1,
  model: "grok-4.5",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "ok" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const sse = (events: unknown[]) =>
  new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );

function mockFetch(reply: () => Response) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return reply();
    })
  );
  return calls;
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubEnv("XAI_API_KEY", "test");
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ChatXAI API selection", () => {
  test("calls the Responses API by default", async () => {
    const calls = mockFetch(() => json(responsesBody(textOutput)));
    const model = new ChatXAI({ model: "grok-4.5", maxRetries: 0 });

    const result = await model.invoke("hi");

    expect(model.useResponsesApi).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([RESPONSES_URL]);
    expect(calls[0].body.model).toBe("grok-4.5");
    expect(calls[0].body.input).toBeDefined();
    expect(calls[0].body.messages).toBeUndefined();
    expect(result.text).toBe("ok");
    expect(result.usage_metadata?.total_tokens).toBe(5);
  });

  test("calls the Chat Completions API when useResponsesApi is false", async () => {
    const calls = mockFetch(() => json(completionsBody));
    const model = new ChatXAI({
      model: "grok-4.5",
      maxRetries: 0,
      useResponsesApi: false,
    });

    const result = await model.invoke("hi");

    expect(calls.map((call) => call.url)).toEqual([COMPLETIONS_URL]);
    expect(calls[0].body.messages).toBeDefined();
    expect(calls[0].body.input).toBeUndefined();
    expect(result.content).toBe("ok");
  });

  test("streams from the Responses API by default", async () => {
    const calls = mockFetch(() =>
      sse([
        {
          type: "response.output_text.delta",
          item_id: "msg_1",
          output_index: 0,
          content_index: 0,
          delta: "o",
        },
        {
          type: "response.output_text.delta",
          item_id: "msg_1",
          output_index: 0,
          content_index: 0,
          delta: "k",
        },
        { type: "response.completed", response: responsesBody(textOutput) },
      ])
    );
    const model = new ChatXAI({ model: "grok-4.5", maxRetries: 0 });

    let text = "";
    for await (const chunk of await model.stream("hi")) {
      text += chunk.text;
    }

    expect(calls.map((call) => call.url)).toEqual([RESPONSES_URL]);
    expect(calls[0].body.stream).toBe(true);
    expect(text).toBe("ok");
  });

  test("streams content block events from the Responses API", async () => {
    mockFetch(() =>
      sse([
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...textOutput[0], status: "in_progress", content: [] },
        },
        {
          type: "response.content_part.added",
          item_id: "msg_1",
          output_index: 0,
          content_index: 0,
          part: { type: "output_text", text: "", annotations: [] },
        },
        {
          type: "response.output_text.delta",
          item_id: "msg_1",
          output_index: 0,
          content_index: 0,
          delta: "ok",
        },
        { type: "response.completed", response: responsesBody(textOutput) },
      ])
    );
    const model = new ChatXAI({ model: "grok-4.5", maxRetries: 0 });

    await expect(model.streamEvents("hi")).toHaveStreamText("ok");
  });

  test("uses the custom baseURL and API key on the Responses API", async () => {
    const calls = mockFetch(() => json(responsesBody(textOutput)));
    const model = new ChatXAI({
      model: "grok-4.5",
      maxRetries: 0,
      apiKey: "custom-key",
      baseURL: "https://custom.api.example.com/v1",
    });

    await model.invoke("hi");

    expect(calls[0].url).toBe("https://custom.api.example.com/v1/responses");
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer custom-key"
    );
  });

  test("keeps the selected API after withConfig", async () => {
    const calls = mockFetch(() => json(completionsBody));
    const legacy = new ChatXAI({
      model: "grok-4.5",
      maxRetries: 0,
      useResponsesApi: false,
    });

    await legacy.withConfig({ stop: ["\n"] }).invoke("hi");

    expect(calls.map((call) => call.url)).toEqual([COMPLETIONS_URL]);
    expect(calls[0].body.stop).toEqual(["\n"]);
  });

  test("keeps subclass overrides after bindTools on both APIs", async () => {
    class TaggedChatXAI extends ChatXAI {
      override async invoke(
        ...args: Parameters<ChatXAI["invoke"]>
      ): ReturnType<ChatXAI["invoke"]> {
        const result = await super.invoke(...args);
        result.additional_kwargs.tagged = true;
        return result;
      }
    }

    mockFetch(() => json(responsesBody(textOutput)));
    const viaResponses = await new TaggedChatXAI({ maxRetries: 0 })
      .bindTools([])
      .invoke("hi");

    mockFetch(() => json(completionsBody));
    const viaCompletions = await new TaggedChatXAI({
      maxRetries: 0,
      useResponsesApi: false,
    })
      .bindTools([])
      .invoke("hi");

    expect(viaResponses.additional_kwargs.tagged).toBe(true);
    expect(viaCompletions.additional_kwargs.tagged).toBe(true);
  });

  test("uses fields set after construction on Chat Completions", async () => {
    const calls = mockFetch(() => json(completionsBody));
    const legacy = new ChatXAI({ maxRetries: 0, useResponsesApi: false });
    legacy.model = "grok-4.5";
    legacy.temperature = 0.2;

    await legacy.invoke("hi");

    expect(calls[0].body.model).toBe("grok-4.5");
    expect(calls[0].body.temperature).toBe(0.2);
  });

  test("reports xai as the LangSmith provider on both APIs", () => {
    const options = {} as ChatXAI["ParsedCallOptions"];
    expect(new ChatXAI().getLsParams(options).ls_provider).toBe("xai");
    expect(
      new ChatXAI({ useResponsesApi: false }).getLsParams(options).ls_provider
    ).toBe("xai");
  });

  test("serializes useResponsesApi only when it is set", () => {
    expect(JSON.stringify(new ChatXAI({ model: "grok-4.5" }))).toEqual(
      `{"lc":1,"type":"constructor","id":["langchain","chat_models","xai","ChatXAI"],"kwargs":{"model":"grok-4.5"}}`
    );
    expect(
      JSON.stringify(new ChatXAI({ model: "grok-4.5", useResponsesApi: false }))
    ).toEqual(
      `{"lc":1,"type":"constructor","id":["langchain","chat_models","xai","ChatXAI"],"kwargs":{"model":"grok-4.5","use_responses_api":false}}`
    );
  });
});

describe("ChatXAI on the Responses API", () => {
  test("sends function tools and returns tool calls", async () => {
    const calls = mockFetch(() =>
      json(
        responsesBody([
          {
            type: "function_call",
            id: "fc_1",
            call_id: "call_1",
            name: "get_weather",
            arguments: '{"city":"Paris"}',
            status: "completed",
          },
        ])
      )
    );
    const model = new ChatXAI({ model: "grok-4.5", maxRetries: 0 }).bindTools([
      {
        type: "function",
        function: {
          name: "get_weather",
          description: "Get the weather",
          parameters: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
          },
        },
      },
    ]);

    const result = await model.invoke("What is the weather in Paris?");

    expect(calls[0].url).toBe(RESPONSES_URL);
    expect(calls[0].body.tools).toEqual([
      expect.objectContaining({
        type: "function",
        name: "get_weather",
        description: "Get the weather",
      }),
    ]);
    expect(result.tool_calls).toEqual([
      expect.objectContaining({
        name: "get_weather",
        args: { city: "Paris" },
        id: "call_1",
      }),
    ]);
  });

  test("sends reasoning effort from the constructor and from call options", async () => {
    const calls = mockFetch(() => json(responsesBody(textOutput)));

    await new ChatXAI({
      model: "grok-4.5",
      maxRetries: 0,
      reasoning: { effort: "low" },
    }).invoke("hi");
    await new ChatXAI({ model: "grok-4.5", maxRetries: 0 }).invoke("hi", {
      reasoningEffort: "high",
    });
    await new ChatXAI({ model: "grok-4.5", maxRetries: 0 }).invoke("hi");

    expect(calls[0].body.reasoning).toEqual({ effort: "low" });
    expect(calls[1].body.reasoning).toEqual({ effort: "high" });
    expect(calls[2].body.reasoning).toBeUndefined();
  });

  test("sends system, user and assistant messages as input items", async () => {
    const calls = mockFetch(() => json(responsesBody(textOutput)));
    const model = new ChatXAI({ model: "grok-4.5", maxRetries: 0 });

    await model.invoke([
      ["system", "Be brief."],
      ["human", "My name is Ada."],
      ["ai", "Noted."],
      ["human", "What is my name?"],
    ]);

    expect(
      (calls[0].body.input as { role: string }[]).map((item) => item.role)
    ).toEqual(["system", "user", "assistant", "user"]);
  });

  test("forwards Live Search parameters and drops the live_search tool", () => {
    const model = new ChatXAI({ searchParameters: { mode: "on" } });

    const params = model.invocationParams({
      tools: [
        {
          type: XAI_LIVE_SEARCH_TOOL_TYPE,
          name: XAI_LIVE_SEARCH_TOOL_NAME,
          max_search_results: 3,
        },
        { type: "web_search" },
      ],
    } as ChatXAI["ParsedCallOptions"]);

    expect(params.search_parameters).toEqual({
      mode: "on",
      max_search_results: 3,
    });
    expect(params.tools).toEqual([{ type: "web_search" }]);
  });
});

describe("ChatGrok", () => {
  test("is an alias of ChatXAI", () => {
    expect(ChatGrok).toBe(ChatXAI);
    expect(new ChatGrok()).toBeInstanceOf(ChatXAI);
    expect(JSON.stringify(new ChatGrok({ model: "grok-4.5" }))).toEqual(
      `{"lc":1,"type":"constructor","id":["langchain","chat_models","xai","ChatXAI"],"kwargs":{"model":"grok-4.5"}}`
    );
  });

  test("calls the Responses API by default", async () => {
    const calls = mockFetch(() => json(responsesBody(textOutput)));

    const result = await new ChatGrok("grok-4.5", { maxRetries: 0 }).invoke(
      "hi"
    );

    expect(calls.map((call) => call.url)).toEqual([RESPONSES_URL]);
    expect(result.text).toBe("ok");
  });
});

describe("Chat Completions deprecation warning", () => {
  const DEPRECATION = expect.stringContaining(
    "Chat Completions support in @langchain/xai"
  );

  beforeEach(() => {
    vi.resetModules();
  });

  test("is not logged by default", async () => {
    const xai = await import("../index.js");

    const model = new xai.ChatXAI();
    model.bindTools([]);

    expect(warn).not.toHaveBeenCalled();
  });

  test("is logged once when useResponsesApi is false", async () => {
    const xai = await import("../index.js");

    const model = new xai.ChatXAI({ useResponsesApi: false });
    model.bindTools([]);
    new xai.ChatXAI("grok-4.5", { useResponsesApi: false });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(DEPRECATION);
  });
});
