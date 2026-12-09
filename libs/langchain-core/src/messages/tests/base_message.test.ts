import { test, describe, it, expect } from "vitest";
import { ChatPromptTemplate } from "../../prompts/chat.js";
import {
  HumanMessage,
  HumanMessageChunk,
  AIMessage,
  FunctionMessage,
  FunctionMessageChunk,
  ToolMessage,
  ToolMessageChunk,
  RemoveMessage,
  AIMessageChunk,
  coerceMessageLikeToMessage,
  SystemMessage,
  _mergeObj,
  _mergeDicts,
  DEFAULT_MERGE_IGNORE_KEYS,
  mergeContent,
} from "../index.js";
import type { MessageContent } from "../base.js";
import { load } from "../../load/index.js";
import { concat } from "../../utils/stream.js";
import { ToolCallChunk } from "../tool.js";
import type { RawInputToolCallChunk } from "../utils.js";

describe("BaseMessage.text", () => {
  it("treats a text block with no text value as empty, not the string 'undefined'", () => {
    const message = new SystemMessage({
      content: [{ type: "text" } as unknown as { type: "text"; text: string }],
    });
    expect(message.text).toBe("");
  });
});

describe("message type instanceof checks", () => {
  it("distinguishes FunctionMessage instances", () => {
    expect(new FunctionMessage({ content: "", name: "test" })).toBeInstanceOf(
      FunctionMessage
    );
    expect(new HumanMessage("")).not.toBeInstanceOf(FunctionMessage);
  });

  it("distinguishes FunctionMessageChunk instances", () => {
    expect(
      new FunctionMessageChunk({ content: "", name: "test" })
    ).toBeInstanceOf(FunctionMessageChunk);
    expect(new HumanMessageChunk("")).not.toBeInstanceOf(FunctionMessageChunk);
  });

  it("distinguishes ToolMessageChunk instances", () => {
    expect(
      new ToolMessageChunk({ content: "", tool_call_id: "test" })
    ).toBeInstanceOf(ToolMessageChunk);
    expect(new HumanMessageChunk("")).not.toBeInstanceOf(ToolMessageChunk);
  });
});

test("Test ChatPromptTemplate can format OpenAI content image messages", async () => {
  const message = new HumanMessage({
    content: [
      {
        type: "image_url",
        image_url: {
          url: `data:image/jpeg;base64,{image_string}`,
        },
      },
    ],
  });
  const prompt = ChatPromptTemplate.fromMessages([
    message,
    ["ai", "Will this format with multiple messages?: {yes_or_no}"],
  ]);
  const formatted = await prompt.invoke({
    image_string: "base_64_encoded_string",
    yes_or_no: "YES!",
  });
  expect(formatted.messages[0].content[0]).toEqual({
    type: "image_url",
    image_url: {
      url: "data:image/jpeg;base64,base_64_encoded_string",
    },
  });
  expect(formatted.messages[1].content).toEqual(
    "Will this format with multiple messages?: YES!"
  );
});

test("AIMessage v1 content does not duplicate existing tool call blocks", () => {
  const message = new AIMessage({
    content: [
      {
        type: "tool_call",
        id: "toolu_1",
        name: "calculator",
        args: { expression: "12345 + 67890" },
      },
    ],
    tool_calls: [
      {
        type: "tool_call",
        id: "toolu_1",
        name: "calculator",
        args: { expression: "12345 + 67890" },
      },
    ],
    response_metadata: { output_version: "v1" },
  });

  expect(message.contentBlocks).toEqual([
    {
      type: "tool_call",
      id: "toolu_1",
      name: "calculator",
      args: { expression: "12345 + 67890" },
    },
  ]);
  expect(message.tool_calls).toHaveLength(1);
});

test("Test ChatPromptTemplate can format OpenAI content image messages", async () => {
  const message = new HumanMessage({
    content: [
      {
        type: "image_url",
        image_url: {
          url: `data:image/jpeg;base64,{image_string}`,
        },
      },
    ],
  });
  const prompt = ChatPromptTemplate.fromMessages([
    message,
    ["ai", "Will this format with multiple messages?: {yes_or_no}"],
  ]);
  const formatted = await prompt.invoke({
    image_string: "base_64_encoded_string",
    yes_or_no: "YES!",
  });
  expect(formatted.messages[0].content[0]).toEqual({
    type: "image_url",
    image_url: {
      url: "data:image/jpeg;base64,base_64_encoded_string",
    },
  });
  expect(formatted.messages[1].content).toEqual(
    "Will this format with multiple messages?: YES!"
  );
});

test("Deserialisation and serialisation of additional_kwargs and tool_call_id", async () => {
  const config = {
    importMap: { messages: { AIMessage } },
    optionalImportEntrypoints: [],
    optionalImportsMap: {},
    secretsMap: {},
  };

  const message = new AIMessage({
    content: "",
    additional_kwargs: {
      tool_calls: [
        {
          id: "call_tXJNP1S6LHT5tLfaNHCbYCtH",
          type: "function" as const,
          function: {
            name: "Weather",
            arguments: '{\n  "location": "Prague"\n}',
          },
        },
      ],
    },
  });

  const deserialized: AIMessage = await load(JSON.stringify(message), config);
  expect(deserialized).toEqual(message);
});

test("Deserialisation and serialisation of tool_call_id", async () => {
  const config = {
    importMap: { messages: { ToolMessage } },
    optionalImportEntrypoints: [],
    optionalImportsMap: {},
    secretsMap: {},
  };

  const message = new ToolMessage({
    content: '{"value": 32}',
    tool_call_id: "call_tXJNP1S6LHT5tLfaNHCbYCtH",
  });

  const deserialized: ToolMessage = await load(JSON.stringify(message), config);
  expect(deserialized).toEqual(message);
});

test("mergeContent merges single block object with array second content", () => {
  const singleBlock = { type: "text", text: "Hello" };
  const second = [{ type: "text", text: " world" }];
  const result = mergeContent(singleBlock as unknown as MessageContent, second);
  expect(result).toEqual([
    { type: "text", text: "Hello" },
    { type: "text", text: " world" },
  ]);
});

test("mergeContent merges single block object with string second content", () => {
  const singleBlock = { type: "text", text: "Hello" };
  const result = mergeContent(
    singleBlock as unknown as MessageContent,
    " world"
  );
  expect(result).toEqual([
    { type: "text", text: "Hello" },
    { type: "text", text: " world" },
  ]);
});

test("_mergeLists merges blocks by numeric index", () => {
  const chunk1 = new AIMessageChunk({
    content: [
      {
        type: "reasoning",
        index: 0,
        reasoning: "**Expl",
      },
    ],
  });

  const chunk2 = new AIMessageChunk({
    content: [
      {
        type: "reasoning",
        index: 0,
        reasoning: "oring",
      },
    ],
  });

  const merged = chunk1.concat(chunk2);
  expect(Array.isArray(merged.content)).toBe(true);
  expect(merged.content).toEqual([
    {
      type: "reasoning",
      index: 0,
      reasoning: "**Exploring",
    },
  ]);
});

test("_mergeLists keeps different content block types separate when indices collide", () => {
  const chunk1 = new AIMessageChunk({
    content: [
      {
        type: "reasoning",
        index: 0,
        reasoning: "Thinking",
      },
    ],
  });

  const chunk2 = new AIMessageChunk({
    content: [
      {
        type: "text",
        index: 0,
        text: "Final answer",
      },
    ],
  });

  const merged = chunk1.concat(chunk2);
  expect(Array.isArray(merged.content)).toBe(true);
  expect(merged.content).toEqual([
    {
      type: "reasoning",
      index: 0,
      reasoning: "Thinking",
    },
    {
      type: "text",
      index: 0,
      text: "Final answer",
    },
  ]);
});

describe("_mergeLists with input_json_delta continuations", () => {
  test.each(["tool_use", "server_tool_use"])(
    "merges input_json_delta into a preceding %s block at the same index",
    (toolType) => {
      const start = new AIMessageChunk({
        content: [
          { type: toolType, index: 0, id: "toolu_1", name: "Title", input: "" },
        ],
      });
      const delta1 = new AIMessageChunk({
        content: [{ type: "input_json_delta", index: 0, input: '{"title":' }],
      });
      const delta2 = new AIMessageChunk({
        content: [{ type: "input_json_delta", index: 0, input: '"Truck 42"}' }],
      });

      const merged = start.concat(delta1).concat(delta2);
      expect(merged.content).toEqual([
        {
          type: toolType,
          index: 0,
          id: "toolu_1",
          name: "Title",
          input: '{"title":"Truck 42"}',
        },
      ]);
    }
  );

  test("merges input_json_delta into the tool block with the matching index only", () => {
    const merged = new AIMessageChunk({
      content: [
        { type: "text", index: 0, text: "Let me check." },
        { type: "tool_use", index: 1, id: "toolu_1", name: "Title", input: "" },
      ],
    }).concat(
      new AIMessageChunk({
        content: [{ type: "input_json_delta", index: 1, input: '{"a":1}' }],
      })
    );

    expect(merged.content).toEqual([
      { type: "text", index: 0, text: "Let me check." },
      {
        type: "tool_use",
        index: 1,
        id: "toolu_1",
        name: "Title",
        input: '{"a":1}',
      },
    ]);
  });

  test("does not merge input_json_delta into a non-tool block at the same index", () => {
    const merged = new AIMessageChunk({
      content: [{ type: "text", index: 0, text: "Hello" }],
    }).concat(
      new AIMessageChunk({
        content: [{ type: "input_json_delta", index: 0, input: '{"a":1}' }],
      })
    );

    expect(merged.content).toEqual([
      { type: "text", index: 0, text: "Hello" },
      { type: "input_json_delta", index: 0, input: '{"a":1}' },
    ]);
  });

  test("does not merge input_json_delta into an mcp_tool_use block", () => {
    const merged = new AIMessageChunk({
      content: [
        { type: "mcp_tool_use", index: 0, id: "mcptoolu_1", name: "search" },
      ],
    }).concat(
      new AIMessageChunk({
        content: [{ type: "input_json_delta", index: 0, input: '{"a":1}' }],
      })
    );

    expect(merged.content).toEqual([
      { type: "mcp_tool_use", index: 0, id: "mcptoolu_1", name: "search" },
      { type: "input_json_delta", index: 0, input: '{"a":1}' },
    ]);
  });
});

test("_mergeLists merges blocks by string index", () => {
  const chunk1 = new AIMessageChunk({
    content: [
      {
        type: "reasoning",
        index: "lc_rs_305f30",
        reasoning: "**Expl",
      },
    ],
  });

  const chunk2 = new AIMessageChunk({
    content: [
      {
        type: "reasoning",
        index: "lc_rs_305f30",
        reasoning: "oring",
      },
    ],
  });

  const merged = chunk1.concat(chunk2);
  expect(Array.isArray(merged.content)).toBe(true);
  expect(merged.content).toEqual([
    {
      type: "reasoning",
      index: "lc_rs_305f30",
      reasoning: "**Exploring",
    },
  ]);
});

test("_mergeLists merges blocks by id when index is missing", () => {
  // Providers like Anthropic via OpenAI-compat API don't include `index`
  // on streaming tool call deltas. _mergeLists should fall back to id-based
  // merging so chunks collapse instead of accumulating individually.
  const chunk1 = new AIMessageChunk({
    content: "",
    tool_call_chunks: [
      {
        name: "create_item",
        args: "",
        id: "tooluse_abc123",
        type: "tool_call_chunk",
      },
    ],
  });

  const chunk2 = new AIMessageChunk({
    content: "",
    tool_call_chunks: [
      {
        name: undefined,
        args: '{"boa',
        id: "tooluse_abc123",
        type: "tool_call_chunk",
      },
    ],
  });

  const chunk3 = new AIMessageChunk({
    content: "",
    tool_call_chunks: [
      {
        name: undefined,
        args: 'rdId":',
        id: "tooluse_abc123",
        type: "tool_call_chunk",
      },
    ],
  });

  const merged = chunk1.concat(chunk2).concat(chunk3);

  // Should merge into a single tool_call_chunk, not accumulate 3 separate entries
  expect(merged.tool_call_chunks).toHaveLength(1);
  expect(merged.tool_call_chunks![0].id).toBe("tooluse_abc123");
  expect(merged.tool_call_chunks![0].name).toBe("create_item");
  expect(merged.tool_call_chunks![0].args).toBe('{"boardId":');
});

test("_mergeLists keeps separate entries for different ids when index is missing", () => {
  const chunk1 = new AIMessageChunk({
    content: "",
    tool_call_chunks: [
      {
        name: "tool_a",
        args: '{"x": 1}',
        id: "call_aaa",
        type: "tool_call_chunk",
      },
    ],
  });

  const chunk2 = new AIMessageChunk({
    content: "",
    tool_call_chunks: [
      {
        name: "tool_b",
        args: '{"y": 2}',
        id: "call_bbb",
        type: "tool_call_chunk",
      },
    ],
  });

  const merged = chunk1.concat(chunk2);

  // Different ids should NOT be merged together
  expect(merged.tool_call_chunks).toHaveLength(2);
  expect(merged.tool_call_chunks![0].id).toBe("call_aaa");
  expect(merged.tool_call_chunks![1].id).toBe("call_bbb");
});

describe("AIMessageChunk concat when a tool call index is reused", () => {
  // Each inner array is one streamed delta, concatenated left to right.
  function stream(deltas: unknown[][]): AIMessageChunk {
    return deltas
      .map(
        (tool_call_chunks) =>
          new AIMessageChunk({
            content: "",
            tool_call_chunks: tool_call_chunks as ToolCallChunk[],
          })
      )
      .reduce((acc, chunk) => acc.concat(chunk));
  }

  const start = (id: string, index: number, name = "get_weather") => ({
    type: "tool_call_chunk",
    index,
    id,
    name,
    args: "",
  });
  const args = (index: number, value: string, extra = {}) => ({
    type: "tool_call_chunk",
    index,
    args: value,
    ...extra,
  });

  it("keeps two calls that reuse index 0 apart", () => {
    const merged = stream([
      [start("call_A", 0)],
      [args(0, '{"city":"Paris"}')],
      [start("call_B", 0)],
      [args(0, '{"city":"Rome"}')],
    ]);

    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls).toEqual([
      {
        type: "tool_call",
        id: "call_A",
        name: "get_weather",
        args: { city: "Paris" },
      },
      {
        type: "tool_call",
        id: "call_B",
        name: "get_weather",
        args: { city: "Rome" },
      },
    ]);
  });

  it("routes id-less deltas split across several chunks to the latest call", () => {
    const merged = stream([
      [start("call_A", 0)],
      [args(0, '{"city":')],
      [args(0, '"Paris"}')],
      [start("call_B", 0)],
      [args(0, '{"city":')],
      [args(0, '"Rome"}')],
    ]);

    expect(merged.tool_call_chunks).toHaveLength(2);
    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.args])).toEqual([
      ["call_A", { city: "Paris" }],
      ["call_B", { city: "Rome" }],
    ]);
  });

  it("keeps calls apart when every delta repeats its id and name", () => {
    const merged = stream([
      [start("call_A", 0)],
      [args(0, '{"city":"Paris"}', { id: "call_A", name: "get_weather" })],
      [start("call_B", 0, "get_time")],
      [args(0, '{"tz":"UTC"}', { id: "call_B", name: "get_time" })],
    ]);

    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.name, c.args])).toEqual([
      ["call_A", "get_weather", { city: "Paris" }],
      ["call_B", "get_time", { tz: "UTC" }],
    ]);
  });

  it("does not duplicate a name repeated on id-less continuation deltas", () => {
    const merged = stream([
      [start("call_A", 0)],
      [args(0, '{"city":"Paris"}', { name: "get_weather" })],
      [start("call_B", 0)],
      [args(0, '{"city":"Rome"}', { name: "get_weather" })],
    ]);

    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.name, c.args])).toEqual([
      ["call_A", "get_weather", { city: "Paris" }],
      ["call_B", "get_weather", { city: "Rome" }],
    ]);
  });

  it("sends a delta that repeats an earlier call's id back to that call", () => {
    const merged = stream([
      [start("call_A", 0)],
      [start("call_B", 0)],
      [args(0, '{"city":"Paris"}', { id: "call_A" })],
      [args(0, '{"city":"Rome"}', { id: "call_B" })],
    ]);

    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.args])).toEqual([
      ["call_A", { city: "Paris" }],
      ["call_B", { city: "Rome" }],
    ]);
  });

  it("keeps merging continuation deltas into a single call with an empty-string, null or absent id", () => {
    const variants: Record<string, Record<string, unknown>> = {
      "empty-string id": { id: "" },
      "null id": { id: null },
      "absent id": {},
    };
    for (const [label, extra] of Object.entries(variants)) {
      const merged = stream([
        [start("call_A", 0)],
        [args(0, '{"city":', extra)],
        [args(0, '"Paris"}', extra)],
      ]);

      expect(merged.tool_call_chunks, label).toHaveLength(1);
      expect(merged.invalid_tool_calls, label).toEqual([]);
      expect(merged.tool_calls, label).toEqual([
        {
          type: "tool_call",
          id: "call_A",
          name: "get_weather",
          args: { city: "Paris" },
        },
      ]);
    }
  });

  it("sends empty-string id deltas to the latest call after an index is reused", () => {
    const merged = stream([
      [start("call_A", 0)],
      [args(0, '{"city":"Paris"}', { id: "" })],
      [start("call_B", 0)],
      [args(0, '{"city":"Rome"}', { id: "" })],
    ]);

    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.args])).toEqual([
      ["call_A", { city: "Paris" }],
      ["call_B", { city: "Rome" }],
    ]);
  });

  it("still merges interleaved parallel calls on distinct indexes", () => {
    const merged = stream([
      [start("call_A", 0), start("call_B", 1)],
      [args(0, '{"city":'), args(1, '{"city":')],
      [args(1, '"Rome"}')],
      [args(0, '"Paris"}')],
    ]);

    expect(merged.tool_call_chunks).toHaveLength(2);
    expect(merged.invalid_tool_calls).toEqual([]);
    expect(merged.tool_calls?.map((c) => [c.id, c.args])).toEqual([
      ["call_A", { city: "Paris" }],
      ["call_B", { city: "Rome" }],
    ]);
  });

  it("keeps content blocks that reuse an index apart and merges id-less deltas into the latest", () => {
    const left = new AIMessageChunk({
      content: [
        { type: "tool_use", index: 0, id: "toolu_A", name: "f", input: "" },
        { type: "tool_use", index: 0, id: "toolu_B", name: "f", input: "" },
      ],
    });
    const right = new AIMessageChunk({
      content: [{ type: "tool_use", index: 0, input: '{"x":1}' }],
    });

    expect(left.concat(right).content).toEqual([
      { type: "tool_use", index: 0, id: "toolu_A", name: "f", input: "" },
      {
        type: "tool_use",
        index: 0,
        id: "toolu_B",
        name: "f",
        input: '{"x":1}',
      },
    ]);
  });
});

test("Deserialisation and serialisation of messages with ID", async () => {
  const config = {
    importMap: { messages: { AIMessage } },
    optionalImportEntrypoints: [],
    optionalImportsMap: {},
    secretsMap: {},
  };

  const messageId = "uuid-1234";

  const message = new AIMessage({
    content: "The sky is blue because...",
    id: messageId,
  });

  const deserialized: AIMessage = await load(JSON.stringify(message), config);
  expect(deserialized).toEqual(message);
  expect(deserialized.id).toBe(messageId);
});

test("Can concat artifact (string) of ToolMessageChunk", () => {
  const rawOutputOne = "Hello";
  const rawOutputTwo = " world";
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
    artifact: rawOutputOne,
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
    artifact: rawOutputTwo,
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toBe(`${rawOutputOne}${rawOutputTwo}`);
});

test("Can concat artifact (array) of ToolMessageChunk", () => {
  const rawOutputOne = ["Hello", " world"];
  const rawOutputTwo = ["!!"];
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
    artifact: rawOutputOne,
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
    artifact: rawOutputTwo,
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toEqual(["Hello", " world", "!!"]);
});

test("Can concat artifact (object) of ToolMessageChunk", () => {
  const rawOutputOne = {
    foo: "bar",
  };
  const rawOutputTwo = {
    bar: "baz",
  };
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
    artifact: rawOutputOne,
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
    artifact: rawOutputTwo,
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toEqual({
    foo: "bar",
    bar: "baz",
  });
});

test("Can concat ToolMessageChunk when both artifacts are undefined", () => {
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toBeUndefined();
  expect(concated.content).toBe("Hello world");
});

test("Can concat ToolMessageChunk when only first artifact is undefined", () => {
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
    artifact: { data: "test" },
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toEqual({ data: "test" });
});

test("Can concat ToolMessageChunk when only second artifact is undefined", () => {
  const chunk1 = new ToolMessageChunk({
    content: "Hello",
    tool_call_id: "1",
    artifact: "some-artifact",
  });
  const chunk2 = new ToolMessageChunk({
    content: " world",
    tool_call_id: "1",
  });

  const concated = chunk1.concat(chunk2);
  expect(concated.artifact).toBe("some-artifact");
});

describe("Complex AIMessageChunk concat", () => {
  it("concatenates content arrays of strings", () => {
    expect(
      new AIMessageChunk({
        content: [{ type: "text", text: "I am" }],
        id: "ai4",
      }).concat(
        new AIMessageChunk({ content: [{ type: "text", text: " indeed." }] })
      )
    ).toEqual(
      new AIMessageChunk({
        id: "ai4",
        content: [
          { type: "text", text: "I am" },
          { type: "text", text: " indeed." },
        ],
      })
    );
  });

  it("concatenates mixed content arrays", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
      }).concat(
        new AIMessageChunk({ content: [{ type: "text", text: " indeed." }] })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [
          { index: 0, type: "text", text: "I am" },
          { type: "text", text: " indeed." },
        ],
      })
    );
  });

  it("merges content arrays with same index", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
      }).concat(
        new AIMessageChunk({
          content: [{ index: 0, type: "text", text: " indeed." }],
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am indeed." }],
      })
    );
  });

  it("does not merge when one chunk is missing an index", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
      }).concat(
        new AIMessageChunk({ content: [{ type: "text", text: " indeed." }] })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [
          { index: 0, type: "text", text: "I am" },
          { type: "text", text: " indeed." },
        ],
      })
    );
  });

  it("does not create a holey array when there's a gap between indexes", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
      }).concat(
        new AIMessageChunk({
          content: [{ index: 2, type: "text", text: " indeed." }],
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [
          { index: 0, type: "text", text: "I am" },
          { index: 2, type: "text", text: " indeed." },
        ],
      })
    );
  });

  it("does not merge content arrays with separate indexes", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
      }).concat(
        new AIMessageChunk({
          content: [{ index: 1, type: "text", text: " indeed." }],
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [
          { index: 0, type: "text", text: "I am" },
          { index: 1, type: "text", text: " indeed." },
        ],
      })
    );
  });

  it("merges content arrays with same index and type", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, text: "I am", type: "text_block" }],
      }).concat(
        new AIMessageChunk({
          content: [{ index: 0, text: " indeed.", type: "text_block" }],
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [{ index: 0, text: "I am indeed.", type: "text_block" }],
      })
    );
  });

  it("merges content arrays with same index and different types without updating type", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, text: "I am", type: "text_block" }],
      }).concat(
        new AIMessageChunk({
          content: [{ index: 0, text: " indeed.", type: "text_block_delta" }],
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [{ index: 0, text: "I am indeed.", type: "text_block" }],
      })
    );
  });

  it("concatenates empty string content and merges other fields", () => {
    expect(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
        response_metadata: { usage: { prompt_tokens: 5 } },
      }).concat(
        new AIMessageChunk({
          content: [{ type: "text", text: "" }],
          response_metadata: { usage: { prompt_tokens: 3 }, extra: "value" },
        })
      )
    ).toEqual(
      new AIMessageChunk({
        content: [{ index: 0, type: "text", text: "I am" }],
        response_metadata: { usage: { prompt_tokens: 8 }, extra: "value" },
      })
    );
  });

  it("preserves full tool_calls when concatenating chunks", () => {
    const chunk1 = new AIMessageChunk({ content: "" });
    const chunk2 = new AIMessageChunk({
      content: "",
      tool_calls: [
        {
          type: "tool_call",
          id: "call_0",
          name: "get_weather",
          args: { location: "SF" },
        },
        {
          type: "tool_call",
          id: "call_1",
          name: "web_search",
          args: { query: "news" },
        },
      ],
    });
    const result = chunk1.concat(chunk2);
    expect(result.tool_calls).toHaveLength(2);
    expect(result.tool_calls?.[0]).toMatchObject({
      id: "call_0",
      name: "get_weather",
      args: { location: "SF" },
    });
    expect(result.tool_calls?.[1]).toMatchObject({
      id: "call_1",
      name: "web_search",
      args: { query: "news" },
    });
  });

  it("concatenates partial json tool call chunks", () => {
    const chunks: ToolCallChunk[] = [
      {
        name: undefined,
        args: '{"issueKey": "',
        id: "0",
        type: "tool_call_chunk",
      },
      {
        name: "",
        args: "INFO-",
        id: "0",
        type: "tool_call_chunk",
      },
      {
        name: "",
        args: '10001", "fields": ["summary"]', // missing closing curly
        id: "0",
        type: "tool_call_chunk",
      },
    ];

    const result = new AIMessageChunk({
      content: "",
      tool_call_chunks: chunks,
    });

    expect(result.tool_calls?.length).toBe(1);
    expect(result.invalid_tool_calls?.length).toBe(0);
    expect(result.tool_calls).toEqual([
      {
        name: "",
        args: {
          issueKey: "INFO-10001",
          fields: ["summary"],
        },
        id: "0",
        type: "tool_call",
      },
    ]);
  });

  it("concatenates partial json tool call chunks with malformed args", () => {
    const chunks: ToolCallChunk[] = [
      {
        name: "",
        args: 'h{"issueKey": "',
        id: "0",
        type: "tool_call_chunk",
      },
      {
        name: "",
        args: "INFO-",
        id: "0",
        type: "tool_call_chunk",
      },
    ];

    const result = new AIMessageChunk({
      content: "",
      tool_call_chunks: chunks,
    });

    expect(result.tool_calls?.length).toBe(0);
    expect(result.invalid_tool_calls?.length).toBe(1);
    expect(result.invalid_tool_calls).toEqual([
      {
        name: "",
        args: 'h{"issueKey": "INFO-',
        id: "0",
        error: "Malformed args.",
        type: "invalid_tool_call",
      },
    ]);
  });

  it("concatenates tool call chunks with no args", () => {
    const chunks: ToolCallChunk[] = [
      {
        id: "0",
        name: "foo",
        type: "tool_call_chunk",
      },
    ];
    const result = new AIMessageChunk({
      content: "",
      tool_call_chunks: chunks,
    });

    expect(result.tool_calls?.length).toBe(1);
    expect(result.invalid_tool_calls?.length).toBe(0);
    expect(result.tool_calls).toEqual([
      {
        id: "0",
        name: "foo",
        args: {},
        type: "tool_call",
      },
    ]);
  });

  it("concatenates tool call chunks with empty string args", () => {
    const chunks: ToolCallChunk[] = [
      {
        id: "0",
        name: "foo",
        type: "tool_call_chunk",
        args: "",
      },
    ];

    const result = new AIMessageChunk({
      content: "",
      tool_call_chunks: chunks,
    });
    expect(result.tool_calls?.length).toBe(1);
    expect(result.invalid_tool_calls?.length).toBe(0);
    expect(result.tool_calls).toEqual([
      {
        id: "0",
        name: "foo",
        args: {},
        type: "tool_call",
      },
    ]);
  });

  it("concatenates tool call chunks without IDs", () => {
    const chunks = [
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            name: "get_weather",
            args: "",
            id: "call_q6ZzjkLjKNYb4DizyMOaqpfW",
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: '{"',
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: "location",
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: '":"',
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: "San",
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: " Francisco",
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            args: '"}',
            index: 0,
            type: "tool_call_chunk",
          },
        ],
      }),
    ];
    let finalChunk = new AIMessageChunk("");
    for (const chunk of chunks) {
      finalChunk = finalChunk.concat(chunk);
    }
    expect(finalChunk.tool_calls).toHaveLength(1);
    expect(finalChunk.tool_calls).toEqual([
      {
        type: "tool_call",
        name: "get_weather",
        args: {
          location: "San Francisco",
        },
        id: "call_q6ZzjkLjKNYb4DizyMOaqpfW",
      },
    ]);
  });

  it("preserves raw text input for custom tool call chunks", () => {
    const rawInputStart: RawInputToolCallChunk = {
      type: "tool_call_chunk",
      name: "execute_code",
      args: "",
      id: "call_custom",
      index: 0,
      isCustomTool: true,
    };
    const chunks = [
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [rawInputStart],
      }),
      new AIMessageChunk({
        id: "chatcmpl-x",
        content: "",
        tool_call_chunks: [
          {
            type: "tool_call_chunk",
            args: "console.log('custom tool streaming repro')",
            index: 0,
          },
        ],
      }),
    ];

    let finalChunk = new AIMessageChunk("");
    for (const chunk of chunks) {
      finalChunk = finalChunk.concat(chunk);
    }

    expect(finalChunk.invalid_tool_calls).toEqual([]);
    expect(finalChunk.tool_calls).toEqual([
      {
        type: "tool_call",
        name: "execute_code",
        args: {
          input: "console.log('custom tool streaming repro')",
        },
        id: "call_custom",
      },
    ]);
  });

  it("preserves leading and trailing whitespace in custom tool call input", () => {
    const rawInputChunk: RawInputToolCallChunk = {
      type: "tool_call_chunk",
      name: "execute_code",
      args: "  console.log('x')  ",
      id: "call_custom",
      index: 0,
      isCustomTool: true,
    };
    const chunk = new AIMessageChunk({
      content: "",
      tool_call_chunks: [rawInputChunk],
    });

    expect(chunk.invalid_tool_calls).toEqual([]);
    expect(chunk.tool_calls).toEqual([
      {
        type: "tool_call",
        name: "execute_code",
        args: { input: "  console.log('x')  " },
        id: "call_custom",
      },
    ]);
  });

  it("Should correctly preserve index when concatenating multiple tool calls in additional_kwargs", () => {
    // Reproducer for issue #9774 - index was being summed instead of preserved
    type CustomToolCall = {
      index: number;
      id?: string;
      fn: { name?: string; args: string };
    };
    const chunks: Array<{ tool_calls: CustomToolCall[] }> = [
      // add tool call
      {
        tool_calls: [{ index: 0, id: "0", fn: { name: "add", args: "" } }],
      },
      { tool_calls: [{ index: 0, fn: { args: '{"a": 2,' } }] },
      { tool_calls: [{ index: 0, fn: { args: ' "b": 3}' } }] },
      // multiply tool call
      {
        tool_calls: [{ index: 1, id: "1", fn: { name: "mul", args: "" } }],
      },
      { tool_calls: [{ index: 1, fn: { args: '{"a": 2,' } }] },
      { tool_calls: [{ index: 1, fn: { args: ' "b": 3}' } }] },
    ];

    const stream = chunks.map(
      (chunk) =>
        new AIMessageChunk({
          content: "",
          additional_kwargs: chunk as unknown as Record<string, unknown>,
        })
    );

    let merged: AIMessageChunk | undefined;
    for (const chunk of stream) {
      merged = merged ? merged.concat(chunk) : chunk;
    }

    // The indices should be preserved, not summed
    const toolCalls = (
      merged?.additional_kwargs as unknown as { tool_calls: CustomToolCall[] }
    ).tool_calls;
    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].index).toBe(0);
    expect(toolCalls[0].id).toBe("0");
    expect(toolCalls[0].fn.name).toBe("add");
    expect(toolCalls[0].fn.args).toBe('{"a": 2, "b": 3}');
    expect(toolCalls[1].index).toBe(1);
    expect(toolCalls[1].id).toBe("1");
    expect(toolCalls[1].fn.name).toBe("mul");
    expect(toolCalls[1].fn.args).toBe('{"a": 2, "b": 3}');
  });
});

describe("Message like coercion", () => {
  it("Should convert OpenAI format messages", async () => {
    const messages = [
      {
        id: "foobar",
        role: "system",
        content: "6",
      },
      { role: "developer", content: "6.1" },
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: "7.1" } }],
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "8.1" }],
        tool_calls: [
          {
            id: "8.5",
            function: {
              name: "8.4",
              arguments: JSON.stringify({ "8.2": "8.3" }),
            },
            type: "function",
          },
        ],
      },
      {
        role: "tool",
        content: "10.2",
        tool_call_id: "10.2",
      },
      {
        role: "remove",
        id: "1234",
        content: "",
      },
    ].map(coerceMessageLikeToMessage);
    expect(messages).toEqual([
      new SystemMessage({
        id: "foobar",
        content: "6",
        additional_kwargs: {},
      }),
      new SystemMessage({
        content: "6.1",
        additional_kwargs: {
          __openai_role__: "developer",
        },
      }),
      new HumanMessage({
        content: [{ type: "image_url", image_url: { url: "7.1" } }],
      }),
      new AIMessage({
        content: [{ type: "text", text: "8.1" }],
        tool_calls: [
          {
            id: "8.5",
            name: "8.4",
            args: { "8.2": "8.3" },
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        name: undefined,
        content: "10.2",
        tool_call_id: "10.2",
      }),
      new RemoveMessage({
        id: "1234",
      }),
    ]);
  });
  it("should convert serialized messages", async () => {
    const originalMessages = [
      new SystemMessage({
        id: "foobar",
        content: "6",
        additional_kwargs: {},
      }),
      new SystemMessage({
        content: "6.1",
        additional_kwargs: {
          __openai_role__: "developer",
        },
      }),
      new HumanMessage({
        content: [{ type: "image_url", image_url: { url: "7.1" } }],
      }),
      new AIMessage({
        content: [{ type: "text", text: "8.1" }],
        tool_calls: [
          {
            id: "8.5",
            name: "8.4",
            args: { "8.2": "8.3" },
            type: "tool_call",
          },
        ],
      }),
      new ToolMessage({
        name: undefined,
        content: "10.2",
        tool_call_id: "10.2",
      }),
    ];
    const serialized = JSON.parse(JSON.stringify(originalMessages));
    const deserialized = serialized.map(coerceMessageLikeToMessage);
    expect(deserialized).toEqual(originalMessages);
  });
});

describe("usage_metadata serialized", () => {
  test("usage_metadata is serialized when included in constructor", async () => {
    const aiMsg = new AIMessage({
      content: "hello",
      usage_metadata: {
        input_tokens: 1,
        output_tokens: 1,
        total_tokens: 2,
      },
    });
    const jsonAIMessage = JSON.stringify(aiMsg);
    expect(jsonAIMessage).toContain("usage_metadata");
    expect(jsonAIMessage).toContain("input_tokens");
    expect(jsonAIMessage).toContain("output_tokens");
    expect(jsonAIMessage).toContain("total_tokens");
  });

  test("usage_metadata is serialized when included in constructor", async () => {
    const aiMsg = new AIMessageChunk({
      content: "hello",
      usage_metadata: {
        input_tokens: 1,
        output_tokens: 1,
        total_tokens: 2,
      },
    });
    const jsonAIMessage = JSON.stringify(aiMsg);
    expect(jsonAIMessage).toContain("usage_metadata");
    expect(jsonAIMessage).toContain("input_tokens");
    expect(jsonAIMessage).toContain("output_tokens");
    expect(jsonAIMessage).toContain("total_tokens");
  });

  test("usage_metadata is serialized even when not included in constructor", async () => {
    const aiMsg = new AIMessageChunk("hello");

    const concatenatedAIMessageChunk = concat(
      aiMsg,
      new AIMessageChunk({
        content: "",
        usage_metadata: {
          input_tokens: 1,
          output_tokens: 1,
          total_tokens: 2,
        },
      })
    );
    const jsonConcatenatedAIMessageChunk = JSON.stringify(
      concatenatedAIMessageChunk
    );
    expect(jsonConcatenatedAIMessageChunk).toContain("usage_metadata");
    expect(jsonConcatenatedAIMessageChunk).toContain("input_tokens");
    expect(jsonConcatenatedAIMessageChunk).toContain("output_tokens");
    expect(jsonConcatenatedAIMessageChunk).toContain("total_tokens");
  });

  test("AIMessage usage_metadata survives serialization round-trip", async () => {
    const config = {
      importMap: { messages: { AIMessage } },
      optionalImportEntrypoints: [],
      optionalImportsMap: {},
      secretsMap: {},
    };

    const message = new AIMessage({
      content: "Hello",
      usage_metadata: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
      },
    });

    const deserialized: AIMessage = await load(JSON.stringify(message), config);
    expect(deserialized.usage_metadata).toEqual({
      input_tokens: 100,
      output_tokens: 50,
      total_tokens: 150,
    });
  });

  test("AIMessageChunk usage_metadata survives serialization round-trip", async () => {
    const config = {
      importMap: { messages: { AIMessageChunk } },
      optionalImportEntrypoints: [],
      optionalImportsMap: {},
      secretsMap: {},
    };

    const message = new AIMessageChunk({
      content: "Hello",
      usage_metadata: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
      },
    });

    const deserialized: AIMessageChunk = await load(
      JSON.stringify(message),
      config
    );
    expect(deserialized.usage_metadata).toEqual({
      input_tokens: 100,
      output_tokens: 50,
      total_tokens: 150,
    });
  });
});

describe("toFormattedString", () => {
  describe("BaseMessage (HumanMessage)", () => {
    it("formats a simple string message", () => {
      const message = new HumanMessage("Hello, world!");
      const output = message.toFormattedString();
      expect(output).toContain("Human Message");
      expect(output).toContain("Hello, world!");
      expect(output).toMatch(/={30,}/); // Check for separator line
    });

    it("formats a message with empty content", () => {
      const message = new HumanMessage("");
      const output = message.toFormattedString();
      expect(output).toContain("Human Message");
      expect(output).not.toContain("\n\n"); // No blank line before content
    });

    it("formats a message with whitespace-only content", () => {
      const message = new HumanMessage("   ");
      const output = message.toFormattedString();
      expect(output).toContain("Human Message");
      // Whitespace-only content should be treated as empty
      expect(output.split("\n").length).toBe(1);
    });
  });

  describe("AIMessage", () => {
    it("formats an AI message without tool calls", () => {
      const message = new AIMessage("I can help with that!");
      const output = message.toFormattedString();
      expect(output).toContain("Ai Message");
      expect(output).toContain("I can help with that!");
    });

    it("formats an AI message with tool calls", () => {
      const message = new AIMessage({
        content: "Let me check the weather",
        tool_calls: [
          {
            id: "call_123",
            name: "get_weather",
            args: { location: "San Francisco", unit: "celsius" },
            type: "tool_call",
          },
        ],
      });
      const output = message.toFormattedString();
      expect(output).toContain("Ai Message");
      expect(output).toContain("Tool Calls:");
      expect(output).toContain("get_weather (call_123)");
      expect(output).toContain("Call ID: call_123");
      expect(output).toContain("Args:");
      expect(output).toContain("location: San Francisco");
      expect(output).toContain("unit: celsius");
    });

    it("formats an AI message with nested objects in tool call args", () => {
      const message = new AIMessage({
        content: "Here is the result.",
        tool_calls: [
          {
            id: "call_123",
            name: "someTool",
            args: { stringArg: "someFile", objectArg: { key: "someValue" } },
            type: "tool_call",
          },
        ],
      });

      const output = message.toFormattedString();
      expect(output).toContain("Ai Message");
      expect(output).toContain("Tool Calls:");
      expect(output).toContain("someTool (call_123)");
      expect(output).toContain("stringArg: someFile");

      // This should show the object, not [object Object]
      expect(output).toContain('"key":"someValue"');
      expect(output).not.toContain("[object Object]");
    });

    it("formats an AI message with multiple tool calls", () => {
      const message = new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "call_1",
            name: "search",
            args: { query: "test" },
            type: "tool_call",
          },
          {
            id: "call_2",
            name: "calculator",
            args: { expression: "2+2" },
            type: "tool_call",
          },
        ],
      });
      const output = message.toFormattedString();
      expect(output).toContain("search (call_1)");
      expect(output).toContain("calculator (call_2)");
    });

    it("formats an AI message with empty tool calls array", () => {
      const message = new AIMessage({
        content: "Just a message",
        tool_calls: [],
      });
      const output = message.toFormattedString();
      expect(output).toContain("Ai Message");
      expect(output).not.toContain("Tool Calls:");
      expect(output).toContain("Just a message");
    });
  });

  describe("ToolMessage", () => {
    it("formats a tool message with name", () => {
      const message = new ToolMessage({
        content: '{"temperature": 72}',
        tool_call_id: "call_123",
        name: "get_weather",
      });
      const output = message.toFormattedString();
      expect(output).toContain("Tool Message");
      expect(output).toContain("Name: get_weather");
      expect(output).toContain('{"temperature": 72}');
    });

    it("formats a tool message without name", () => {
      const message = new ToolMessage({
        content: "Success",
        tool_call_id: "call_456",
      });
      const output = message.toFormattedString();
      expect(output).toContain("Tool Message");
      expect(output).not.toContain("Name:");
      expect(output).toContain("Success");
    });
  });

  describe("SystemMessage", () => {
    it("formats a system message", () => {
      const message = new SystemMessage("You are a helpful assistant.");
      const output = message.toFormattedString();
      expect(output).toContain("System Message");
      expect(output).toContain("You are a helpful assistant.");
    });
  });

  describe("Message formatting consistency", () => {
    it("maintains consistent separator length for different message types", () => {
      const human = new HumanMessage("Hi");
      const ai = new AIMessage("Hello");
      const system = new SystemMessage("System");

      const humanOutput = human.toFormattedString();
      const aiOutput = ai.toFormattedString();
      const systemOutput = system.toFormattedString();

      const humanSep = humanOutput.split("\n")[0];
      const aiSep = aiOutput.split("\n")[0];
      const systemSep = systemOutput.split("\n")[0];

      expect(humanSep.length).toBe(80);
      expect(aiSep.length).toBe(80);
      expect(systemSep.length).toBe(80);
    });

    it("adds blank line before content when details are present", () => {
      const messageWithDetails = new AIMessage({
        content: "Response",
        tool_calls: [
          {
            id: "call_1",
            name: "tool",
            args: {},
            type: "tool_call",
          },
        ],
      });
      const output = messageWithDetails.toFormattedString();
      const lines = output.split("\n");
      // Should have: title, Tool Calls:, tool info, blank line, content
      expect(lines).toContain("");
    });
  });
});

describe("_mergeObj", () => {
  it("returns undefined when both values are undefined", () => {
    expect(_mergeObj(undefined, undefined)).toBeUndefined();
  });

  it("returns right value when left is undefined", () => {
    expect(_mergeObj(undefined, "hello")).toBe("hello");
    expect(_mergeObj(undefined, { foo: "bar" })).toEqual({ foo: "bar" });
    expect(_mergeObj(undefined, [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("returns left value when right is undefined", () => {
    expect(_mergeObj("hello", undefined)).toBe("hello");
    expect(_mergeObj({ foo: "bar" }, undefined)).toEqual({ foo: "bar" });
    expect(_mergeObj([1, 2, 3], undefined)).toEqual([1, 2, 3]);
  });

  it("concatenates strings", () => {
    expect(_mergeObj("hello", " world")).toBe("hello world");
  });

  it("merges arrays", () => {
    expect(_mergeObj([1, 2], [3, 4])).toEqual([1, 2, 3, 4]);
  });

  it("merges objects", () => {
    expect(_mergeObj({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
  });

  it("returns same value when both are equal primitives", () => {
    expect(_mergeObj(42, 42)).toBe(42);
    expect(_mergeObj(true, true)).toBe(true);
  });

  it("throws error when merging different types", () => {
    expect(() =>
      _mergeObj<unknown>("string", { obj: true } as unknown)
    ).toThrow("Cannot merge objects of different types");
    expect(() => _mergeObj<unknown>(123, "string" as unknown)).toThrow(
      "Cannot merge objects of different types"
    );
  });

  it("throws error when merging different primitive values", () => {
    expect(() => _mergeObj<unknown>(1, 2 as unknown)).toThrow(
      "Can not merge objects"
    );
    expect(() => _mergeObj<unknown>(true, false as unknown)).toThrow(
      "Can not merge objects"
    );
  });

  it("handles null as left argument", () => {
    expect(_mergeObj(null as unknown as undefined, "hello")).toBe("hello");
    expect(_mergeObj(null as unknown as undefined, { foo: "bar" })).toEqual({
      foo: "bar",
    });
  });

  it("handles null as right argument", () => {
    expect(_mergeObj("hello", null as unknown as undefined)).toBe("hello");
    expect(_mergeObj({ foo: "bar" }, null as unknown as undefined)).toEqual({
      foo: "bar",
    });
  });

  it("handles null for both arguments", () => {
    expect(
      _mergeObj(null as unknown as undefined, null as unknown as undefined)
    ).toBeUndefined();
  });
});

describe("_mergeDicts", () => {
  it("returns undefined when both values are undefined", () => {
    expect(_mergeDicts(undefined, undefined)).toBeUndefined();
  });

  it("returns right value when left is undefined", () => {
    expect(_mergeDicts(undefined, { foo: "bar" })).toEqual({ foo: "bar" });
  });

  it("returns left value when right is undefined", () => {
    expect(_mergeDicts({ foo: "bar" }, undefined)).toEqual({ foo: "bar" });
  });

  it("merges two objects", () => {
    expect(_mergeDicts({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
  });

  it("concatenates string values for the same key", () => {
    expect(_mergeDicts({ a: "hello" }, { a: " world" })).toEqual({
      a: "hello world",
    });
  });

  it("adds numeric values for the same key", () => {
    expect(_mergeDicts({ count: 5 }, { count: 3 })).toEqual({ count: 8 });
  });

  it("recursively merges nested objects", () => {
    expect(_mergeDicts({ nested: { a: 1 } }, { nested: { b: 2 } })).toEqual({
      nested: { a: 1, b: 2 },
    });
  });

  it("handles null values in right dict by skipping them", () => {
    expect(_mergeDicts({ a: "value" }, { a: null })).toEqual({ a: "value" });
  });

  it("handles null values in left dict by using right value", () => {
    expect(_mergeDicts({ a: null }, { a: "value" })).toEqual({ a: "value" });
  });

  it("does not merge 'type' field (keeps original)", () => {
    expect(_mergeDicts({ type: "text" }, { type: "delta" })).toEqual({
      type: "text",
    });
  });

  it("replaces 'id' field with incoming value if defined", () => {
    expect(_mergeDicts({ id: "old" }, { id: "new" })).toEqual({ id: "new" });
  });

  it("keeps 'id' field if incoming is empty", () => {
    expect(_mergeDicts({ id: "old" }, { id: "" })).toEqual({ id: "old" });
  });

  it("throws error when merging different types for same key", () => {
    expect(() => _mergeDicts({ a: "string" }, { a: 123 })).toThrow(
      "field[a] already exists in the message chunk, but with a different type"
    );
  });

  it("handles empty objects", () => {
    expect(_mergeDicts({}, {})).toEqual({});
    expect(_mergeDicts({ a: 1 }, {})).toEqual({ a: 1 });
    expect(_mergeDicts({}, { b: 2 })).toEqual({ b: 2 });
  });

  it("preserves 'index' field instead of summing", () => {
    expect(_mergeDicts({ index: 0 }, { index: 0 })).toEqual({ index: 0 });
    expect(_mergeDicts({ index: 1 }, { index: 1 })).toEqual({ index: 1 });
  });

  it("preserves 'created' timestamp field instead of summing", () => {
    expect(
      _mergeDicts({ created: 1734524005 }, { created: 1734524005 })
    ).toEqual({ created: 1734524005 });
  });

  it("preserves 'timestamp' field instead of summing", () => {
    expect(
      _mergeDicts({ timestamp: 1734524005 }, { timestamp: 1734524005 })
    ).toEqual({ timestamp: 1734524005 });
  });

  it("correctly merges nested objects with index field", () => {
    expect(
      _mergeDicts(
        { index: 0, id: "0", fn: { name: "add", args: "" } },
        { index: 0, fn: { args: '{"a": 2,' } }
      )
    ).toEqual({
      index: 0,
      id: "0",
      fn: { name: "add", args: '{"a": 2,' },
    });
  });

  it("supports custom ignoreKeys option to preserve additional fields", () => {
    // Without custom ignoreKeys, 'role' would be concatenated
    expect(_mergeDicts({ role: "assistant" }, { role: "assistant" })).toEqual({
      role: "assistantassistant",
    });

    // With custom ignoreKeys, 'role' is preserved
    expect(
      _mergeDicts(
        { role: "assistant" },
        { role: "assistant" },
        { ignoreKeys: [...DEFAULT_MERGE_IGNORE_KEYS, "role"] }
      )
    ).toEqual({ role: "assistant" });
  });

  it("supports custom ignoreKeys for numeric fields", () => {
    // Custom numeric field without ignoreKeys - gets summed
    expect(_mergeDicts({ customId: 100 }, { customId: 100 })).toEqual({
      customId: 200,
    });

    // Custom numeric field with ignoreKeys - preserved
    expect(
      _mergeDicts(
        { customId: 100 },
        { customId: 100 },
        { ignoreKeys: [...DEFAULT_MERGE_IGNORE_KEYS, "customId"] }
      )
    ).toEqual({ customId: 100 });
  });

  it("passes ignoreKeys through nested objects", () => {
    expect(
      _mergeDicts(
        { nested: { customField: "a", index: 0 } },
        { nested: { customField: "b", index: 0 } },
        { ignoreKeys: [...DEFAULT_MERGE_IGNORE_KEYS, "customField"] }
      )
    ).toEqual({
      nested: { customField: "a", index: 0 },
    });
  });

  it("DEFAULT_MERGE_IGNORE_KEYS includes expected fields", () => {
    expect(DEFAULT_MERGE_IGNORE_KEYS).toContain("index");
    expect(DEFAULT_MERGE_IGNORE_KEYS).toContain("created");
    expect(DEFAULT_MERGE_IGNORE_KEYS).toContain("timestamp");
  });

  it("handles null as left argument", () => {
    expect(_mergeDicts(null as unknown as undefined, { foo: "bar" })).toEqual({
      foo: "bar",
    });
  });

  it("handles null as right argument", () => {
    expect(_mergeDicts({ foo: "bar" }, null as unknown as undefined)).toEqual({
      foo: "bar",
    });
  });

  it("handles null for both arguments", () => {
    expect(
      _mergeDicts(null as unknown as undefined, null as unknown as undefined)
    ).toBeUndefined();
  });

  it("handles nested null values in objects", () => {
    expect(
      _mergeDicts(
        { nested: null as unknown as undefined },
        { nested: { foo: "bar" } }
      )
    ).toEqual({ nested: { foo: "bar" } });
  });

  it("handles nested null values in right object", () => {
    expect(
      _mergeDicts(
        { nested: { foo: "bar" } },
        { nested: null as unknown as undefined }
      )
    ).toEqual({ nested: { foo: "bar" } });
  });
});

describe("_mergeDicts with a __proto__ key", () => {
  test("ignores it instead of replacing the prototype", () => {
    const merged = _mergeDicts(
      { a: "x" },
      JSON.parse('{"__proto__": {"isAdmin": true}, "a": "y"}')
    )!;

    expect(merged).toEqual({ a: "xy" });
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged.isAdmin).toBeUndefined();
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });
});
