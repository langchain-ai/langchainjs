import { describe, expect, test } from "vitest";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import type { Gemini } from "../../chat_models/types.js";
import {
  addMissingThoughtSignatures,
  convertGeminiGenerateContentResponseToUsageMetadata,
  convertGeminiPartsToToolCalls,
  convertMessagesToGeminiContents,
} from "../generate_content/messages.js";
import {
  convertInteractionToAIMessage,
  convertMessagesToInteractionsInput,
} from "../interactions/messages.js";

describe("convertGeminiPartsToToolCalls", () => {
  test("uses native functionCall.id when present", () => {
    const parts: Gemini.Part[] = [
      {
        functionCall: {
          name: "search_web",
          args: { query: "latest AI news" },
          id: "server-assigned-id-123",
        },
      },
    ];

    const toolCalls = convertGeminiPartsToToolCalls(parts);

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].id).toBe("server-assigned-id-123");
    expect(toolCalls[0].name).toBe("search_web");
    expect(toolCalls[0].args).toEqual({ query: "latest AI news" });
  });

  test("generates a unique ID when functionCall.id is not present", () => {
    const parts: Gemini.Part[] = [
      {
        functionCall: {
          name: "search_web",
          args: { query: "latest AI news" },
        },
      },
    ];

    const toolCalls = convertGeminiPartsToToolCalls(parts);

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].id).toBeDefined();
    expect(toolCalls[0].id!.startsWith("lc-tool-call-")).toEqual(true);
  });

  test("generates unique IDs across multiple invocations", () => {
    const parts: Gemini.Part[] = [
      {
        functionCall: {
          name: "my_tool",
          args: { query: "first" },
        },
      },
    ];

    const firstCallToolCalls = convertGeminiPartsToToolCalls(parts);
    const secondCallToolCalls = convertGeminiPartsToToolCalls(parts);

    expect(firstCallToolCalls[0].id).not.toBe(secondCallToolCalls[0].id);
    expect(firstCallToolCalls[0].id!.startsWith("lc-tool-call-"));
    expect(secondCallToolCalls[0].id!.startsWith("lc-tool-call-"));
  });

  test("generates unique IDs for multiple tool calls in the same response", () => {
    const parts: Gemini.Part[] = [
      {
        functionCall: {
          name: "tool_a",
          args: { query: "first" },
        },
      },
      {
        functionCall: {
          name: "tool_b",
          args: { query: "second" },
        },
      },
    ];

    const toolCalls = convertGeminiPartsToToolCalls(parts);

    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].id).not.toBe(toolCalls[1].id);
  });

  test("mixes native and generated IDs", () => {
    const parts: Gemini.Part[] = [
      {
        functionCall: {
          name: "tool_a",
          args: {},
          id: "native-id",
        },
      },
      {
        functionCall: {
          name: "tool_b",
          args: {},
        },
      },
    ];

    const toolCalls = convertGeminiPartsToToolCalls(parts);

    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].id).toBe("native-id");
    expect(toolCalls[1].id).toBeDefined();
    expect(toolCalls[1].id).not.toBe("native-id");
  });
});

describe("convertMessagesToGeminiContents", () => {
  test.each(["v0", "v1"] as const)(
    "drops refusal blocks from AI messages (%s)",
    (outputVersion) => {
      const contents = convertMessagesToGeminiContents([
        new HumanMessage("hello"),
        new AIMessage({
          content: [
            { type: "text", text: "Hello" },
            { type: "refusal" as const, refusal: "No." },
          ],
          response_metadata: { output_version: outputVersion },
        }),
      ]);
      expect(contents[1]).toEqual({
        role: "model",
        parts: [{ text: "Hello" }],
      });
    }
  );

  test("passes tool_call_id through as functionResponse.id (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "my_tool",
            args: { query: "test" },
            id: "tool-call-abc",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "result",
        tool_call_id: "tool-call-abc",
        name: "my_tool",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts!.find(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(functionResponsePart).toBeDefined();
    expect(
      (functionResponsePart as Gemini.Part.FunctionResponse).functionResponse!
        .id
    ).toBe("tool-call-abc");
  });

  test("resolves functionResponse.name from tool_calls (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_weather",
            args: { city: "London" },
            id: "call-123",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-123",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(functionResponsePart).toBeDefined();
    expect(
      (functionResponsePart as Gemini.Part.FunctionResponse).functionResponse!
        .name
    ).toBe("get_weather");
  });

  test("resolves functionResponse.name for multiple tool calls (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_weather",
            args: { city: "London" },
            id: "call-1",
            type: "tool_call",
          },
          {
            name: "get_time",
            args: { timezone: "UTC" },
            id: "call-2",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-1",
      }),
      new ToolMessage({
        content: '{"time": "12:00"}',
        tool_call_id: "call-2",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContents = contents.filter(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContents).toHaveLength(1);

    const parts = toolResponseContents[0].parts.filter(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(parts).toHaveLength(2);

    const firstResponse = parts[0] as Gemini.Part.FunctionResponse;
    expect(firstResponse.functionResponse!.name).toBe("get_weather");

    const secondResponse = parts[1] as Gemini.Part.FunctionResponse;
    expect(secondResponse.functionResponse!.name).toBe("get_time");
  });

  test("merges consecutive ToolMessages into a single function turn for parallel tool calls (legacy path)", () => {
    const messages = [
      new HumanMessage("What's the weather in Paris and London?"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_weather",
            args: { city: "Paris" },
            id: "call-paris",
            type: "tool_call",
          },
          {
            name: "get_weather",
            args: { city: "London" },
            id: "call-london",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "18°C, partly cloudy",
        tool_call_id: "call-paris",
      }),
      new ToolMessage({
        content: "14°C, rainy",
        tool_call_id: "call-london",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    // Should produce: user, model (functionCall parts), user (single merged turn with functionResponses)
    expect(contents).toHaveLength(3);

    expect(contents[1].role).toBe("model");

    const functionTurn = contents[2];
    expect(functionTurn.role).toBe("user");
    expect(functionTurn.parts).toHaveLength(2);

    const responses = functionTurn.parts.filter(
      (p) => "functionResponse" in p
    ) as Gemini.Part.FunctionResponse[];
    expect(responses).toHaveLength(2);
    expect(responses[0].functionResponse!.id).toBe("call-paris");
    expect(responses[1].functionResponse!.id).toBe("call-london");
  });

  test("keeps a ToolMessage and a following HumanMessage in separate user turns (legacy path)", () => {
    // A ToolMessage (functionResponse) and a following HumanMessage (text) both
    // map to the `user` role. They must NOT be merged into one content: Gemini /
    // Vertex rejects a single `user` content that mixes a functionResponse with
    // text (see issue #11444). Expected: user, model, user(functionResponse),
    // user(text) — four separate contents.
    const messages = [
      new HumanMessage("read it"),
      new AIMessage({
        content: "Reading the agreement now.",
        tool_calls: [
          {
            name: "read_document_pages",
            args: { fileId: "f1" },
            id: "call_1",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "page text",
        tool_call_id: "call_1",
        name: "read_document_pages",
      }),
      new HumanMessage("continue"),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    expect(contents).toHaveLength(4);

    expect(contents[0].role).toBe("user");
    expect(contents[0].parts.some((p) => "text" in p)).toBe(true);
    expect(contents[0].parts.some((p) => "functionResponse" in p)).toBe(false);

    expect(contents[1].role).toBe("model");

    // The tool response turn carries ONLY the functionResponse, no text.
    expect(contents[2].role).toBe("user");
    expect(contents[2].parts.some((p) => "functionResponse" in p)).toBe(true);
    expect(contents[2].parts.some((p) => "text" in p)).toBe(false);

    // The following human turn is its own user content with just the text.
    expect(contents[3].role).toBe("user");
    expect(contents[3].parts.some((p) => "functionResponse" in p)).toBe(false);
    expect(
      (contents[3].parts.find((p) => "text" in p) as Gemini.Part.Text).text
    ).toBe("continue");
  });

  test("keeps a ToolMessage and a following HumanMessage in separate user turns (v1 standard path)", () => {
    // Same contract as the legacy path, exercised through the v1 standard
    // content path (`output_version: "v1"`): the tool turn must carry ONLY
    // its functionResponse part, and the follow-up human text must remain
    // its own user content.
    const response_metadata = { output_version: "v1" } as const;
    const messages = [
      new HumanMessage({
        content: "read it",
        response_metadata,
      }),
      new AIMessage({
        content: "Reading the agreement now.",
        tool_calls: [
          {
            name: "read_document_pages",
            args: { fileId: "f1" },
            id: "call_1",
            type: "tool_call",
          },
        ],
        response_metadata,
      }),
      new ToolMessage({
        content: "page text",
        tool_call_id: "call_1",
        name: "read_document_pages",
        response_metadata,
      }),
      new HumanMessage({
        content: "continue",
        response_metadata,
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    expect(contents).toHaveLength(4);

    expect(contents[1].role).toBe("model");
    expect(
      contents[1].parts.some((p) => "functionCall" in p && p.functionCall)
    ).toBe(true);

    // The tool turn carries ONLY the functionResponse, no text.
    expect(contents[2]).toEqual({
      role: "user",
      parts: [
        {
          functionResponse: {
            id: "call_1",
            name: "read_document_pages",
            response: { result: "page text" },
          },
        },
      ],
    });

    // The follow-up human turn is its own user content with just the text.
    expect(contents[3]).toEqual({
      role: "user",
      parts: [{ text: "continue" }],
    });
  });

  test("falls back to ToolMessage.name when tool call lookup succeeds (legacy path)", () => {
    // Even when ToolMessage has a name, the tool_calls lookup should take priority
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_weather",
            args: {},
            id: "call-abc",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "result",
        tool_call_id: "call-abc",
        name: "get_weather",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    expect(functionResponsePart.functionResponse!.name).toBe("get_weather");
  });

  test("AIMessage with tool_calls produces model turn with functionCall parts (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_weather",
            args: { city: "London" },
            id: "call-1",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-1",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const modelContent = contents.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();

    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart).toBeDefined();
    expect(functionCallPart.functionCall!.name).toBe("get_weather");
    expect(functionCallPart.functionCall!.args).toEqual({ city: "London" });
  });

  test("Gemini AIMessage with functionCall content and tool_calls sends each call once (legacy path)", () => {
    // The shape convertGeminiCandidateToAIMessage returns for a function
    // call: the call is in both content and tool_calls.
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: [
          {
            type: "functionCall",
            functionCall: { name: "get_weather", args: { city: "London" } },
            thoughtSignature: "sig-1",
          },
        ],
        tool_calls: [
          {
            name: "get_weather",
            args: { city: "London" },
            id: "call-1",
            type: "tool_call",
          },
        ],
        response_metadata: { model_provider: "google" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const modelParts = contents.find((c) => c.role === "model")?.parts ?? [];
    expect(modelParts).toEqual([
      {
        functionCall: { name: "get_weather", args: { city: "London" } },
        thoughtSignature: "sig-1",
      },
    ]);
  });

  test("AIMessage with tool_calls produces model turn with functionCall parts (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-1",
          type: "tool_call",
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };
    const messages = [
      new HumanMessage("hello"),
      aiMsg,
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-1",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const modelContent = contents.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();

    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart).toBeDefined();
    expect(functionCallPart.functionCall!.name).toBe("get_weather");
    expect(functionCallPart.functionCall!.args).toEqual({ city: "London" });
  });

  test("AIMessage tool_calls carrying a thoughtSignature reattach it to the rebuilt functionCall part (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-1",
          type: "tool_call",
          thoughtSignature: "sig-abc",
        } as {
          name: string;
          args: object;
          id: string;
          thoughtSignature: string;
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hello"),
      aiMsg,
    ]);

    const modelContent = contents.find((c) => c.role === "model");
    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart).toBeDefined();
    expect(functionCallPart.thoughtSignature).toBe("sig-abc");
  });

  test("AIMessage tool_calls with no thoughtSignature produce a functionCall part with no thoughtSignature key (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        { name: "get_weather", args: { city: "London" }, id: "call-1" },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hello"),
      aiMsg,
    ]);

    const modelContent = contents.find((c) => c.role === "model");
    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart).toBeDefined();
    expect("thoughtSignature" in functionCallPart).toBe(false);
  });

  test("resolves thoughtSignature from the matching tool_call content block, without it living on tool_calls (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: [
        {
          type: "tool_call",
          id: "call-1",
          name: "get_weather",
          args: { city: "London" },
          thoughtSignature: "sig-from-content-block",
        },
      ],
      tool_calls: [
        { name: "get_weather", args: { city: "London" }, id: "call-1" },
      ],
      response_metadata: { output_version: "v1" },
    });

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hello"),
      aiMsg,
    ]);

    const modelContent = contents.find((c) => c.role === "model");
    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart).toBeDefined();
    expect(functionCallPart.thoughtSignature).toBe("sig-from-content-block");
  });

  test("prefers the content block's thoughtSignature over a direct tool_calls property (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: [
        {
          type: "tool_call",
          id: "call-1",
          name: "get_weather",
          args: { city: "London" },
          thoughtSignature: "sig-from-content-block",
        },
      ],
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-1",
          type: "tool_call",
          thoughtSignature: "sig-on-tool-call",
        } as {
          name: string;
          args: object;
          id: string;
          type: "tool_call";
          thoughtSignature: string;
        },
      ],
      response_metadata: { output_version: "v1" },
    });

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hello"),
      aiMsg,
    ]);

    const modelContent = contents.find((c) => c.role === "model");
    const functionCallPart = modelContent!.parts.find(
      (p) => "functionCall" in p && p.functionCall
    ) as Gemini.Part.FunctionCall;
    expect(functionCallPart.thoughtSignature).toBe("sig-from-content-block");
  });

  test("ToolMessage name resolved from tool_calls (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-123",
          type: "tool_call",
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };
    const messages = [
      new HumanMessage("hello"),
      aiMsg,
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-123",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    expect(functionResponsePart).toBeDefined();
    expect(functionResponsePart.functionResponse!.name).toBe("get_weather");
  });

  test("Multiple tool calls name resolution (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-1",
          type: "tool_call",
        },
        {
          name: "get_time",
          args: { timezone: "UTC" },
          id: "call-2",
          type: "tool_call",
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };
    const messages = [
      new HumanMessage("hello"),
      aiMsg,
      new ToolMessage({
        content: '{"temp": 15}',
        tool_call_id: "call-1",
        response_metadata: { output_version: "v1" },
      }),
      new ToolMessage({
        content: '{"time": "12:00"}',
        tool_call_id: "call-2",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    // Consecutive ToolMessages with the same "user" role are merged into one content
    const toolResponseContents = contents.filter(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContents).toHaveLength(1);

    const mergedParts = toolResponseContents[0].parts.filter(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse[];
    expect(mergedParts).toHaveLength(2);
    expect(mergedParts[0].functionResponse!.name).toBe("get_weather");
    expect(mergedParts[1].functionResponse!.name).toBe("get_time");
  });

  test("passes tool_call_id through as functionResponse.id (v1 standard path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "my_tool",
            args: { query: "test" },
            id: "tool-call-xyz",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "result",
        tool_call_id: "tool-call-xyz",
        name: "my_tool",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts!.find(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(functionResponsePart).toBeDefined();
    expect(
      (functionResponsePart as Gemini.Part.FunctionResponse).functionResponse!
        .id
    ).toBe("tool-call-xyz");
  });

  test("omits generated tool_call_id from functionResponse.id (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "my_tool",
            args: { query: "test" },
            id: "lc-tool-call-abc",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "result",
        tool_call_id: "lc-tool-call-abc",
        name: "my_tool",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts!.find(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(functionResponsePart).toBeDefined();
    expect(
      (functionResponsePart as Gemini.Part.FunctionResponse).functionResponse!
        .id
    ).toBeUndefined();
  });

  test("omits generated tool_call_id from functionResponse.id (v1 standard path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "my_tool",
            args: { query: "test" },
            id: "lc-tool-call-xyz",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: "result",
        tool_call_id: "lc-tool-call-xyz",
        name: "my_tool",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts!.find(
      (p) => "functionResponse" in p && p.functionResponse
    );
    expect(functionResponsePart).toBeDefined();
    expect(
      (functionResponsePart as Gemini.Part.FunctionResponse).functionResponse!
        .id
    ).toBeUndefined();
  });

  test("v1 contentBlocks: text-plain block produces fileData part", () => {
    const messages = [
      new HumanMessage({
        content: [
          {
            type: "text-plain" as const,
            mimeType: "text/plain",
            url: "gs://bucket/readme.txt",
          },
        ],
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const userContent = contents.find((c) => c.role === "user");
    expect(userContent).toBeDefined();
    expect(userContent!.parts).toHaveLength(1);

    const part = userContent!.parts[0] as Gemini.Part.FileData;
    expect(part.fileData).toBeDefined();
    expect(part.fileData!.fileUri).toBe("gs://bucket/readme.txt");
    expect(part.fileData!.mimeType).toBe("text/plain");
  });

  test("v1 contentBlocks: file block produces fileData part", () => {
    const messages = [
      new HumanMessage({
        content: [
          {
            type: "file" as const,
            mimeType: "application/pdf",
            url: "gs://bucket/doc.pdf",
          },
        ],
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const userContent = contents.find((c) => c.role === "user");
    expect(userContent).toBeDefined();
    expect(userContent!.parts).toHaveLength(1);

    const part = userContent!.parts[0] as Gemini.Part.FileData;
    expect(part.fileData).toBeDefined();
    expect(part.fileData!.fileUri).toBe("gs://bucket/doc.pdf");
    expect(part.fileData!.mimeType).toBe("application/pdf");
  });

  test("v1 contentBlocks: text-plain block with base64 data produces inlineData part", () => {
    const messages = [
      new HumanMessage({
        content: [
          {
            type: "text-plain" as const,
            mimeType: "text/plain",
            data: "SGVsbG8gd29ybGQ=",
          },
        ],
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const userContent = contents.find((c) => c.role === "user");
    expect(userContent).toBeDefined();
    expect(userContent!.parts).toHaveLength(1);

    const part = userContent!.parts[0] as Gemini.Part.InlineData;
    expect(part.inlineData).toBeDefined();
    expect(part.inlineData!.mimeType).toBe("text/plain");
    expect(part.inlineData!.data).toBe("SGVsbG8gd29ybGQ=");
  });

  test("v1 contentBlocks: file block with base64 data produces inlineData part", () => {
    const messages = [
      new HumanMessage({
        content: [
          {
            type: "file" as const,
            mimeType: "application/pdf",
            data: "JVBERi0xLjQ=",
          },
        ],
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const userContent = contents.find((c) => c.role === "user");
    expect(userContent).toBeDefined();
    expect(userContent!.parts).toHaveLength(1);

    const part = userContent!.parts[0] as Gemini.Part.InlineData;
    expect(part.inlineData).toBeDefined();
    expect(part.inlineData!.mimeType).toBe("application/pdf");
    expect(part.inlineData!.data).toBe("JVBERi0xLjQ=");
  });

  test("v1 contentBlocks: mixed block types all produce parts", () => {
    const messages = [
      new HumanMessage({
        content: [
          { type: "text" as const, text: "Summarize these files" },
          {
            type: "image" as const,
            mimeType: "image/png",
            url: "gs://bucket/photo.png",
          },
          {
            type: "text-plain" as const,
            mimeType: "text/plain",
            url: "gs://bucket/notes.txt",
          },
          {
            type: "file" as const,
            mimeType: "application/pdf",
            url: "gs://bucket/report.pdf",
          },
        ],
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const userContent = contents.find((c) => c.role === "user");
    expect(userContent).toBeDefined();
    expect(userContent!.parts).toHaveLength(4);

    // text part
    expect((userContent!.parts[0] as Gemini.Part.Text).text).toBe(
      "Summarize these files"
    );
    // image part
    expect(
      (userContent!.parts[1] as Gemini.Part.FileData).fileData
    ).toBeDefined();
    // text-plain part
    expect(
      (userContent!.parts[2] as Gemini.Part.FileData).fileData!.fileUri
    ).toBe("gs://bucket/notes.txt");
    // file part
    expect(
      (userContent!.parts[3] as Gemini.Part.FileData).fileData!.fileUri
    ).toBe("gs://bucket/report.pdf");
  });

  test("ToolMessage image content becomes a sibling inlineData part, not inline JSON (legacy path)", () => {
    const imageDataUri = "data:image/png;base64,iVBORw0KGgo=";
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_screenshot",
            args: {},
            id: "call-image",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: [
          { type: "text", text: "Here is the screenshot." },
          { type: "image_url", image_url: imageDataUri },
        ],
        tool_call_id: "call-image",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    expect(functionResponsePart).toBeDefined();
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).toContain("Here is the screenshot.");
    expect(resultStr).not.toContain("iVBORw0KGgo=");

    const inlineDataPart = toolResponseContent!.parts.find(
      (p) => "inlineData" in p && p.inlineData
    ) as Gemini.Part.InlineData;
    expect(inlineDataPart).toBeDefined();
    expect(inlineDataPart.inlineData!.mimeType).toBe("image/png");
    expect(inlineDataPart.inlineData!.data).toBe("iVBORw0KGgo=");
  });

  test("ToolMessage media content becomes a sibling part, not inline JSON (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_recording",
            args: {},
            id: "call-media",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: [
          { type: "text", text: "Here is the recording." },
          { type: "media", mimeType: "audio/mp3", data: "ZmFrZS1hdWRpbw==" },
        ],
        tool_call_id: "call-media",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).toContain("Here is the recording.");
    expect(resultStr).not.toContain("ZmFrZS1hdWRpbw==");

    const inlineDataPart = toolResponseContent!.parts.find(
      (p) => "inlineData" in p && p.inlineData
    ) as Gemini.Part.InlineData;
    expect(inlineDataPart).toBeDefined();
    expect(inlineDataPart.inlineData!.mimeType).toBe("audio/mp3");
    expect(inlineDataPart.inlineData!.data).toBe("ZmFrZS1hdWRpbw==");
  });

  test("ToolMessage image content becomes a sibling inlineData part, not inline JSON (v1 path)", () => {
    const imageDataUri = "data:image/png;base64,iVBORw0KGgo=";
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_screenshot",
          args: {},
          id: "call-image-v1",
          type: "tool_call",
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };
    const messages = [
      new HumanMessage("hello"),
      aiMsg,
      new ToolMessage({
        content: [
          { type: "text", text: "Here is the screenshot." },
          { type: "image_url", image_url: { url: imageDataUri } },
        ],
        tool_call_id: "call-image-v1",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).not.toContain("iVBORw0KGgo=");

    const inlineDataPart = toolResponseContent!.parts.find(
      (p) => "inlineData" in p && p.inlineData
    ) as Gemini.Part.InlineData;
    expect(inlineDataPart).toBeDefined();
    expect(inlineDataPart.inlineData!.mimeType).toBe("image/png");
    expect(inlineDataPart.inlineData!.data).toBe("iVBORw0KGgo=");
  });

  test("ToolMessage v1 standard image content block is excluded from functionResponse.result (v1 path)", () => {
    const aiMsg = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "get_screenshot",
          args: {},
          id: "call-v1-block",
          type: "tool_call",
        },
      ],
    });
    aiMsg.response_metadata = { output_version: "v1" };
    const messages = [
      new HumanMessage("hello"),
      aiMsg,
      new ToolMessage({
        content: [
          { type: "text", text: "Here is the screenshot." },
          { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
        ],
        tool_call_id: "call-v1-block",
        response_metadata: { output_version: "v1" },
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).not.toContain("iVBORw0KGgo=");
  });

  test("ToolMessage native inlineData content item is excluded from functionResponse.result (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_screenshot",
            args: {},
            id: "call-native-inline",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: [
          {
            inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" },
          } as unknown as { type: string },
        ],
        tool_call_id: "call-native-inline",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).not.toContain("iVBORw0KGgo=");

    const inlineDataPart = toolResponseContent!.parts.find(
      (p) => "inlineData" in p && p.inlineData
    ) as Gemini.Part.InlineData;
    expect(inlineDataPart).toBeDefined();
    expect(inlineDataPart.inlineData!.data).toBe("iVBORw0KGgo=");
  });

  test("ToolMessage plain-text file block is preserved in functionResponse.result, not treated as media (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "read_file",
            args: {},
            id: "call-file-text",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: [{ type: "file", source_type: "text", text: "line one" }],
        tool_call_id: "call-file-text",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const resultStr = JSON.stringify(
      functionResponsePart.functionResponse!.response
    );
    expect(resultStr).toContain("line one");
  });

  test("ToolMessage non-string content is passed through as a JSON object, not double-stringified (legacy path)", () => {
    const messages = [
      new HumanMessage("hello"),
      new AIMessage({
        content: "",
        tool_calls: [
          {
            name: "get_video_captions",
            args: {},
            id: "call-captions",
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        content: [
          {
            url: "https://www.youtube.com/watch?v=redacted",
            error: "All 5 caption URLs failed",
          },
        ] as unknown as string,
        tool_call_id: "call-captions",
      }),
    ];

    const contents = convertMessagesToGeminiContents(messages);

    const toolResponseContent = contents.find(
      (c) => c.role === "user" && c.parts.some((p) => "functionResponse" in p)
    );
    expect(toolResponseContent).toBeDefined();

    const functionResponsePart = toolResponseContent!.parts.find(
      (p) => "functionResponse" in p && p.functionResponse
    ) as Gemini.Part.FunctionResponse;
    const result = functionResponsePart.functionResponse!.response!.result;
    expect(typeof result).not.toBe("string");
    expect(result).toEqual([
      {
        url: "https://www.youtube.com/watch?v=redacted",
        error: "All 5 caption URLs failed",
      },
    ]);
  });

  test("legacy path: preserves thought and thoughtSignature on a resent text block", () => {
    // Shape returned by convertGeminiCandidateToAIMessage for a thinking-model
    // response — a text part with `thought: true` immediately followed by a
    // functionCall part carrying `thoughtSignature`. When this AIMessage is
    // fed back in as history on the next turn, the thought text must keep
    // its `thought`/`thoughtSignature` markers so Gemini can tell it apart
    // from a real committed utterance (see
    // https://ai.google.dev/gemini-api/docs/thinking).
    const priorAiMessage = new AIMessage({
      content: [
        { type: "text", text: "internal reasoning", thought: true },
        {
          type: "functionCall",
          functionCall: { name: "get_weather", args: { city: "London" } },
          thoughtSignature: "sig-abc",
        },
      ],
      tool_calls: [
        {
          name: "get_weather",
          args: { city: "London" },
          id: "call-1",
          type: "tool_call",
        },
      ],
    });

    const messages = [new HumanMessage("what's the weather?"), priorAiMessage];
    const contents = convertMessagesToGeminiContents(messages);

    const modelContent = contents.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();

    const textPart = modelContent!.parts.find((p) => "text" in p) as
      | Gemini.Part.Text
      | undefined;
    expect(textPart).toBeDefined();
    expect(textPart!.text).toBe("internal reasoning");
    expect((textPart as unknown as { thought?: boolean }).thought).toBe(true);
  });

  test("legacy path: a plain text block with no thought key is unaffected", () => {
    const message = new AIMessage({
      content: [{ type: "text", text: "Here are your results." }],
    });

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hi"),
      message,
    ]);

    const modelContent = contents.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();
    expect(modelContent!.parts).toEqual([{ text: "Here are your results." }]);
  });

  test("v1 contentBlocks (explicit output_version): preserves thought and thoughtSignature on a resent reasoning block", () => {
    // response_metadata.output_version === "v1" makes AIMessage.contentBlocks
    // return `content` verbatim, bypassing ChatGoogleTranslator. A model run
    // with outputVersion "v1" stores a Gemini thought part in this shape, as
    // ChatGoogleTranslator emits it.
    const priorAiMessage = new AIMessage({
      content: [
        {
          type: "reasoning",
          reasoning: "internal reasoning",
          reasoningContentBlock: { type: "text", text: "internal reasoning" },
          thought: true,
          thoughtSignature: "sig-1",
        },
      ],
      response_metadata: { output_version: "v1" },
    });

    const messages = [new HumanMessage("hi"), priorAiMessage];
    const contents = convertMessagesToGeminiContents(messages);

    const modelParts = contents.find((c) => c.role === "model")?.parts ?? [];
    expect(modelParts).toEqual([
      { text: "internal reasoning", thought: true, thoughtSignature: "sig-1" },
    ]);
  });

  test("v1 contentBlocks (via ChatGoogleTranslator): preserves thought on a resent reasoning block", () => {
    // The real-world shape: every AIMessage this package produces carries
    // response_metadata.model_provider = "google" (see
    // convertGeminiCandidateToAIMessage). With no output_version override,
    // AIMessage.contentBlocks (ai.ts:204-213) routes through
    // ChatGoogleTranslator, which normalizes a `{ type: "text", thought:
    // true }` part into `{ type: "reasoning", reasoning, thought,
    // reasoningContentBlock }` (block_translators/google.ts).
    // convertStandardContentBlockToGeminiPart must handle that "reasoning"
    // shape too, or this history is silently dropped on the next turn.
    const priorAiMessage = new AIMessage({
      content: [{ text: "internal reasoning", thought: true, type: "text" }],
      response_metadata: { model_provider: "google" },
    });

    // Sanity check the premise: this AIMessage's own .contentBlocks getter
    // really does normalize to "reasoning" via ChatGoogleTranslator.
    const blocks = priorAiMessage.contentBlocks;
    expect(blocks.some((b) => b.type === "reasoning")).toBe(true);

    const messages = [new HumanMessage("hi"), priorAiMessage];
    const contents = convertMessagesToGeminiContents(messages);

    const modelContent = contents.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();

    const textPart = modelContent!.parts.find((p) => "text" in p) as
      | Gemini.Part.Text
      | undefined;
    expect(textPart).toBeDefined();
    expect(textPart!.text).toBe("internal reasoning");
    expect((textPart as unknown as { thought?: boolean }).thought).toBe(true);
  });

  test("a non-Google reasoning block with no thought flag is sent as a thought part, not visible text", () => {
    // With no reasoningContentBlock to restore, the reasoning text becomes a
    // text part marked as a thought.
    const message = new AIMessage({
      content: [{ type: "reasoning", reasoning: "private reasoning" }],
      response_metadata: { output_version: "v1" },
    });

    const contents = convertMessagesToGeminiContents([
      new HumanMessage("hi"),
      message,
    ]);

    const modelParts = contents.find((c) => c.role === "model")?.parts ?? [];
    expect(modelParts).toEqual([{ text: "private reasoning", thought: true }]);
  });
});

test("coalesces consecutive plain HumanMessages into one user content", () => {
  // Plain same-role turns have always been coalesced; only the
  // functionResponse + text boundary introduced by #11444 must stay split.
  const messages = [new HumanMessage("first"), new HumanMessage("second")];

  const contents = convertMessagesToGeminiContents(messages);

  expect(contents).toHaveLength(1);
  expect(contents[0].role).toBe("user");
  expect(contents[0].parts).toEqual([{ text: "first" }, { text: "second" }]);
});

describe("executableCode and codeExecutionResult round-trip", () => {
  test("strips type field from executableCode content blocks", () => {
    const message = new AIMessage({
      content: [
        { type: "text", text: "Let me calculate that." },
        {
          type: "executableCode",
          executableCode: { language: "PYTHON", code: "print(1+1)" },
        },
        {
          type: "codeExecutionResult",
          codeExecutionResult: { outcome: "OUTCOME_OK", output: "2\n" },
        },
      ],
      tool_calls: [],
    });

    const result = convertMessagesToGeminiContents([
      new HumanMessage("Calculate 1+1"),
      message,
    ]);

    const modelContent = result.find((c) => c.role === "model");
    expect(modelContent).toBeDefined();
    const parts = modelContent!.parts;

    // text part
    expect(parts[0]).toEqual({ text: "Let me calculate that." });

    // executableCode part should NOT have a "type" field
    expect(parts[1]).toEqual({
      executableCode: { language: "PYTHON", code: "print(1+1)" },
    });
    expect(parts[1]).not.toHaveProperty("type");

    // codeExecutionResult part should NOT have a "type" field
    expect(parts[2]).toEqual({
      codeExecutionResult: { outcome: "OUTCOME_OK", output: "2\n" },
    });
    expect(parts[2]).not.toHaveProperty("type");
  });
});

describe("convertGeminiGenerateContentResponseToUsageMetadata", () => {
  test("keeps cache_read within the prompt", () => {
    const usage = convertGeminiGenerateContentResponseToUsageMetadata({
      usageMetadata: {
        promptTokenCount: 53936,
        cachedContentTokenCount: 24093,
        candidatesTokenCount: 218,
        thoughtsTokenCount: 1373,
        totalTokenCount: 55527,
      },
    });
    expect(usage.input_tokens).toBe(53936);
    expect(usage.input_token_details?.cache_read).toBe(24093);
  });

  test("drops cache_read that exceeds the prompt", () => {
    const usage = convertGeminiGenerateContentResponseToUsageMetadata({
      usageMetadata: {
        promptTokenCount: 58700,
        cachedContentTokenCount: 2916352,
        candidatesTokenCount: 14,
        thoughtsTokenCount: 3762,
        totalTokenCount: 62476,
      },
    });
    expect(usage.input_tokens).toBe(58700);
    expect(usage.total_tokens).toBe(62476);
    expect(usage.input_token_details?.cache_read).toBe(0);
  });
});

describe("addMissingThoughtSignatures", () => {
  const call = (name: string): Gemini.Part.FunctionCall => ({
    functionCall: { name, args: {} },
  });
  const response = (name: string): Gemini.Part => ({
    functionResponse: { name, response: { result: "ok" } },
  });
  const unsignedTurn = (): Gemini.Content[] => [
    { role: "user", parts: [{ text: "What's the weather in SF?" }] },
    { role: "model", parts: [call("get_weather"), call("get_time")] },
    { role: "user", parts: [response("get_weather"), response("get_time")] },
  ];

  const functionCallParts = (contents: Gemini.Content[]) =>
    contents.flatMap((content) =>
      (content.parts ?? []).filter(
        (part): part is Gemini.Part.FunctionCall => "functionCall" in part
      )
    );

  test.each([
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "models/gemini-2.5-flash",
    "gemini-3.5-flash-lite",
  ])("adds the placeholder to the first call for %s", (model) => {
    const [first, second] = functionCallParts(
      addMissingThoughtSignatures(unsignedTurn(), model)
    );
    expect(first.thoughtSignature).toBe("skip_thought_signature_validator");
    expect(second.thoughtSignature).toBeUndefined();
  });

  test.each(["gemini-2.5-flash-lite", "gemini-2.0-flash", undefined])(
    "leaves %s unchanged",
    (model) => {
      for (const part of functionCallParts(
        addMissingThoughtSignatures(unsignedTurn(), model)
      )) {
        expect(part.thoughtSignature).toBeUndefined();
      }
    }
  );

  test("skips rerouted 2.5 models on Vertex but not Gemini 3", () => {
    const [vertex25] = functionCallParts(
      addMissingThoughtSignatures(unsignedTurn(), "gemini-2.5-flash", "gcp")
    );
    expect(vertex25.thoughtSignature).toBeUndefined();
    const [vertex3] = functionCallParts(
      addMissingThoughtSignatures(unsignedTurn(), "gemini-3.8-flash", "gcp")
    );
    expect(vertex3.thoughtSignature).toBe("skip_thought_signature_validator");
  });

  test("does not mutate the original part", () => {
    const contents = unsignedTurn();
    const original = functionCallParts(contents)[0];
    addMissingThoughtSignatures(contents, "gemini-2.5-flash");
    expect(original.thoughtSignature).toBeUndefined();
    expect(functionCallParts(contents)[0].thoughtSignature).toBe(
      "skip_thought_signature_validator"
    );
  });

  test("keeps existing signatures", () => {
    const contents = unsignedTurn();
    functionCallParts(contents)[0].thoughtSignature = "real-signature";
    addMissingThoughtSignatures(contents, "gemini-2.5-flash");
    expect(functionCallParts(contents)[0].thoughtSignature).toBe(
      "real-signature"
    );
  });

  test("only patches the current turn", () => {
    const contents = addMissingThoughtSignatures(
      [
        ...unsignedTurn(),
        { role: "model", parts: [{ text: "It's sunny." }] },
        { role: "user", parts: [{ text: "And in LA?" }] },
        { role: "model", parts: [call("get_weather")] },
        { role: "user", parts: [response("get_weather")] },
      ],
      "gemini-2.5-flash"
    );
    const parts = functionCallParts(contents);
    expect(parts[0].thoughtSignature).toBeUndefined();
    expect(parts[2].thoughtSignature).toBe("skip_thought_signature_validator");
  });
});

describe("imageMetadata and Interactions image editing / image thoughts", () => {
  test("preserves imageMetadata (BASE_IMAGE / MASK) on v1 standard image blocks", () => {
    const msg = new HumanMessage({
      contentBlocks: [
        { type: "text", text: "Replace the masked area with a red circle." },
        {
          type: "image",
          mimeType: "image/png",
          data: "BASE_DATA",
          metadata: { imageMetadata: { referenceType: "BASE_IMAGE" } },
        },
        {
          type: "image",
          mimeType: "image/png",
          data: "MASK_DATA",
          metadata: { imageMetadata: { referenceType: "mask" } },
        },
      ],
    });

    const contents = convertMessagesToGeminiContents([msg]);
    expect(contents).toHaveLength(1);
    expect(contents[0].parts).toEqual([
      { text: "Replace the masked area with a red circle." },
      {
        inlineData: { mimeType: "image/png", data: "BASE_DATA" },
        imageMetadata: { referenceType: "BASE_IMAGE" },
      },
      {
        inlineData: { mimeType: "image/png", data: "MASK_DATA" },
        imageMetadata: { referenceType: "MASK" },
      },
    ]);

    const steps = convertMessagesToInteractionsInput([msg]);
    expect(steps).toEqual([
      {
        type: "user_input",
        content: [
          { type: "text", text: "Replace the masked area with a red circle." },
          {
            type: "image",
            mime_type: "image/png",
            data: "BASE_DATA",
            annotations: [
              { type: "image_metadata", reference_type: "base_image" },
            ],
          },
          {
            type: "image",
            mime_type: "image/png",
            data: "MASK_DATA",
            annotations: [{ type: "image_metadata", reference_type: "mask" }],
          },
        ],
      },
    ]);
  });

  test("preserves imageMetadata on legacy image_url, media, and Data.StandardImageBlock blocks", () => {
    const msg = new HumanMessage({
      content: [
        {
          type: "image_url",
          image_url: "data:image/png;base64,iVBORw0KGgo=",
          imageMetadata: { referenceType: "BASE_IMAGE" },
        },
        {
          type: "media",
          mimeType: "image/png",
          data: "LEGACY_MASK",
          imageMetadata: { referenceType: "MASK" },
        },
        {
          type: "image",
          source_type: "base64",
          mime_type: "image/png",
          data: "DATA_BLOCK_MASK",
          metadata: { imageMetadata: { referenceType: "mask" } },
        },
      ],
    });

    const contents = convertMessagesToGeminiContents([msg]);
    expect(contents[0].parts).toEqual([
      {
        inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" },
        imageMetadata: { referenceType: "BASE_IMAGE" },
      },
      {
        inlineData: { mimeType: "image/png", data: "LEGACY_MASK" },
        imageMetadata: { referenceType: "MASK" },
      },
      {
        inlineData: { mimeType: "image/png", data: "DATA_BLOCK_MASK" },
        imageMetadata: { referenceType: "MASK" },
      },
    ]);
  });

  test("preserves Interactions image thought summaries and ImageUrlCitation annotations", () => {
    const { message } = convertInteractionToAIMessage({
      id: "int-1",
      status: "completed",
      created: "2026-12-10T00:00:00Z",
      updated: "2026-12-10T00:00:01Z",
      steps: [
        {
          type: "thought",
          signature: "sig-img",
          summary: [
            { type: "text", text: "Sketching composition..." },
            {
              type: "image",
              mime_type: "image/png",
              data: "THOUGHT_IMG",
            },
          ],
        },
        {
          type: "model_output",
          content: [
            {
              type: "image",
              mime_type: "image/png",
              data: "FINAL_IMG",
              annotations: [
                {
                  type: "url_citation",
                  url: "https://example.com/ref",
                  title: "Reference",
                  image_url: "https://example.com/ref.png",
                },
              ],
            },
          ],
        },
      ],
    });

    expect(message.contentBlocks).toEqual([
      expect.objectContaining({
        type: "reasoning",
        reasoning: "Sketching composition...",
      }),
      expect.objectContaining({
        type: "reasoning",
        thoughtSignature: "sig-img",
        reasoningContentBlock: {
          type: "file",
          mimeType: "image/png",
          data: "THOUGHT_IMG",
        },
      }),
      expect.objectContaining({
        type: "file",
        mimeType: "image/png",
        data: "FINAL_IMG",
      }),
    ]);

    expect(message.response_metadata?.citationMetadata).toEqual({
      citationSources: [{ uri: "https://example.com/ref" }],
    });

    // Round-trip back into Interactions steps
    const roundTripped = convertMessagesToInteractionsInput([message]);
    expect(roundTripped).toEqual([
      {
        type: "thought",
        summary: [{ type: "text", text: "Sketching composition..." }],
      },
      {
        type: "thought",
        signature: "sig-img",
        summary: [
          { type: "image", mime_type: "image/png", data: "THOUGHT_IMG" },
        ],
      },
      {
        type: "model_output",
        content: [{ type: "image", mime_type: "image/png", data: "FINAL_IMG" }],
      },
    ]);
  });

  test("forwards audio, document, spreadsheet, and video processing metadata to Interactions content", () => {
    const msg = new HumanMessage({
      content: [
        {
          type: "audio",
          mimeType: "audio/mp3",
          data: "QVVESU8=",
          metadata: {
            audioMetadata: { startOffset: "5s", endOffset: "15s" },
          },
        },
        {
          type: "file",
          mimeType: "application/pdf",
          url: "gs://bucket/report.pdf",
          metadata: {
            mediaResolution: "MEDIA_RESOLUTION_HIGH",
            documentMetadata: {
              startPage: 1,
              endPage: 3,
              contentLayers: ["PAGE_IMAGE", "PAGE_TEXT"],
            },
          },
        },
        {
          type: "file",
          mimeType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          url: "gs://bucket/data.xlsx",
          metadata: {
            spreadsheetMetadata: {
              sheetIndex: 1,
              visibleCells: "A1:C10",
              contentLayers: ["DATA", "FORMULAS"],
            },
          },
        },
        {
          type: "video",
          mimeType: "video/mp4",
          url: "gs://bucket/clip.mp4",
          metadata: {
            videoMetadata: {
              startOffset: "0s",
              endOffset: "10s",
              fps: 2,
              contentLayers: ["FRAMES", "TRANSCRIPT"],
            },
          },
        },
        {
          type: "video",
          mimeType: "video/mp4",
          url: "gs://bucket/agentic.mp4",
          metadata: {
            mediaProcessing: "AGENTIC",
          },
        },
        {
          type: "video",
          mimeType: "video/mp4",
          url: "gs://bucket/auto-upper.mp4",
          metadata: {
            mediaProcessing: "AUTO",
          },
        },
        {
          type: "video",
          mimeType: "video/mp4",
          url: "gs://bucket/auto-lower.mp4",
          metadata: {
            mediaProcessing: "auto",
          },
        },
        {
          type: "video",
          mimeType: "video/mp4",
          url: "gs://bucket/default.mp4",
        },
      ],
      response_metadata: { output_version: "v1" },
    });

    const contents = convertMessagesToGeminiContents([msg]);
    const videoParts = contents[0].parts.slice(4);
    expect(videoParts[0]).toMatchObject({ mediaProcessing: "AGENTIC" });
    expect(videoParts[1]).toMatchObject({ mediaProcessing: "AUTO" });
    expect(videoParts[2]).toMatchObject({ mediaProcessing: "AUTO" });
    expect(videoParts[3]).not.toHaveProperty("mediaProcessing");

    const input = convertMessagesToInteractionsInput([msg]);
    expect(input).toEqual([
      {
        type: "user_input",
        content: [
          {
            type: "audio",
            mime_type: "audio/mp3",
            data: "QVVESU8=",
            processing: {
              type: "static",
              start_offset: "5s",
              end_offset: "15s",
            },
          },
          {
            type: "document",
            mime_type: "application/pdf",
            uri: "gs://bucket/report.pdf",
            resolution: "high",
            processing: {
              type: "static",
              page_options: {
                start_page: 1,
                end_page: 3,
                content_layers: ["page_image", "page_text"],
              },
            },
          },
          {
            type: "document",
            mime_type:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            uri: "gs://bucket/data.xlsx",
            processing: {
              type: "static",
              spreadsheet_options: {
                sheet_index: 1,
                visible_cells: "A1:C10",
                content_layers: ["data", "formulas"],
              },
            },
          },
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "gs://bucket/clip.mp4",
            processing: {
              type: "static",
              start_offset: "0s",
              end_offset: "10s",
              fps: 2,
              content_layers: ["frames", "transcript"],
            },
          },
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "gs://bucket/agentic.mp4",
            processing: "agentic",
          },
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "gs://bucket/auto-upper.mp4",
            processing: "auto",
          },
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "gs://bucket/auto-lower.mp4",
            processing: "auto",
          },
          {
            type: "video",
            mime_type: "video/mp4",
            uri: "gs://bucket/default.mp4",
          },
        ],
      },
    ]);
  });

  test("handles bash code_execution_call, array code_execution_result, and tool_search steps", () => {
    const { message } = convertInteractionToAIMessage({
      id: "int-section3",
      status: "completed",
      created: "2026-12-10T00:00:00Z",
      updated: "2026-12-10T00:00:01Z",
      steps: [
        {
          type: "tool_search_call",
          id: "ts-1",
          arguments: { query: "invoice" },
        },
        {
          type: "tool_search_result",
          call_id: "ts-1",
          result: [
            {
              type: "function",
              name: "lookup_invoice",
              description: "Lookup invoice",
            },
          ],
        },
        {
          type: "code_execution_call",
          id: "ce-1",
          arguments: { language: "bash", code: "echo hello" },
        },
        {
          type: "code_execution_result",
          call_id: "ce-1",
          is_error: false,
          result: [{ type: "text", text: "hello" }],
        },
      ],
    });

    expect(message.content).toEqual([
      expect.objectContaining({
        type: "executableCode",
        executableCode: { code: "echo hello", language: "BASH" },
      }),
      expect.objectContaining({
        type: "codeExecutionResult",
        codeExecutionResult: { output: "hello", outcome: "OUTCOME_OK" },
      }),
    ]);
    expect(message.response_metadata?.interaction).toMatchObject({
      id: "int-section3",
      status: "completed",
    });
    expect(message.response_metadata?.interactionSteps).toHaveLength(2);
    expect(
      (
        message.response_metadata?.interactionSteps as Array<{ type: string }>
      ).map((s) => s.type)
    ).toEqual(["tool_search_call", "tool_search_result"]);

    // Echoing bash executableCode back preserves language: "bash"
    const roundTripped = convertMessagesToInteractionsInput([message]);
    expect(roundTripped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "code_execution_call",
          arguments: { code: "echo hello", language: "bash" },
        }),
      ])
    );
  });

  test("strips LangChain type discriminator when round-tripping inlineData, fileData, and functionResponse parts", () => {
    const aiMsg = new AIMessage({
      content: [
        { type: "text", text: "Here is your track." },
        {
          type: "inlineData",
          inlineData: { mimeType: "audio/mpeg", data: "QVVESU8=" },
          thoughtSignature: "sig-audio",
        },
        {
          type: "fileData",
          fileData: { mimeType: "audio/wav", fileUri: "gs://bucket/track.wav" },
        },
        {
          type: "functionResponse",
          functionResponse: { name: "play", response: { ok: true } },
        },
      ],
    });

    const contents = convertMessagesToGeminiContents([aiMsg]);
    expect(contents).toEqual([
      {
        role: "model",
        parts: [
          { text: "Here is your track." },
          {
            inlineData: { mimeType: "audio/mpeg", data: "QVVESU8=" },
            thoughtSignature: "sig-audio",
          },
          {
            fileData: {
              mimeType: "audio/wav",
              fileUri: "gs://bucket/track.wav",
            },
          },
          {
            functionResponse: { name: "play", response: { ok: true } },
          },
        ],
      },
    ]);
    for (const part of contents?.[0]?.parts ?? []) {
      expect(part).not.toHaveProperty("type");
    }
  });
});
