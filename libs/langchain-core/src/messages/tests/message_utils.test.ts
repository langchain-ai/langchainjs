import { describe, expect, it, test } from "vitest";
import { v4 } from "../../utils/uuid/index.js";
import { AIMessage, AIMessageChunk } from "../ai.js";
import { BaseMessage, MessageContent } from "../base.js";
import { ChatMessage } from "../chat.js";
import { HumanMessage } from "../human.js";
import { SystemMessage } from "../system.js";
import { ToolMessage } from "../tool.js";
import {
  filterMessages,
  mergeMessageRuns,
  trimMessages,
} from "../transformers.js";
import {
  getBufferString,
  mapChatMessagesToStoredMessages,
  mapStoredMessagesToChatMessages,
} from "../utils.js";

describe("filterMessage", () => {
  const getMessages = () => [
    new SystemMessage("you're a good assistant."),
    new HumanMessage({
      content: "what's your name",
      id: "foo",
      name: "example_user",
    }),
    new AIMessage({ content: "steve-o", id: "bar", name: "example_assistant" }),
    new HumanMessage({ content: "what's your favorite color", id: "baz" }),
    new AIMessage({ content: "silicon blue", id: "blah" }),
  ];

  it("works", () => {
    const messages = getMessages();
    const filteredMessages = filterMessages(messages, {
      includeNames: ["example_user", "example_assistant"],
      includeTypes: ["system"],
      excludeIds: ["bar"],
    });
    expect(filteredMessages).toEqual([
      new SystemMessage("you're a good assistant."),
      new HumanMessage({
        content: "what's your name",
        id: "foo",
        name: "example_user",
      }),
    ]);
  });

  it("can filter messages based on class types", () => {
    const messages = getMessages();

    const filteredMessages = filterMessages(messages, {
      includeTypes: [HumanMessage, AIMessage],
    });
    expect(filteredMessages).toHaveLength(4);
    expect(filteredMessages).toEqual([
      new HumanMessage({
        content: "what's your name",
        id: "foo",
        name: "example_user",
      }),
      new AIMessage({
        content: "steve-o",
        id: "bar",
        name: "example_assistant",
      }),
      new HumanMessage({ content: "what's your favorite color", id: "baz" }),
      new AIMessage({ content: "silicon blue", id: "blah" }),
    ]);
  });

  it("returns a runnable if no messages are passed", () => {
    const filteredMessagesRunnable = filterMessages();
    expect(filteredMessagesRunnable).toBeDefined();
    expect(filteredMessagesRunnable.lc_namespace).toEqual([
      "langchain_core",
      "runnables",
    ]);
    expect("func" in filteredMessagesRunnable).toBeTruthy();
    // `func` is protected, so we need to cast it to any to access it
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect(typeof (filteredMessagesRunnable as any).func).toBe("function");
  });
});

describe("mergeMessageRuns", () => {
  const getMessages = () => [
    new SystemMessage("you're a good assistant."),
    new HumanMessage({ content: "what's your favorite color", id: "foo" }),
    new HumanMessage({ content: "wait your favorite food", id: "bar" }),
    new AIMessage({
      content: "my favorite colo",
      tool_calls: [{ name: "blah_tool", args: { x: 2 }, id: "123" }],
      id: "baz",
    }),
    new AIMessage({
      content: [{ type: "text", text: "my favorite dish is lasagna" }],
      tool_calls: [{ name: "blah_tool", args: { x: -10 }, id: "456" }],
      id: "blur",
    }),
  ];

  it("works", () => {
    const messages = getMessages();

    const mergedMessages = mergeMessageRuns(messages);
    expect(mergedMessages).toHaveLength(3);
    expect(mergedMessages).toEqual([
      new SystemMessage("you're a good assistant."),
      new HumanMessage({
        content: "what's your favorite color\nwait your favorite food",
        id: "foo",
      }),
      new AIMessage({
        content: [
          { type: "text", text: "my favorite colo" },
          { type: "text", text: "my favorite dish is lasagna" },
        ],
        tool_calls: [
          { name: "blah_tool", args: { x: 2 }, id: "123", type: "tool_call" },
          { name: "blah_tool", args: { x: -10 }, id: "456", type: "tool_call" },
        ],
        id: "baz",
      }),
    ]);
  });

  it("returns a runnable if no messages are passed", () => {
    const mergedMessages = mergeMessageRuns();
    expect(mergedMessages).toBeDefined();
    expect(mergedMessages.lc_namespace).toEqual([
      "langchain_core",
      "runnables",
    ]);
    expect("func" in mergedMessages).toBeTruthy();
    // `func` is protected, so we need to cast it to any to access it
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect(typeof (mergedMessages as any).func).toBe("function");
  });
});

describe("trimMessages can trim", () => {
  const defaultCountTokensByMessageContent = (
    content: MessageContent
  ): number => {
    // treat each message like it adds 3 default tokens at the beginning
    // of the message and at the end of the message. 3 + 4 + 3 = 10 tokens
    // per message.
    const defaultMsgPrefixLen = 3;
    const defaultContentLen = 4;
    const defaultMsgSuffixLen = 3;

    const contentLen = Array.isArray(content)
      ? content.length * defaultContentLen
      : defaultContentLen;

    return defaultMsgPrefixLen + contentLen + defaultMsgSuffixLen;
  };

  const messagesAndTokenCounterFactory = ({
    countTokensByMessageContent = defaultCountTokensByMessageContent,
  } = {}) => {
    const messages = [
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "first",
      }),
      new AIMessage({
        content: [
          { type: "text", text: "This is the FIRST 4 token block." },
          { type: "text", text: "This is the SECOND 4 token block." },
        ],
        id: "second",
      }),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
      new AIMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "fourth",
      }),
    ];

    const dummyTokenCounter = (messages: BaseMessage[]): number => {
      const count = messages.reduce(
        (count, msg) => count + countTokensByMessageContent(msg.content),
        0
      );
      return count;
    };

    return {
      messages,
      dummyTokenCounter,
    };
  };

  it("should not mutate messages", async () => {
    const messages: BaseMessage[] = [
      new HumanMessage({
        content: `My name is Jane Doe.
          this is a long text
          `,
        id: v4(),
      }),
      new HumanMessage({
        content: `My name is Jane Doe.feiowfjoaejfioewaijof ewoif ioawej foiaew iofewi ao
          this is a longer text than the first text.
          `,
        id: v4(),
      }),
    ];

    const repr = JSON.stringify(messages);

    await trimMessages(messages, {
      maxTokens: 14,
      strategy: "last",
      tokenCounter: () => 100,
      allowPartial: true,
    });

    expect(repr).toEqual(JSON.stringify(messages));
  });

  it("should not mutate messages when allowPartial splits a message with strategy first", async () => {
    // One token per character of string content
    const tokenCounter = (msgs: BaseMessage[]) =>
      msgs.reduce(
        (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
        0
      );
    const messages = [
      new HumanMessage({ content: "hi", id: "human" }),
      new AIMessage({
        content: "line one\nline two\nline three",
        id: "ai",
      }),
    ];
    const repr = JSON.stringify(messages);

    const trimmed = await trimMessages(messages, {
      maxTokens: 20,
      strategy: "first",
      allowPartial: true,
      tokenCounter,
    });
    expect(trimmed.map((m) => [m.getType(), m.id, m.content])).toEqual([
      ["human", "human", "hi"],
      ["ai", "ai", "line one\nline two\n"],
    ]);
    expect(JSON.stringify(messages)).toEqual(repr);

    // No part of the message fits, so it is dropped and must stay intact
    const trimmedToFirst = await trimMessages(messages, {
      maxTokens: 4,
      strategy: "first",
      allowPartial: true,
      tokenCounter,
    });
    expect(trimmedToFirst.map((m) => [m.getType(), m.id, m.content])).toEqual([
      ["human", "human", "hi"],
    ]);
    expect(JSON.stringify(messages)).toEqual(repr);
  });

  it("preserves streamed tool arguments when trimming the first lines", async () => {
    const source = new AIMessageChunk({
      content: "one\ntwo",
      tool_call_chunks: [
        {
          type: "tool_call_chunk",
          id: "call",
          index: 0,
          name: "weather",
          args: '{"city":"To',
        },
      ],
    });
    const [trimmed] = await trimMessages([source], {
      strategy: "first",
      allowPartial: true,
      maxTokens: 4,
      tokenCounter: (msgs: BaseMessage[]) =>
        msgs.reduce((n, msg) => n + msg.text.length, 0),
    });
    expect(source.content).toBe("one\ntwo");
    expect(trimmed.content).toBe("one\n");
    if (!AIMessageChunk.isInstance(trimmed)) {
      throw new Error("Expected an AIMessageChunk");
    }
    const result = trimmed.concat(
      new AIMessageChunk({
        content: "",
        tool_call_chunks: [
          { type: "tool_call_chunk", index: 0, args: 'kyo"}' },
        ],
      })
    );
    expect(result.tool_calls?.[0]?.args).toEqual({ city: "Tokyo" });
    expect(result.invalid_tool_calls).toEqual([]);
  });

  it("should not mutate messages if no trimming occurs with strategy last", async () => {
    const trimmer = trimMessages({
      maxTokens: 128000,
      strategy: "last",
      startOn: [HumanMessage],
      endOn: [AIMessage, ToolMessage],
      tokenCounter: () => 1,
    });
    const messages = [
      new HumanMessage({
        content: "Fetch the last 5 emails from Flora Testington's inbox.",
        additional_kwargs: {},
        response_metadata: {},
        id: undefined,
        name: undefined,
      }),
      new AIMessageChunk({
        id: "chatcmpl-abcdefg",
        content: "",
        additional_kwargs: {
          tool_calls: [
            {
              function: {
                name: "getEmails",
                arguments: JSON.stringify({
                  inboxName: "flora@foo.org",
                  amount: 5,
                  folder: "Inbox",
                  searchString: null,
                  from: null,
                  subject: null,
                }),
              },
              id: "foobarbaz",
              index: 0,
              type: "function",
            },
          ],
        },
        response_metadata: {
          usage: {},
        },
        tool_calls: [
          {
            name: "getEmails",
            args: {
              inboxName: "flora@foo.org",
              amount: 5,
              folder: "Inbox",
              searchString: null,
              from: null,
              subject: null,
            },
            id: "foobarbaz",
            type: "tool_call",
          },
        ],
        tool_call_chunks: [
          {
            name: "getEmails",
            args: '{"inboxName":"flora@foo.org","amount":5,"folder":"Inbox","searchString":null,"from":null,"subject":null,"cc":[],"bcc":[]}',
            id: "foobarbaz",
            type: "tool_call_chunk",
          },
        ],
        invalid_tool_calls: [],
        name: undefined,
      }),
      new ToolMessage({
        content: "a whole bunch of emails!",
        name: "getEmails",
        additional_kwargs: {},
        response_metadata: {},
        tool_call_id: "foobarbaz",
        artifact: undefined,
        id: undefined,
        status: undefined,
      }),
    ];
    const trimmedMessages = await trimmer.invoke(messages);
    expect(trimmedMessages).toEqual(messages);
  });

  it("First 30 tokens, not allowing partial messages", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 30,
      tokenCounter: dummyTokenCounter,
      strategy: "first",
    });
    expect(trimmedMessages).toHaveLength(2);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "first",
      }),
    ]);
  });

  it("First 30 tokens, allowing partial messages", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 30,
      tokenCounter: dummyTokenCounter,
      strategy: "first",
      allowPartial: true,
    });

    expect(trimmedMessages).toHaveLength(3);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "first",
      }),
      new AIMessage({
        content: [{ type: "text", text: "This is the FIRST 4 token block." }],
        id: "second",
      }),
    ]);
  });

  it("First 30 tokens, allowing partial messages, have to end on HumanMessage", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 30,
      tokenCounter: dummyTokenCounter,
      strategy: "first",
      allowPartial: true,
      endOn: "human",
    });

    expect(trimmedMessages).toHaveLength(2);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "first",
      }),
    ]);
  });

  it("First tokens, allowing partial messages, have to trim the last 10 characters of the last message", async () => {
    // For the purpose of this test, we'll override the dummy token counter to count characters.
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory({
      countTokensByMessageContent: (content: MessageContent): number =>
        content.length,
    });

    const totalCharacters = messages.reduce(
      (count, msg) => count + msg.content.length,
      0
    );

    const trimmedMessages = await trimMessages(messages, {
      maxTokens: totalCharacters - 10,
      tokenCounter: dummyTokenCounter,
      strategy: "first",
      allowPartial: true,
      textSplitter: (text: string) => text.split(""),
    });

    const trimmedMessagesContent = trimmedMessages.map((msg) => msg.content);
    expect(trimmedMessagesContent).toEqual([
      "This is a 4 token text. The full message is 10 tokens.",
      "This is a 4 token text. The full message is 10 tokens.",
      [
        { type: "text", text: "This is the FIRST 4 token block." },
        { type: "text", text: "This is the SECOND 4 token block." },
      ],
      "This is a 4 token text. The full message is 10 tokens.",
      "This is a 4 token text. The full message is ",
    ]);
  });

  it("Last 30 tokens, including system message, not allowing partial messages", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 30,
      includeSystem: true,
      tokenCounter: dummyTokenCounter,
      strategy: "last",
    });

    expect(trimmedMessages).toHaveLength(3);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
      new AIMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "fourth",
      }),
    ]);
  });

  it("Last 40 tokens, including system message, allowing partial messages", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 40,
      tokenCounter: dummyTokenCounter,
      strategy: "last",
      allowPartial: true,
      includeSystem: true,
    });

    expect(trimmedMessages).toHaveLength(4);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new AIMessage({
        content: [{ type: "text", text: "This is the FIRST 4 token block." }],
        id: "second",
      }),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
      new AIMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "fourth",
      }),
    ]);
  });

  it("Last 30 tokens, including system message, allowing partial messages, end on HumanMessage", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 30,
      tokenCounter: dummyTokenCounter,
      strategy: "last",
      endOn: "human",
      includeSystem: true,
      allowPartial: true,
    });

    expect(trimmedMessages).toHaveLength(3);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new AIMessage({
        content: [{ type: "text", text: "This is the FIRST 4 token block." }],
        id: "second",
      }),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
    ]);
  });

  it("Last 40 tokens, including system message, allowing partial messages, start on HumanMessage", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 40,
      tokenCounter: dummyTokenCounter,
      strategy: "last",
      includeSystem: true,
      allowPartial: true,
      startOn: "human",
    });

    expect(trimmedMessages).toHaveLength(3);
    expect(trimmedMessages).toEqual([
      new SystemMessage(
        "This is a 4 token text. The full message is 10 tokens."
      ),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
      new AIMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "fourth",
      }),
    ]);
  });

  it("can filter (startOn) with message classes", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 40,
      tokenCounter: dummyTokenCounter,
      startOn: [HumanMessage],
    });
    expect(trimmedMessages).toHaveLength(2);
    expect(trimmedMessages).toEqual([
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
      new AIMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "fourth",
      }),
    ]);
  });

  it("can filter (endOn) with message classes", async () => {
    const { messages, dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = await trimMessages(messages, {
      maxTokens: 40,
      tokenCounter: dummyTokenCounter,
      endOn: [HumanMessage],
    });
    expect(trimmedMessages).toHaveLength(3);
    expect(trimmedMessages).toEqual([
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "first",
      }),
      new AIMessage({
        content: [
          { type: "text", text: "This is the FIRST 4 token block." },
          { type: "text", text: "This is the SECOND 4 token block." },
        ],
        id: "second",
      }),
      new HumanMessage({
        content: "This is a 4 token text. The full message is 10 tokens.",
        id: "third",
      }),
    ]);
  });

  it("can return a runnable if empty array is passed", () => {
    const { dummyTokenCounter } = messagesAndTokenCounterFactory();
    const trimmedMessages = trimMessages({
      maxTokens: 40,
      tokenCounter: dummyTokenCounter,
    });
    expect(trimmedMessages).toBeDefined();
    expect(trimmedMessages.lc_namespace).toEqual([
      "langchain_core",
      "runnables",
    ]);
    expect("bound" in trimmedMessages).toBeTruthy();
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect("func" in (trimmedMessages as any).bound).toBeTruthy();
    // `func` is protected, so we need to cast it to any to access it
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect(typeof (trimmedMessages as any).bound.func).toBe("function");
  });

  it("supports a TextSplitter-style object as textSplitter", async () => {
    class FakeTextSplitter {
      separator = " ";

      async splitText(text: string): Promise<string[]> {
        return text
          .split(this.separator)
          .map((w, i, arr) => (i < arr.length - 1 ? `${w} ` : w));
      }
    }
    const messages = [
      new HumanMessage("aaaa bbbb cccc dddd eeee ffff gggg hhhh"),
    ];
    const trimmed = await trimMessages(messages, {
      maxTokens: 4,
      tokenCounter: (msgs) =>
        msgs.reduce(
          (n, m) =>
            n +
            (typeof m.content === "string"
              ? m.content.split(/\s+/).filter(Boolean).length
              : 1),
          0
        ),
      strategy: "first",
      allowPartial: true,
      textSplitter: new FakeTextSplitter(),
    });
    expect(trimmed).toHaveLength(1);
    expect(typeof trimmed[0].content).toBe("string");
  });
});

test("getBufferString can handle complex messages", () => {
  const messageArr1 = [new HumanMessage("Hello there!")];
  const messageArr2 = [
    new AIMessage({
      content: [
        {
          type: "text",
          text: "Hello there!",
        },
      ],
    }),
  ];
  const messageArr3 = [
    new HumanMessage({
      content: [
        {
          type: "image_url",
          image_url: {
            url: "https://example.com/image.jpg",
          },
        },
        {
          type: "image_url",
          image_url: "https://example.com/image.jpg",
        },
      ],
    }),
  ];

  const bufferString1 = getBufferString(messageArr1);
  expect(bufferString1).toBe("Human: Hello there!");

  const bufferString2 = getBufferString(messageArr2);
  // getBufferString now uses the `text` property which extracts only text content
  // from content blocks, producing compact output to avoid token inflation
  expect(bufferString2).toBe("AI: Hello there!");

  const bufferString3 = getBufferString(messageArr3);
  // Image-only content should produce placeholders, not empty string
  expect(bufferString3).toBe("Human: [image][image]");
});

test("getBufferString includes tool_calls for AI messages", () => {
  const toolCalls = [
    { name: "get_weather", args: { city: "NYC" }, id: "call_123" },
  ];

  const messageWithToolCalls = new AIMessage({
    content: "Let me check the weather for you.",
    tool_calls: toolCalls,
  });

  const messageWithFunctionCall = new AIMessage({
    content: "Let me check the weather.",
    additional_kwargs: {
      function_call: { name: "get_weather", arguments: '{"city": "NYC"}' },
    },
  });

  const messageWithoutTools = new AIMessage({
    content: "The weather is sunny!",
  });

  // AI message with tool_calls should include them in output
  const bufferWithToolCalls = getBufferString([messageWithToolCalls]);
  expect(bufferWithToolCalls).toBe(
    `AI: Let me check the weather for you.${JSON.stringify(toolCalls)}`
  );

  // AI message with legacy function_call should include it
  const bufferWithFunctionCall = getBufferString([messageWithFunctionCall]);
  expect(bufferWithFunctionCall).toContain("AI: Let me check the weather.");
  expect(bufferWithFunctionCall).toContain("get_weather");

  // AI message without tools should not have tool info
  const bufferWithoutTools = getBufferString([messageWithoutTools]);
  expect(bufferWithoutTools).toBe("AI: The weather is sunny!");
});

test("getBufferString abbreviates long tool-call IDs without changing messages", () => {
  const longId = `call_${"thought_signature".repeat(100)}`;
  const boundaryId = "b".repeat(64);
  const toolCalls = [
    { name: "search", args: { query: "weather" }, id: longId },
    { name: "search", args: {}, id: boundaryId },
  ];
  const aiMessage = new AIMessage({
    content: "calling",
    tool_calls: toolCalls,
  });
  const result = new ToolMessage({ content: "result", tool_call_id: longId });

  const rendered = getBufferString([aiMessage, result]);

  expect(rendered).toContain(`${longId.slice(0, 64)}...`);
  expect(rendered).not.toContain(longId);
  expect(rendered).toContain(boundaryId);
  expect(rendered).toContain("Tool: result");
  expect(aiMessage.tool_calls?.[0].id).toBe(longId);
  expect(toolCalls[0].id).toBe(longId);
  expect(result.tool_call_id).toBe(longId);
});

test("getBufferString uses text property to avoid metadata inflation", () => {
  // Create messages with metadata that would inflate str() representation
  const messages = [
    new HumanMessage("What is the weather in NYC?"),
    new AIMessage({
      content: "Let me check the weather for you.",
      tool_calls: [
        { name: "get_weather", args: { city: "NYC" }, id: "call_123" },
      ],
    }),
    new ToolMessage({
      content: "72F and sunny",
      tool_call_id: "call_123",
      name: "get_weather",
    }),
    new AIMessage({
      content: "It is 72F and sunny in NYC!",
    }),
  ];

  const bufferString = getBufferString(messages);

  // Should produce compact output
  expect(bufferString).toContain("Human: What is the weather in NYC?");
  expect(bufferString).toContain("AI: Let me check the weather for you.");
  expect(bufferString).toContain("get_weather");
  expect(bufferString).toContain("Tool: get_weather, 72F and sunny");
  expect(bufferString).toContain("AI: It is 72F and sunny in NYC!");

  // Should NOT contain metadata fields that would be in JSON.stringify
  expect(bufferString).not.toContain("usage_metadata");
  expect(bufferString).not.toContain("response_metadata");
  expect(bufferString).not.toContain("additional_kwargs");
});

test("getBufferString preserves non-text content block placeholders", () => {
  // image and image_url -> [image]
  const imgMsg = new HumanMessage({
    content: [
      { type: "image", source: { type: "base64", data: "abc" } },
      {
        type: "image_url",
        image_url: { url: "https://example.com/img.png" },
      },
    ],
  });
  expect(getBufferString([imgMsg])).toBe("Human: [image][image]");

  // audio and input_audio -> [audio]
  const audioMsg = new HumanMessage({
    content: [
      { type: "audio", source: { type: "base64", data: "abc" } },
      { type: "input_audio", data: "abc", format: "wav" },
    ],
  });
  expect(getBufferString([audioMsg])).toBe("Human: [audio][audio]");

  // video -> [video]
  const videoMsg = new HumanMessage({
    content: [{ type: "video", source: { type: "base64", data: "abc" } }],
  });
  expect(getBufferString([videoMsg])).toBe("Human: [video]");

  // file -> [file]
  const fileMsg = new HumanMessage({
    content: [
      {
        type: "file",
        source: { type: "base64", data: "abc" },
        mimeType: "application/pdf",
      },
    ],
  });
  expect(getBufferString([fileMsg])).toBe("Human: [file]");

  // text-plain -> extracts text
  const textPlainMsg = new HumanMessage({
    content: [{ type: "text-plain", text: "hello world" }],
  });
  expect(getBufferString([textPlainMsg])).toBe("Human: hello world");

  // reasoning -> excluded (empty string, filtered out)
  const reasoningMsg = new AIMessage({
    content: [
      { type: "reasoning", reasoning: "thinking..." },
      { type: "text", text: "answer" },
    ],
  });
  expect(getBufferString([reasoningMsg])).toBe("AI: answer");

  // Mixed content: text + multimodal
  const mixedMsg = new HumanMessage({
    content: [
      { type: "text", text: "Look at this: " },
      { type: "image", source: { type: "base64", data: "abc" } },
      { type: "text", text: " and listen to this: " },
      { type: "audio", source: { type: "base64", data: "def" } },
    ],
  });
  expect(getBufferString([mixedMsg])).toBe(
    "Human: Look at this: [image] and listen to this: [audio]"
  );
});

describe("chat message conversions", () => {
  it("can convert a chat message to a stored message and back", () => {
    const originalMessages = [
      new ChatMessage("I'm a generic message!", "human"),
      new HumanMessage("I'm a human message!"),
    ];

    const storedMessages = mapChatMessagesToStoredMessages(originalMessages);

    const convertedBackMessages =
      mapStoredMessagesToChatMessages(storedMessages);

    expect(convertedBackMessages).toEqual(originalMessages);
  });
});
