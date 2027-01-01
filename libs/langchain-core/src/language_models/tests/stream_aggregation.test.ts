import { describe, expect, test, vi } from "vitest";
import { AIMessageChunk } from "../../messages/ai.js";
import { HumanMessageChunk } from "../../messages/human.js";
import type { OpenAIToolCall } from "../../messages/base.js";
import type { ToolCallChunk } from "../../messages/tool.js";
import { ChatGenerationChunk } from "../../outputs.js";
import {
  ChatGenerationChunkAggregator,
  mergeChatGenerationChunks,
} from "../stream_aggregation.js";

type ChunkFields = ConstructorParameters<typeof AIMessageChunk>[0];

const gen = (fields: ChunkFields, text = "", generationInfo?: object) =>
  new ChatGenerationChunk({
    text,
    generationInfo: generationInfo as Record<string, unknown> | undefined,
    message: new AIMessageChunk(fields),
  });

const fold = (chunks: ChatGenerationChunk[]) =>
  chunks.reduce((aggregate, chunk) => aggregate.concat(chunk));

function snapshot(chunk: ChatGenerationChunk | undefined) {
  const message = chunk?.message as AIMessageChunk | undefined;
  return {
    text: chunk?.text,
    generationInfo: chunk?.generationInfo,
    class: message?.constructor,
    content: message?.content,
    additional_kwargs: message?.additional_kwargs,
    response_metadata: message?.response_metadata,
    id: message?.id,
    name: message?.name,
    tool_call_chunks: message?.tool_call_chunks,
    tool_calls: message?.tool_calls,
    invalid_tool_calls: message?.invalid_tool_calls,
    usage_metadata: message?.usage_metadata,
  };
}

function expectSameAsFold(make: () => ChatGenerationChunk[]) {
  const expected = snapshot(fold(make()));
  expect(snapshot(mergeChatGenerationChunks(make()))).toEqual(expected);
  return expected;
}

const fixtures: Record<string, () => ChatGenerationChunk[]> = {
  "string content": () => [
    gen(
      {
        id: "msg_1",
        content: "Hel",
        response_metadata: { model_provider: "openai" },
      },
      "Hel",
      { a: 1 }
    ),
    gen(
      { content: "lo", response_metadata: { model_provider: "openai" } },
      "lo",
      { b: 2 }
    ),
    gen({ content: "!", response_metadata: { finish_reason: "stop" } }, "!", {
      a: 3,
    }),
  ],
  "anthropic content blocks with input_json_delta": () => [
    gen({ id: "msg_1", content: [{ type: "text", text: "Let me", index: 0 }] }),
    gen({ content: [{ type: "text", text: " check.", index: 0 }] }),
    gen({
      content: [
        {
          type: "tool_use",
          id: "toolu_1",
          name: "lookup",
          input: "",
          index: 1,
        },
      ],
      tool_call_chunks: [
        {
          type: "tool_call_chunk",
          id: "toolu_1",
          name: "lookup",
          args: "",
          index: 1,
        },
      ],
    }),
    gen({
      content: [{ type: "input_json_delta", input: '{"q":', index: 1 }],
      tool_call_chunks: [{ type: "tool_call_chunk", args: '{"q":', index: 1 }],
    }),
    gen({
      content: [{ type: "input_json_delta", input: '"x"}', index: 1 }],
      tool_call_chunks: [{ type: "tool_call_chunk", args: '"x"}', index: 1 }],
    }),
    gen({
      content: "",
      additional_kwargs: { stop_reason: "tool_use" },
      usage_metadata: { input_tokens: 3, output_tokens: 7, total_tokens: 10 },
    }),
  ],
  "parallel tool calls with an id map": () => {
    const chunks = [gen({ id: "msg_1", content: [] })];
    for (let index = 0; index < 5; index++) {
      chunks.push(
        gen({
          content: [],
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              name: "lookup",
              args: "",
              id: `call_${index}`,
              index,
            },
          ],
          additional_kwargs: {
            __openai_function_call_ids__: { [`call_${index}`]: `fc_${index}` },
          },
        }),
        gen({
          content: [],
          tool_call_chunks: [
            { type: "tool_call_chunk", args: `{"n":${index}}`, index },
          ],
        })
      );
    }
    return chunks;
  },
  "invalid tool call arguments": () => [
    gen({
      content: "",
      tool_call_chunks: [
        {
          type: "tool_call_chunk",
          id: "a",
          name: "x",
          args: '{"bad',
          index: 0,
        },
      ],
    }),
    gen({
      content: "",
      tool_call_chunks: [{ type: "tool_call_chunk", args: "json", index: 0 }],
    }),
  ],
  "whole tool calls": () => [
    gen({
      content: "Hi",
      tool_calls: [{ id: "a", name: "x", args: { q: 1 }, type: "tool_call" }],
    }),
    gen({
      content: "!",
      tool_calls: [{ id: "b", name: "y", args: { q: 2 }, type: "tool_call" }],
    }),
  ],
  "whole tool calls followed by tool call chunks": () => [
    gen({
      content: "",
      tool_calls: [{ id: "a", name: "x", args: {}, type: "tool_call" }],
    }),
    gen({
      content: "",
      tool_call_chunks: [
        { type: "tool_call_chunk", id: "b", name: "y", args: "{}", index: 0 },
      ],
    }),
    gen({
      content: "",
      tool_calls: [{ id: "c", name: "z", args: {}, type: "tool_call" }],
    }),
  ],
  "tool call chunks with empty text": () => {
    const chunk = gen({
      content: "",
      tool_call_chunks: [{ type: "tool_call_chunk", text: "" } as never],
    });
    (chunk.message as AIMessageChunk).tool_calls = [
      { id: "b", name: "y", args: {}, type: "tool_call" },
    ];
    return [
      gen({
        content: "",
        tool_calls: [{ id: "a", name: "x", args: {}, type: "tool_call" }],
      }),
      chunk,
    ];
  },
  "string then array content": () => [
    gen({ content: "Hello" }),
    gen({ content: [{ type: "text", text: " there", index: 0 }] }),
    gen({ content: " again" }),
  ],
  "data content blocks": () => [
    gen({ content: "See" }),
    gen({
      content: [
        { type: "image", source_type: "url", url: "https://example.com/a.png" },
      ],
    }),
    gen({ content: "attached" }),
  ],
  "nested additional_kwargs and response_metadata": () => [
    gen({
      content: "a",
      additional_kwargs: {
        nested: { count: 1, label: "x", list: [{ index: 0, text: "p" }] },
      },
      response_metadata: {
        model_provider: "openai",
        model_name: "m",
        created: 1,
      },
    }),
    gen({
      content: "b",
      additional_kwargs: {
        nested: {
          count: 2,
          label: "y",
          list: [
            { index: 0, text: "q" },
            { index: 1, text: "r" },
          ],
        },
      },
      response_metadata: { model_name: "-2", created: 2 },
    }),
    gen({
      content: "c",
      additional_kwargs: { nested: { extra: true } },
      response_metadata: { model_provider: "openai" },
    }),
  ],
  "usage metadata with details": () => [
    gen({
      content: "a",
      usage_metadata: {
        input_tokens: 1,
        output_tokens: 0,
        total_tokens: 1,
        input_token_details: { cache_read: 1 },
      },
    }),
    gen({ content: "b" }),
    gen({
      content: "c",
      usage_metadata: {
        input_tokens: 0,
        output_tokens: 2,
        total_tokens: 2,
        output_token_details: { reasoning: 2 },
      },
    }),
  ],
  "ids arriving late": () => [
    gen({ content: "a" }),
    gen({ content: "b", id: "msg_late" }),
    gen({ content: "c", id: "msg_later" }),
  ],
  // Chat Completions shape: each call opens with its id, then its argument
  // deltas name it by `index` alone, in `tool_call_chunks` and in the raw
  // `additional_kwargs.tool_calls`. Enough calls to index the merged lists.
  "many parallel tool calls streamed by index": () => {
    const chunks: ChatGenerationChunk[] = [];
    const calls = 100;
    for (let index = 0; index < calls; index++) {
      chunks.push(
        gen({
          content: "",
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              id: `call_${index}`,
              name: "lookup",
              args: "",
              index,
            },
          ],
          additional_kwargs: {
            tool_calls: [
              {
                index,
                id: `call_${index}`,
                type: "function",
                function: { name: "lookup", arguments: "" },
              },
            ],
          },
        })
      );
    }
    // Arguments arrive out of order, split across chunks.
    for (const part of ['{"id": ', "1}"]) {
      for (let index = calls - 1; index >= 0; index--) {
        chunks.push(
          gen({
            content: "",
            tool_call_chunks: [
              { type: "tool_call_chunk", args: part, index },
            ] as ToolCallChunk[],
            additional_kwargs: {
              tool_calls: [
                { index, function: { arguments: part } },
              ] as unknown as OpenAIToolCall[],
            },
          })
        );
      }
    }
    return chunks;
  },
};

describe("mergeChatGenerationChunks", () => {
  test("keeps a message name from the first chunk", () => {
    const chunks = [
      gen({ content: "a", name: "planner" }),
      gen({ content: "b" }),
      gen({ content: "c", name: "other" }),
    ];

    expect((fold(chunks).message as AIMessageChunk).name).toBe("planner");
    expect(
      (mergeChatGenerationChunks(chunks)?.message as AIMessageChunk).name
    ).toBe("planner");
  });

  test("keeps a message name that arrives after the first chunk", () => {
    const chunks = [
      gen({ content: "a" }),
      gen({ content: "b", name: "planner" }),
    ];

    expect((fold(chunks).message as AIMessageChunk).name).toBe("planner");
    expect(
      (mergeChatGenerationChunks(chunks)?.message as AIMessageChunk).name
    ).toBe("planner");
  });

  test.each(Object.entries(fixtures))(
    "matches the concat fold: %s",
    (_name, make) => {
      expectSameAsFold(make);
    }
  );

  test("leaves the input chunks unchanged", () => {
    for (const make of Object.values(fixtures)) {
      const chunks = make();
      const before = JSON.stringify(chunks.map(snapshot));
      mergeChatGenerationChunks(chunks);
      expect(JSON.stringify(chunks.map(snapshot))).toBe(before);
    }
  });

  test("returns undefined for no chunks and the chunk itself for one", () => {
    expect(mergeChatGenerationChunks([])).toBeUndefined();
    const [chunk] = fixtures["string content"]();
    expect(mergeChatGenerationChunks([chunk])).toBe(chunk);
  });

  test("parses the merged tool calls", () => {
    const merged = mergeChatGenerationChunks(
      fixtures["parallel tool calls with an id map"]()
    )!;
    const message = merged.message as AIMessageChunk;
    expect(message.tool_calls).toHaveLength(5);
    expect(message.tool_calls?.[4]).toEqual({
      type: "tool_call",
      id: "call_4",
      name: "lookup",
      args: { n: 4 },
    });
    expect(message.additional_kwargs.__openai_function_call_ids__).toEqual({
      call_0: "fc_0",
      call_1: "fc_1",
      call_2: "fc_2",
      call_3: "fc_3",
      call_4: "fc_4",
    });
  });

  test("copies a class instance before merging into it", () => {
    class Detail {
      constructor(public note: string) {}
    }
    const make = () => [
      gen({ content: "a", additional_kwargs: { detail: new Detail("x") } }),
      gen({ content: "b", additional_kwargs: { detail: { note: "y" } } }),
      gen({ content: "c", additional_kwargs: { detail: { note: "z" } } }),
    ];
    const chunks = make();
    const detail = chunks[0].message.additional_kwargs.detail as Detail;
    expect(snapshot(mergeChatGenerationChunks(chunks))).toEqual(
      snapshot(fold(make()))
    );
    expect(detail).toEqual(new Detail("x"));
  });

  test("merges into a class instance with cyclic children as concat does", () => {
    class Raw {
      request: Record<string, unknown>;

      constructor() {
        this.request = { url: "u" };
        this.request.self = this.request;
      }
    }
    const make = () => [
      gen({ content: "a", response_metadata: { raw: new Raw() } }),
      gen({ content: "b", response_metadata: { raw: { extra: 1 } } }),
      gen({ content: "c", response_metadata: { raw: { extra: 2 } } }),
    ];
    const chunks = make();
    const rawOf = (chunk: ChatGenerationChunk) =>
      (chunk.message.response_metadata as Record<string, unknown>).raw;
    const raw = rawOf(chunks[0]) as Raw;
    const merged = mergeChatGenerationChunks(chunks)!;
    const expected = fold(make());
    expect(rawOf(merged)).toEqual(rawOf(expected));
    expect(merged.message.content).toEqual(expected.message.content);
    expect(Object.keys(raw)).toEqual(["request"]);
    expect(raw.request.self).toBe(raw.request);
  });

  test("does not modify Object.prototype for a __proto__ key", () => {
    const make = () => [
      gen({ content: "a" }),
      gen({
        content: "b",
        additional_kwargs: JSON.parse('{"__proto__": {"polluted": "yes"}}'),
      }),
      gen({
        content: "c",
        additional_kwargs: JSON.parse('{"__proto__": {"again": "yes"}}'),
      }),
    ];
    const merged = mergeChatGenerationChunks(make());
    const expected = fold(make());
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).again).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(merged?.message.additional_kwargs.polluted).toBeUndefined();
    expect(Object.getPrototypeOf(merged?.message.additional_kwargs)).toBe(
      Object.prototype
    );
    expect(snapshot(merged)).toEqual(snapshot(expected));
  });

  test("does not modify the children of a class instance it merges from", () => {
    class Box {
      constructor(
        public inner: { t: string },
        public list: Array<{ index: number; text: string }>
      ) {}
    }
    const box = new Box({ t: "a" }, [{ index: 0, text: "x" }]);
    const before = JSON.stringify(box);
    const make = (boxValue: Box) => [
      gen({ content: "", additional_kwargs: { x: {} } }),
      gen({ content: "", additional_kwargs: { x: boxValue } }),
      gen({
        content: "",
        additional_kwargs: {
          x: { inner: { t: "b" }, list: [{ index: 1, text: "y" }] },
        },
      }),
    ];
    const merged = mergeChatGenerationChunks(make(box));
    expect(JSON.stringify(box)).toBe(before);
    expect(merged?.message.additional_kwargs).toEqual(
      fold(make(new Box({ t: "a" }, [{ index: 0, text: "x" }]))).message
        .additional_kwargs
    );
  });

  test("keeps failing after a merge throws", () => {
    const aggregator = new ChatGenerationChunkAggregator();
    aggregator.add(gen({ content: "a", additional_kwargs: { extra: "text" } }));
    expect(() =>
      aggregator.add(gen({ content: "b", additional_kwargs: { extra: 1 } }))
    ).toThrow("already exists in the message chunk");
    expect(() => aggregator.result()).toThrow(
      "already exists in the message chunk"
    );
    expect(() => aggregator.add(gen({ content: "c" }))).toThrow(
      "already exists in the message chunk"
    );
  });

  test("falls back to the fold for values nested too deeply to copy", () => {
    const deep = () => {
      let value: Record<string, unknown> = { leaf: "x" };
      for (let i = 0; i < 150; i++) value = { child: value };
      return value;
    };
    expectSameAsFold(() => [
      gen({ content: "a" }),
      gen({ content: "b", additional_kwargs: { deep: deep() } }),
      gen({ content: "c" }),
    ]);
    expectSameAsFold(() => [
      gen({ content: "a", additional_kwargs: { deep: deep() } }),
      gen({ content: "b" }),
    ]);
  });

  test("uses concat for a generation chunk subclass that overrides it", () => {
    class CustomChunk extends ChatGenerationChunk {
      concat(chunk: ChatGenerationChunk) {
        return super.concat(chunk);
      }
    }
    const spy = vi.spyOn(CustomChunk.prototype, "concat");
    const chunks = [
      new CustomChunk({ text: "a", message: new AIMessageChunk("a") }),
      gen({ content: "b" }, "b"),
      gen({ content: "c" }, "c"),
    ];
    expect(mergeChatGenerationChunks(chunks)?.text).toBe("abc");
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  test("uses concat for a message chunk subclass", () => {
    class CustomMessageChunk extends AIMessageChunk {}
    const make = () => [
      new ChatGenerationChunk({
        text: "a",
        message: new CustomMessageChunk("a"),
      }),
      gen({ content: "b" }, "b"),
    ];
    const merged = mergeChatGenerationChunks(make());
    expect(merged?.message).toBeInstanceOf(CustomMessageChunk);
    expect(snapshot(merged)).toEqual(snapshot(fold(make())));
  });

  test("merges a non-AI chunk after an AI chunk as concat does", () => {
    expectSameAsFold(() => [
      gen({ content: "a" }, "a"),
      new ChatGenerationChunk({
        text: "b",
        message: new HumanMessageChunk("b"),
      }),
    ]);
  });

  test("throws the error the fold throws", () => {
    const make = () => [
      gen({ content: "a", additional_kwargs: { extra: "text" } }),
      gen({ content: "b", additional_kwargs: { extra: 1 } }),
    ];
    expect(() => fold(make())).toThrow("already exists in the message chunk");
    expect(() => mergeChatGenerationChunks(make())).toThrow(
      "already exists in the message chunk"
    );
  });
});

describe("ChatGenerationChunkAggregator", () => {
  test("keeps an earlier result unchanged while merging more chunks", () => {
    const chunks = fixtures["anthropic content blocks with input_json_delta"]();
    const aggregator = new ChatGenerationChunkAggregator();
    for (const chunk of chunks.slice(0, 4)) aggregator.add(chunk);
    const partial = aggregator.result();
    const partialSnapshot = JSON.stringify(snapshot(partial));
    for (const chunk of chunks.slice(4)) aggregator.add(chunk);

    expect(JSON.stringify(snapshot(partial))).toBe(partialSnapshot);
    expect(snapshot(partial)).toEqual(
      snapshot(
        fold(
          fixtures["anthropic content blocks with input_json_delta"]().slice(
            0,
            4
          )
        )
      )
    );
    expect(snapshot(aggregator.result())).toEqual(
      snapshot(
        fold(fixtures["anthropic content blocks with input_json_delta"]())
      )
    );
  });

  test("aggregates many parallel tool calls without copying per chunk", () => {
    const toolCalls = 4000;
    const chunks: ChatGenerationChunk[] = [];
    for (let index = 0; index < toolCalls; index++) {
      chunks.push(
        gen({
          content: [],
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              name: "lookup",
              args: "",
              id: `call_${index}`,
              index,
            },
          ],
          additional_kwargs: {
            __openai_function_call_ids__: { [`call_${index}`]: `fc_${index}` },
          },
        }),
        gen({
          content: [],
          tool_call_chunks: [{ type: "tool_call_chunk", args: "{}", index }],
        })
      );
    }
    const concatSpy = vi.spyOn(AIMessageChunk.prototype, "concat");
    const merged = mergeChatGenerationChunks(chunks)!;
    expect(concatSpy).not.toHaveBeenCalled();
    concatSpy.mockRestore();
    expect((merged.message as AIMessageChunk).tool_calls).toHaveLength(
      toolCalls
    );
    expect(
      Object.keys(
        merged.message.additional_kwargs.__openai_function_call_ids__ as object
      )
    ).toHaveLength(toolCalls);
  });
});
