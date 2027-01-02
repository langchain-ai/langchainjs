import { test, expect, afterEach } from "vitest";
import { z } from "zod/v3";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  RunnableLambda,
  RunnableMap,
  RunnablePassthrough,
  RunnablePick,
} from "../index.js";
import { ChatPromptTemplate } from "../../prompts/chat.js";
import {
  FakeChatModel,
  FakeLLM,
  FakeListChatModel,
  FakeRetriever,
  FakeStreamingLLM,
} from "../../utils/testing/index.js";
import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
} from "../../messages/index.js";
import { DynamicStructuredTool, DynamicTool, tool } from "../../tools/index.js";
import { Document } from "../../documents/document.js";
import { PromptTemplate } from "../../prompts/prompt.js";
import { GenerationChunk } from "../../outputs.js";
// Import from web to avoid top-level side-effects from AsyncLocalStorage
import { dispatchCustomEvent } from "../../callbacks/dispatch/web.js";
import { AsyncLocalStorageProviderSingleton } from "../../singletons/index.js";
import type { StreamEvent } from "../../tracers/event_stream.js";
import type { Run } from "../../tracers/base.js";

function reverse(s: string) {
  // Reverse a string.
  return s.split("").reverse().join("");
}

function chainStreamFirst<T extends { event: string }>(events: T[]): T[] {
  // A chunk's `on_chain_stream` and `on_chat_model_stream` arrive as a pair,
  // chain first before Node 24.21 and model first from it. Put each pair chain
  // first.
  const pair = new Set(["on_chain_stream", "on_chat_model_stream"]);
  const ordered = [...events];
  for (let i = 0; i < ordered.length - 1; i += 1) {
    const [a, b] = [ordered[i], ordered[i + 1]];
    if (pair.has(a.event) && pair.has(b.event) && a.event !== b.event) {
      if (a.event === "on_chat_model_stream") {
        [ordered[i], ordered[i + 1]] = [b, a];
      }
      i += 1;
    }
  }
  return ordered;
}

const originalCallbackValue = process.env.LANGCHAIN_CALLBACKS_BACKGROUND;

afterEach(() => {
  process.env.LANGCHAIN_CALLBACKS_BACKGROUND = originalCallbackValue;
});

test("Runnable streamEvents method", async () => {
  const chain = RunnableLambda.from(reverse).withConfig({
    runName: "reverse",
  });

  const events = [];
  const eventStream = await chain.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      data: { input: "hello" },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents does not include tracer-only configurable metadata", async () => {
  const originalTracingValue = process.env.LANGCHAIN_TRACING_V2;
  const originalLangChainTracingValue = process.env.LANGCHAIN_TRACING;
  const originalLangSmithTracingValue = process.env.LANGSMITH_TRACING;
  process.env.LANGCHAIN_TRACING_V2 = "false";
  process.env.LANGCHAIN_TRACING = "false";
  process.env.LANGSMITH_TRACING = "false";
  try {
    const chain = RunnableLambda.from((input: string) => input).withConfig({
      runName: "echo",
    });

    const events: StreamEvent[] = [];
    const eventStream = await chain.streamEvents("hello", {
      version: "v2",
      configurable: {
        thread_id: "th-123",
        checkpoint_id: "ckpt-1",
        temperature: 0.5,
        streaming: true,
        api_key: "should-not-propagate",
        __secret_key: "should-not-propagate",
      },
    });
    for await (const event of eventStream) {
      events.push(event);
    }

    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event.metadata).not.toHaveProperty("thread_id");
      expect(event.metadata).not.toHaveProperty("checkpoint_id");
      expect(event.metadata).not.toHaveProperty("temperature");
      expect(event.metadata).not.toHaveProperty("streaming");
      expect(event.metadata).not.toHaveProperty("api_key");
      expect(event.metadata).not.toHaveProperty("__secret_key");
    }
  } finally {
    process.env.LANGCHAIN_TRACING_V2 = originalTracingValue;
    process.env.LANGCHAIN_TRACING = originalLangChainTracingValue;
    process.env.LANGSMITH_TRACING = originalLangSmithTracingValue;
  }
});

test("Runnable streamEvents method on a chat model", async () => {
  const model = new FakeListChatModel({
    responses: ["abc"],
  });

  const events = [];
  const eventStream = await model.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }

  // used here to avoid casting every ID
  const anyString = expect.any(String) as unknown as string;

  expect(events).toMatchObject([
    {
      data: { input: "hello" },
      event: "on_chat_model_start",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "a" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "b" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "c" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: new AIMessageChunk({ id: anyString, content: "abc" }) },
      event: "on_chat_model_end",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents should preserve response_metadata from generationInfo", async () => {
  // Test for issue #8470: streamEvents doesn't return response_metadata
  // This verifies that generationInfo (which contains finish_reason, usage, etc.)
  // is properly merged into response_metadata and surfaced in stream events
  const model = new FakeListChatModel({
    responses: ["abc"],
    generationInfo: {
      finish_reason: "stop",
      model_name: "test-model",
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    },
  });

  const events = [];
  const eventStream = await model.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }

  // Find the on_chat_model_end event
  const endEvent = events.find(
    (e: { event: string }) => e.event === "on_chat_model_end"
  );
  expect(endEvent).toBeDefined();

  // Verify response_metadata contains the generationInfo data
  const output = (endEvent as { data: { output: AIMessageChunk } }).data.output;
  expect(output.response_metadata).toBeDefined();
  expect(output.response_metadata.finish_reason).toBe("stop");
  expect(output.response_metadata.model_name).toBe("test-model");
  expect(output.response_metadata.usage).toEqual({
    prompt_tokens: 10,
    completion_tokens: 5,
  });
});

test("Runnable streamEvents call nested in another runnable + passed callbacks should still work", async () => {
  AsyncLocalStorageProviderSingleton.initializeGlobalInstance(
    new AsyncLocalStorage()
  );

  const model = new FakeListChatModel({
    responses: ["abc"],
  });

  const events: unknown[] = [];
  const container = RunnableLambda.from(async (_) => {
    const eventStream = model.streamEvents("hello", { version: "v2" });
    for await (const event of eventStream) {
      events.push(event);
    }
    return events;
  });

  await container.invoke(
    {},
    {
      callbacks: [
        {
          handleLLMStart: () => {
            // empty
          },
        },
      ],
    }
  );

  // used here to avoid casting every ID
  const anyString = expect.any(String) as unknown as string;

  expect(events).toMatchObject([
    {
      data: { input: "hello" },
      event: "on_chat_model_start",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "a" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "b" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { chunk: new AIMessageChunk({ id: anyString, content: "c" }) },
      event: "on_chat_model_stream",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: new AIMessageChunk({ id: anyString, content: "abc" }) },
      event: "on_chat_model_end",
      name: "FakeListChatModel",
      metadata: expect.any(Object),
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents method with three runnables", async () => {
  const r = RunnableLambda.from(reverse);

  const chain = r
    .withConfig({ runName: "1" })
    .pipe(r.withConfig({ runName: "2" }))
    .pipe(r.withConfig({ runName: "3" }));

  const events = [];
  const eventStream = await chain.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      data: { input: "hello" },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: { input: "hello", output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { chunk: "hello" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { input: "olleh", output: "hello" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { input: "hello", output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents method with three runnables with backgrounded callbacks set to true", async () => {
  process.env.LANGCHAIN_CALLBACKS_BACKGROUND = "true";
  const r = RunnableLambda.from(reverse);

  const chain = r
    .withConfig({ runName: "1" })
    .pipe(r.withConfig({ runName: "2" }))
    .pipe(r.withConfig({ runName: "3" }));

  const events = [];
  const eventStream = await chain.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      data: { input: "hello" },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: { input: "hello", output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { chunk: "hello" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: {},
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { input: "olleh", output: "hello" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "2",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { input: "hello", output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: ["seq:step:3"],
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents method with three runnables with filtering", async () => {
  const r = RunnableLambda.from(reverse);

  const chain = r
    .withConfig({ runName: "1" })
    .pipe(r.withConfig({ runName: "2", tags: ["my_tag"] }))
    .pipe(r.withConfig({ runName: "3", tags: ["my_tag"] }));

  const events = [];
  const eventStream = await chain.streamEvents(
    "hello",
    { version: "v2" },
    {
      includeNames: ["1"],
    }
  );
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      data: { input: "hello" },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "1",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
    },
  ]);
  const events2 = [];
  const eventStream2 = await chain.streamEvents(
    "hello",
    { version: "v2" },
    {
      excludeNames: ["2"],
      includeTags: ["my_tag"],
    }
  );
  for await (const event of eventStream2) {
    events2.push(event);
  }
  expect(events2).toEqual([
    {
      data: {
        input: "hello",
      },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:3", "my_tag"]),
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:3", "my_tag"]),
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "3",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:3", "my_tag"]),
    },
  ]);
});

test("Runnable streamEvents method with a runnable map", async () => {
  const r = RunnableLambda.from(reverse);

  const chain = RunnableMap.from({
    reversed: r,
    original: new RunnablePassthrough(),
  }).pipe(new RunnablePick("reversed"));

  const events = [];
  const eventStream = await chain.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      run_id: expect.any(String),
      event: "on_chain_start",
      name: "RunnableSequence",
      tags: [],
      metadata: expect.any(Object),
      data: { input: "hello" },
    },
    {
      event: "on_chain_start",
      name: "RunnableMap",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
      metadata: expect.any(Object),
      data: {},
    },
    {
      event: "on_chain_start",
      name: "RunnableLambda",
      run_id: expect.any(String),
      tags: ["map:key:reversed"],
      metadata: expect.any(Object),
      data: {},
    },
    {
      event: "on_chain_start",
      name: "RunnablePassthrough",
      run_id: expect.any(String),
      tags: ["map:key:original"],
      metadata: expect.any(Object),
      data: {},
    },
    {
      event: "on_chain_stream",
      name: "RunnablePassthrough",
      run_id: expect.any(String),
      tags: ["map:key:original"],
      metadata: expect.any(Object),
      data: { chunk: "hello" },
    },
    {
      event: "on_chain_stream",
      name: "RunnableLambda",
      run_id: expect.any(String),
      tags: ["map:key:reversed"],
      metadata: expect.any(Object),
      data: { chunk: "olleh" },
    },
    {
      event: "on_chain_stream",
      name: "RunnableMap",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
      metadata: expect.any(Object),
      data: {
        chunk: {
          original: "hello",
        },
      },
    },
    {
      event: "on_chain_start",
      name: "RunnablePick",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
      metadata: expect.any(Object),
      data: {},
    },
    {
      event: "on_chain_stream",
      name: "RunnableMap",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
      metadata: expect.any(Object),
      data: {
        chunk: {
          reversed: "olleh",
        },
      },
    },
    {
      event: "on_chain_end",
      name: "RunnablePassthrough",
      run_id: expect.any(String),
      tags: ["map:key:original"],
      metadata: expect.any(Object),
      data: { input: "hello", output: "hello" },
    },
    {
      event: "on_chain_stream",
      name: "RunnablePick",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
      metadata: expect.any(Object),
      data: { chunk: "olleh" },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: [],
      metadata: expect.any(Object),
      name: "RunnableSequence",
      data: { chunk: "olleh" },
    },
    {
      event: "on_chain_end",
      name: "RunnableLambda",
      run_id: expect.any(String),
      tags: ["map:key:reversed"],
      metadata: expect.any(Object),
      data: { input: "hello", output: "olleh" },
    },
    {
      event: "on_chain_end",
      name: "RunnableMap",
      run_id: expect.any(String),
      tags: ["seq:step:1"],
      metadata: expect.any(Object),
      data: {
        input: "hello",
        output: {
          original: "hello",
          reversed: "olleh",
        },
      },
    },
    {
      event: "on_chain_end",
      name: "RunnablePick",
      run_id: expect.any(String),
      tags: ["seq:step:2"],
      metadata: expect.any(Object),
      data: {
        input: {
          original: "hello",
          reversed: "olleh",
        },
        output: "olleh",
      },
    },
    {
      event: "on_chain_end",
      name: "RunnableSequence",
      run_id: expect.any(String),
      tags: [],
      metadata: expect.any(Object),
      data: { output: "olleh" },
    },
  ]);
});

test("Runnable streamEvents method with llm", async () => {
  const model = new FakeStreamingLLM({
    responses: ["hey!"],
  }).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const events = [];
  const eventStream = await model.streamEvents("hello", { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      event: "on_llm_start",
      data: {
        input: "hello",
      },
      name: "my_model",
      tags: ["my_model"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: {
          text: "h",
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model"],
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: {
          text: "e",
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model"],
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: {
          text: "y",
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model"],
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: {
          text: "!",
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model"],
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
    {
      event: "on_llm_end",
      data: {
        output: {
          generations: [
            [
              {
                text: "hey!",
                generationInfo: {},
              },
            ],
          ],
          llmOutput: {},
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model"],
      metadata: expect.objectContaining({
        a: "b",
      }),
    },
  ]);
});

test("Runnable streamEvents method with chat model chain", async () => {
  const template = ChatPromptTemplate.fromMessages([
    ["system", "You are Godzilla"],
    ["human", "{question}"],
  ]).withConfig({
    runName: "my_template",
    tags: ["my_template"],
  });
  const model = new FakeListChatModel({
    responses: ["ROAR"],
  }).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const chain = template.pipe(model).withConfig({
    metadata: { foo: "bar" },
    tags: ["my_chain"],
    runName: "my_chain",
  });
  const events = [];
  const eventStream = await chain.streamEvents(
    { question: "hello" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }

  // used here to avoid casting every ID
  const anyString = expect.any(String) as unknown as string;
  expect(chainStreamFirst(events)).toEqual([
    {
      run_id: expect.any(String),
      event: "on_chain_start",
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
      },
    },
    {
      data: { input: { question: "hello" } },
      event: "on_prompt_start",
      metadata: expect.objectContaining({ foo: "bar" }),
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "seq:step:1", "my_template"]),
    },
    {
      event: "on_prompt_end",
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:1", "my_template", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
        output: await template.invoke({ question: "hello" }),
      },
    },
    {
      event: "on_chat_model_start",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: { chunk: new AIMessageChunk({ content: "R", id: anyString }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model", "seq:step:2"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ content: "R", id: anyString }) },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: { chunk: new AIMessageChunk({ content: "O", id: anyString }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model", "seq:step:2"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ content: "O", id: anyString }) },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: { chunk: new AIMessageChunk({ content: "A", id: anyString }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model", "seq:step:2"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ content: "A", id: anyString }) },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: { chunk: new AIMessageChunk({ content: "R", id: anyString }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model", "seq:step:2"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ content: "R", id: anyString }) },
    },
    {
      event: "on_chat_model_end",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_provider: model.getName(),
        ls_stop: undefined,
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
        output: new AIMessageChunk({ content: "ROAR", id: anyString }),
      },
    },
    {
      event: "on_chain_end",
      name: "my_chain",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: { output: new AIMessageChunk({ content: "ROAR", id: anyString }) },
    },
  ]);
});

test("Chat model that supports streaming, but is invoked, should still emit on_stream events", async () => {
  const template = ChatPromptTemplate.fromMessages([
    ["system", "You are Godzilla"],
    ["human", "{question}"],
  ]).withConfig({
    runName: "my_template",
    tags: ["my_template"],
  });
  const model = new FakeListChatModel({
    responses: ["ROAR"],
  }).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const chain = template
    .pipe(async (val, config) => {
      const result = await model.invoke(val, config);
      return result;
    })
    .withConfig({
      metadata: { foo: "bar" },
      tags: ["my_chain"],
      runName: "my_chain",
    });
  const events = [];
  const eventStream = await chain.streamEvents(
    { question: "hello" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }

  // used here to avoid casting every ID
  const anyString = expect.any(String) as unknown as string;

  expect(events).toEqual([
    {
      run_id: expect.any(String),
      event: "on_chain_start",
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
      },
    },
    {
      data: { input: { question: "hello" } },
      event: "on_prompt_start",
      metadata: expect.objectContaining({ foo: "bar" }),
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "seq:step:1", "my_template"]),
    },
    {
      event: "on_prompt_end",
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:1", "my_template", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
        output: await template.invoke({ question: "hello" }),
      },
    },
    {
      event: "on_chain_start",
      data: {},
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chat_model_start",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
      },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "R" }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "O" }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "A" }) },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      name: "my_model",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "R" }) },
    },
    {
      event: "on_chat_model_end",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
        output: new AIMessageChunk({ id: anyString, content: "ROAR" }),
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "RunnableLambda",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "ROAR" }) },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: { chunk: new AIMessageChunk({ id: anyString, content: "ROAR" }) },
    },
    {
      event: "on_chain_end",
      name: "RunnableLambda",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: await template.invoke({ question: "hello" }),
        output: new AIMessageChunk({ id: anyString, content: "ROAR" }),
      },
    },
    {
      event: "on_chain_end",
      name: "my_chain",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        output: new AIMessageChunk({ id: anyString, content: "ROAR" }),
      },
    },
  ]);
});

test("Chat model that doesn't support streaming, but is invoked, should emit one on_stream event", async () => {
  const template = ChatPromptTemplate.fromMessages([
    ["system", "You are Godzilla"],
    ["human", "{question}"],
  ]).withConfig({
    runName: "my_template",
    tags: ["my_template"],
  });
  const model = new FakeChatModel({}).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const chain = template
    .pipe(async (val, config) => {
      const result = await model.invoke(val, config);
      return result;
    })
    .withConfig({
      metadata: { foo: "bar" },
      tags: ["my_chain"],
      runName: "my_chain",
    });
  const events = [];
  const eventStream = await chain.streamEvents(
    { question: "hello" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }

  const anyString = expect.any(String) as unknown as string;
  expect(events).toEqual([
    {
      run_id: expect.any(String),
      event: "on_chain_start",
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
      },
    },
    {
      data: { input: { question: "hello" } },
      event: "on_prompt_start",
      metadata: expect.objectContaining({ foo: "bar" }),
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "seq:step:1", "my_template"]),
    },
    {
      event: "on_prompt_end",
      name: "my_template",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:1", "my_template", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: {
          question: "hello",
        },
        output: await template.invoke({ question: "hello" }),
      },
    },
    {
      event: "on_chain_start",
      data: {},
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chat_model_start",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
      },
    },
    {
      event: "on_chat_model_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_chain", "my_model"]),
      metadata: expect.objectContaining({
        a: "b",
        foo: "bar",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      name: "my_model",
      data: {
        chunk: new AIMessageChunk({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
    {
      event: "on_chat_model_end",
      name: "my_model",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["my_model", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
        ls_model_type: "chat",
        ls_stop: undefined,
        ls_provider: model.getName(),
      }),
      data: {
        input: {
          messages: [
            [new SystemMessage("You are Godzilla"), new HumanMessage("hello")],
          ],
        },
        output: new AIMessage({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "RunnableLambda",
      data: {
        chunk: new AIMessage({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      name: "my_chain",
      data: {
        chunk: new AIMessage({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
    {
      event: "on_chain_end",
      name: "RunnableLambda",
      run_id: expect.any(String),
      tags: expect.arrayContaining(["seq:step:2", "my_chain"]),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        input: await template.invoke({ question: "hello" }),
        output: new AIMessage({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
    {
      event: "on_chain_end",
      name: "my_chain",
      run_id: expect.any(String),
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        output: new AIMessage({
          id: anyString,
          content: "You are Godzilla\nhello",
        }),
      },
    },
  ]);
});

test("LLM that supports streaming, but is invoked, should still emit on_stream events", async () => {
  const template = PromptTemplate.fromTemplate(
    `You are Godzilla\n{question}`
  ).withConfig({
    runName: "my_template",
    tags: ["my_template"],
  });
  const model = new FakeStreamingLLM({
    responses: ["ROAR"],
  }).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const chain = template
    .pipe(async (val, config) => {
      const result = await model.invoke(val, config);
      return result;
    })
    .withConfig({
      metadata: { foo: "bar" },
      tags: ["my_chain"],
      runName: "my_chain",
    });
  const events = [];
  const eventStream = await chain.streamEvents(
    { question: "hello" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      event: "on_chain_start",
      data: {
        input: {
          question: "hello",
        },
      },
      name: "my_chain",
      tags: ["my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_prompt_start",
      data: {
        input: {
          question: "hello",
        },
      },
      name: "my_template",
      tags: ["seq:step:1", "my_template", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_prompt_end",
      data: {
        output: await template.invoke({ question: "hello" }),
        input: {
          question: "hello",
        },
      },
      run_id: expect.any(String),
      name: "my_template",
      tags: ["seq:step:1", "my_template", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chain_start",
      data: {},
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_llm_start",
      data: {
        input: {
          prompts: ["You are Godzilla\nhello"],
        },
      },
      name: "my_model",
      tags: ["my_model", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: new GenerationChunk({
          text: "R",
        }),
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: new GenerationChunk({
          text: "O",
        }),
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: new GenerationChunk({
          text: "A",
        }),
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: new GenerationChunk({
          text: "R",
        }),
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_end",
      data: {
        output: {
          generations: [
            [
              {
                text: "ROAR",
                generationInfo: {},
              },
            ],
          ],
          llmOutput: {},
        },
        input: {
          prompts: ["You are Godzilla\nhello"],
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        chunk: "ROAR",
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        chunk: "ROAR",
      },
    },
    {
      event: "on_chain_end",
      data: {
        output: "ROAR",
        input: await template.invoke({ question: "hello" }),
      },
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chain_end",
      data: {
        output: "ROAR",
      },
      run_id: expect.any(String),
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
  ]);
});

test("LLM that doesn't support streaming, but is invoked, should emit one on_stream event", async () => {
  const template = PromptTemplate.fromTemplate(
    `You are Godzilla\n{question}`
  ).withConfig({
    runName: "my_template",
    tags: ["my_template"],
  });
  const model = new FakeLLM({}).withConfig({
    metadata: { a: "b" },
    tags: ["my_model"],
    runName: "my_model",
  });
  const chain = template
    .pipe(async (val, config) => {
      const result = await model.invoke(val, config);
      return result;
    })
    .withConfig({
      metadata: { foo: "bar" },
      tags: ["my_chain"],
      runName: "my_chain",
    });
  const events = [];
  const eventStream = await chain.streamEvents(
    { question: "hello" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      event: "on_chain_start",
      data: {
        input: {
          question: "hello",
        },
      },
      name: "my_chain",
      tags: ["my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_prompt_start",
      data: {
        input: {
          question: "hello",
        },
      },
      name: "my_template",
      tags: ["seq:step:1", "my_template", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_prompt_end",
      data: {
        output: await template.invoke({ question: "hello" }),
        input: {
          question: "hello",
        },
      },
      run_id: expect.any(String),
      name: "my_template",
      tags: ["seq:step:1", "my_template", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chain_start",
      data: {},
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_llm_start",
      data: {
        input: {
          prompts: ["You are Godzilla\nhello"],
        },
      },
      name: "my_model",
      tags: ["my_model", "my_chain"],
      run_id: expect.any(String),
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_stream",
      data: {
        chunk: new GenerationChunk({
          text: "You are Godzilla\nhello",
        }),
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_llm_end",
      data: {
        output: {
          generations: [
            [
              {
                text: "You are Godzilla\nhello",
                generationInfo: undefined,
              },
            ],
          ],
          llmOutput: {},
        },
        input: {
          prompts: ["You are Godzilla\nhello"],
        },
      },
      run_id: expect.any(String),
      name: "my_model",
      tags: ["my_model", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
        a: "b",
      }),
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        chunk: "You are Godzilla\nhello",
      },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
      data: {
        chunk: "You are Godzilla\nhello",
      },
    },
    {
      event: "on_chain_end",
      data: {
        output: "You are Godzilla\nhello",
        input: await template.invoke({ question: "hello" }),
      },
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: ["seq:step:2", "my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
    {
      event: "on_chain_end",
      data: {
        output: "You are Godzilla\nhello",
      },
      run_id: expect.any(String),
      name: "my_chain",
      tags: ["my_chain"],
      metadata: expect.objectContaining({
        foo: "bar",
      }),
    },
  ]);
});

test("Runnable streamEvents method with simple tools", async () => {
  const tool = new DynamicTool({
    func: async () => "hello",
    name: "parameterless",
    description: "A tool that does nothing",
  });
  const events = [];
  const eventStream = await tool.streamEvents({}, { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }

  expect(events).toEqual([
    {
      data: { input: {} },
      event: "on_tool_start",
      metadata: expect.any(Object),
      name: "parameterless",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: "hello" },
      event: "on_tool_end",
      metadata: expect.any(Object),
      name: "parameterless",
      run_id: expect.any(String),
      tags: [],
    },
  ]);

  const toolWithParams = new DynamicStructuredTool({
    func: async (params: { x: number; y: string }) =>
      JSON.stringify({ x: params.x, y: params.y }),
    schema: z.object({
      x: z.number(),
      y: z.string(),
    }),
    name: "with_parameters",
    description: "A tool that does nothing",
  });
  const events2 = [];
  const eventStream2 = await toolWithParams.streamEvents(
    { x: 1, y: "2" },
    { version: "v2" }
  );
  for await (const event of eventStream2) {
    events2.push(event);
  }
  expect(events2).toEqual([
    {
      data: { input: { x: 1, y: "2" } },
      event: "on_tool_start",
      metadata: expect.any(Object),
      name: "with_parameters",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: JSON.stringify({ x: 1, y: "2" }) },
      event: "on_tool_end",
      metadata: expect.any(Object),
      name: "with_parameters",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable methods with a custom event", async () => {
  const lambda = RunnableLambda.from(
    async (params: { x: number; y: string }, config) => {
      await dispatchCustomEvent("testEvent", { someval: "test" }, config);
      await dispatchCustomEvent("testEvent", { someval: "test2" }, config);
      return JSON.stringify({ x: params.x, y: params.y });
    }
  );
  // Invoke shouldn't fail
  const res = await lambda.invoke({ x: 1, y: "2" });
  expect(res).toEqual(JSON.stringify({ x: 1, y: "2" }));
  const events = [];
  const eventStream = await lambda.streamEvents(
    { x: 1, y: "2" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      event: "on_chain_start",
      data: { input: { x: 1, y: "2" } },
      name: "RunnableLambda",
      tags: [],
      run_id: expect.any(String),
      metadata: expect.any(Object),
    },
    {
      event: "on_custom_event",
      run_id: expect.any(String),
      name: "testEvent",
      tags: [],
      metadata: expect.any(Object),
      data: { someval: "test" },
    },
    {
      event: "on_custom_event",
      run_id: expect.any(String),
      name: "testEvent",
      tags: [],
      metadata: expect.any(Object),
      data: { someval: "test2" },
    },
    {
      event: "on_chain_stream",
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: [],
      metadata: expect.any(Object),
      data: { chunk: '{"x":1,"y":"2"}' },
    },
    {
      event: "on_chain_end",
      data: { output: '{"x":1,"y":"2"}' },
      run_id: expect.any(String),
      name: "RunnableLambda",
      tags: [],
      metadata: expect.any(Object),
    },
  ]);
});

test("Custom event inside a custom tool", async () => {
  const customTool = tool(
    async (params: { x: number; y: string }, config) => {
      await dispatchCustomEvent("testEvent", { someval: "test" }, config);
      await dispatchCustomEvent("testEvent", { someval: "test2" }, config);
      return JSON.stringify({ x: params.x, y: params.y });
    },
    {
      schema: z.object({ x: z.number(), y: z.string() }),
      name: "testtool",
    }
  );
  const events = [];
  const eventStream = await customTool.streamEvents(
    { x: 1, y: "2" },
    { version: "v2" }
  );
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      event: "on_tool_start",
      data: { input: { x: 1, y: "2" } },
      name: "testtool",
      tags: [],
      run_id: expect.any(String),
      metadata: expect.any(Object),
    },
    {
      event: "on_custom_event",
      run_id: expect.any(String),
      name: "testEvent",
      tags: [],
      metadata: expect.any(Object),
      data: { someval: "test" },
    },
    {
      event: "on_custom_event",
      run_id: expect.any(String),
      name: "testEvent",
      tags: [],
      metadata: expect.any(Object),
      data: { someval: "test2" },
    },
    {
      event: "on_tool_end",
      data: { output: '{"x":1,"y":"2"}' },
      run_id: expect.any(String),
      name: "testtool",
      tags: [],
      metadata: expect.any(Object),
    },
  ]);
});

test("Runnable streamEvents method with tools that return objects", async () => {
  const adderFunc = (_params: { x: number; y: number }) => {
    return JSON.stringify({ sum: 3 });
  };
  const parameterlessTool = tool(adderFunc, {
    name: "parameterless",
  });
  const events = [];
  const eventStream = parameterlessTool.streamEvents({}, { version: "v2" });
  for await (const event of eventStream) {
    events.push(event);
  }

  expect(events).toEqual([
    {
      data: { input: {} },
      event: "on_tool_start",
      metadata: expect.any(Object),
      name: "parameterless",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: {
        output: JSON.stringify({ sum: 3 }),
      },
      event: "on_tool_end",
      metadata: expect.any(Object),
      name: "parameterless",
      run_id: expect.any(String),
      tags: [],
    },
  ]);

  const adderTool = tool(adderFunc, {
    name: "with_parameters",
    description: "A tool that does nothing",
    schema: z.object({
      x: z.number(),
      y: z.number(),
    }),
  });
  const events2 = [];
  const eventStream2 = adderTool.streamEvents(
    { x: 1, y: 2 },
    { version: "v2" }
  );
  for await (const event of eventStream2) {
    events2.push(event);
  }
  expect(events2).toEqual([
    {
      data: { input: { x: 1, y: 2 } },
      event: "on_tool_start",
      metadata: expect.any(Object),
      name: "with_parameters",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: { output: JSON.stringify({ sum: 3 }) },
      event: "on_tool_end",
      metadata: expect.any(Object),
      name: "with_parameters",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents method with a retriever", async () => {
  const retriever = new FakeRetriever({
    output: [
      new Document({ pageContent: "hello world!", metadata: { foo: "bar" } }),
      new Document({
        pageContent: "goodbye world!",
        metadata: { food: "spare" },
      }),
    ],
  });
  const events = [];
  const eventStream = await retriever.streamEvents("hello", {
    version: "v2",
  });
  for await (const event of eventStream) {
    events.push(event);
  }
  expect(events).toEqual([
    {
      data: {
        input: "hello",
      },
      event: "on_retriever_start",
      metadata: expect.any(Object),
      name: "FakeRetriever",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: {
        output: [
          new Document({
            pageContent: "hello world!",
            metadata: { foo: "bar" },
          }),
          new Document({
            pageContent: "goodbye world!",
            metadata: { food: "spare" },
          }),
        ],
      },
      event: "on_retriever_end",
      metadata: expect.any(Object),
      name: "FakeRetriever",
      run_id: expect.any(String),
      tags: [],
    },
  ]);
});

test("Runnable streamEvents method with text/event-stream encoding", async () => {
  const chain = RunnableLambda.from(reverse).withConfig({
    runName: "reverse",
  });
  const events = [];
  const eventStream = await chain.streamEvents("hello", {
    version: "v2",
    encoding: "text/event-stream",
    runId: "1234",
  });
  for await (const event of eventStream) {
    events.push(event);
  }
  const decoder = new TextDecoder();
  expect(events.length).toEqual(4);
  const dataEvents = events
    .slice(0, 3)
    .map((event) => decoder.decode(event).split("event: data\ndata: ")[1]);
  const expectedPayloads = [
    {
      data: { input: "hello" },
      event: "on_chain_start",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: "1234",
      tags: [],
    },
    {
      data: { chunk: "olleh" },
      event: "on_chain_stream",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: "1234",
      tags: [],
    },
    {
      data: { output: "olleh" },
      event: "on_chain_end",
      metadata: expect.any(Object),
      name: "reverse",
      run_id: "1234",
      tags: [],
    },
  ];
  for (let i = 0; i < dataEvents.length; i += 1) {
    expect(dataEvents[i].endsWith("\n\n")).toBe(true);
    expect(JSON.parse(dataEvents[i].replace("\n\n", ""))).toEqual(
      expectedPayloads[i]
    );
  }

  expect(decoder.decode(events[3])).toEqual("event: end\n\n");
});

test("Runnable streamEvents method should respect passed signal", async () => {
  const r = RunnableLambda.from(reverse);

  const chain = r
    .withConfig({ runName: "1" })
    .pipe(r.withConfig({ runName: "2" }))
    .pipe(r.withConfig({ runName: "3" }));

  const controller = new AbortController();
  const eventStream = await chain.streamEvents("hello", {
    version: "v2",
    signal: controller.signal,
  });
  await expect(async () => {
    for await (const _ of eventStream) {
      // Abort after the first chunk
      controller.abort();
    }
  }).rejects.toThrowError();
});

test("Runnable streamEvents v2 should respect timeout option", async () => {
  // Regression: ensureConfig() converts `timeout` into config.signal (v2 path).
  // consumeRunnableStream must read config.signal, not options.signal.
  const RUNNABLE_DELAY_MS = 1000;
  const TIMEOUT_MS = 300;

  const slowRunnable = RunnableLambda.from(async (input: string) => {
    await new Promise((resolve) => setTimeout(resolve, RUNNABLE_DELAY_MS));
    return input;
  });

  const start = Date.now();
  await expect(async () => {
    const stream = slowRunnable.streamEvents("hello", {
      version: "v2",
      timeout: TIMEOUT_MS,
    });
    for await (const _ of stream) {
      // drain
    }
  }).rejects.toThrow(/timeout/i);

  // Should abort near TIMEOUT_MS, well before RUNNABLE_DELAY_MS
  expect(Date.now() - start).toBeLessThan(1500);
});

async function collectUnhandledRejections(fn: () => Promise<void>) {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    await fn();
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  return rejections;
}

const slowGenerator = RunnableLambda.from(async function* () {
  for (let i = 0; i < 10; i += 1) {
    yield `chunk-${i}`;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});

test("Runnable streamEvents v2 rejects with the abort reason when aborted mid-stream", async () => {
  const controller = new AbortController();
  const reason = new Error("stop");
  const rejections = await collectUnhandledRejections(async () => {
    await expect(async () => {
      for await (const event of slowGenerator.streamEvents("hello", {
        version: "v2",
        signal: controller.signal,
      })) {
        if (event.event === "on_chain_stream") controller.abort(reason);
      }
    }).rejects.toBe(reason);
  });
  expect(rejections).toEqual([]);
});

test("Runnable streamEvents v2 does not throw or leak when aborted after the consumer breaks", async () => {
  const controller = new AbortController();
  const rejections = await collectUnhandledRejections(async () => {
    for await (const event of slowGenerator.streamEvents("hello", {
      version: "v2",
      signal: controller.signal,
    })) {
      if (event.event === "on_chain_stream") break;
    }
    controller.abort(new Error("stop"));
  });
  expect(rejections).toEqual([]);
});

test("Runnable streamEvents v2 does not leak when aborted after the consumer stops reading", async () => {
  // A wrapping stream can stop reading without returning the generator.
  const controller = new AbortController();
  const rejections = await collectUnhandledRejections(async () => {
    const stream = slowGenerator.streamEvents("hello", {
      version: "v2",
      signal: controller.signal,
    });
    await stream.next();
    await stream.next();
    controller.abort(new Error("stop"));
  });
  expect(rejections).toEqual([]);
});

test("streamEvents method handles errors", async () => {
  let caughtError: unknown;
  const model = new FakeListChatModel({
    responses: ["abc"],
  });

  try {
    for await (const _ of model.streamEvents("Hello! Tell me about yourself.", {
      version: "v2",
    })) {
      throw new Error("should catch this error");
    }
  } catch (e) {
    caughtError = e;
  }
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  expect((caughtError as any)?.message).toEqual("should catch this error");
});

test("Runnable streamEvents method emits on_tool_error for failing tools", async () => {
  const errorMessage = "Tool execution failed!";
  const failingTool = new DynamicTool({
    func: async () => {
      throw new Error(errorMessage);
    },
    name: "failing_tool",
    description: "A tool that always fails",
  });

  const events: StreamEvent[] = [];
  let caughtError: unknown;

  try {
    const eventStream = failingTool.streamEvents({}, { version: "v2" });
    for await (const event of eventStream) {
      events.push(event);
    }
  } catch (e) {
    caughtError = e;
  }

  // Verify error was thrown
  expect(caughtError).toBeDefined();
  expect((caughtError as Error).message).toBe(errorMessage);

  // Verify events include on_tool_start and on_tool_error
  expect(events).toEqual([
    {
      data: { input: {} },
      event: "on_tool_start",
      metadata: expect.any(Object),
      name: "failing_tool",
      run_id: expect.any(String),
      tags: [],
    },
    {
      data: {
        input: expect.any(Object),
        error: expect.stringContaining(errorMessage),
      },
      event: "on_tool_error",
      metadata: expect.any(Object),
      name: "failing_tool",
      run_id: expect.any(String),
      tags: [],
    },
  ]);

  // Verify the on_tool_error event structure more specifically
  const errorEvent = events.find((e) => e.event === "on_tool_error");
  expect(errorEvent).toBeDefined();
  expect(errorEvent?.data.error).toContain(errorMessage);
});

test("Runnable streamEvents does not keep finished child runs in memory", async () => {
  const child = RunnableLambda.from(async (text: string) => text.length);
  let held = -1;
  const root = RunnableLambda.from(async (_input: string, config) => {
    for (let i = 0; i < 3; i += 1) {
      await child.invoke("x".repeat(10), config);
    }
    const { handlers } = config?.callbacks as {
      handlers: { name: string; runMap?: Map<string, Run> }[];
    };
    const tracer = handlers.find((h) => h.name === "event_stream_tracer");
    held = [...(tracer?.runMap?.values() ?? [])].reduce(
      (n, run) => n + run.child_runs.length,
      0
    );
    return "done";
  });
  for await (const _ of root.streamEvents("start", { version: "v2" })) {
    // Drain the stream.
  }
  expect(held).toBe(0);
});
