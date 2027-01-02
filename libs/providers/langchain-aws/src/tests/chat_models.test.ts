import {
  SystemMessage,
  HumanMessage,
  AIMessage,
  AIMessageChunk,
  ToolMessage,
  BaseMessage,
  BaseMessageChunk,
} from "@langchain/core/messages";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { concat } from "@langchain/core/utils/stream";
import type { ChatGenerationChunk } from "@langchain/core/outputs";
import {
  ConversationRole as BedrockConversationRole,
  BedrockRuntimeClient,
  type Message as BedrockMessage,
  type SystemContentBlock as BedrockSystemContentBlock,
  ServiceTierType,
  AccessDeniedException,
  ModelNotReadyException,
  ServiceUnavailableException,
  ThrottlingException,
  ValidationException,
} from "@aws-sdk/client-bedrock-runtime";
import { z } from "zod/v3";
import { describe, expect, test, it, vi } from "vitest";
import { convertToConverseMessages } from "../utils/message_inputs.js";
import { handleConverseStreamContentBlockDelta } from "../utils/message_outputs.js";
import { ChatBedrockConverse } from "../chat_models.js";
import { load } from "@langchain/core/load";
import { OutputParserException } from "@langchain/core/output_parsers";

describe("Bedrock retry safeguards", () => {
  const baseConstructorArgs = {
    region: "us-east-1",
    credentials: {
      secretAccessKey: "test-secret-key",
      accessKeyId: "test-access-key",
    },
    model: "anthropic.claude-haiku-4-5-20251001-v1:0",
  };

  test("disables SDK retries by default", async () => {
    const model = new ChatBedrockConverse(baseConstructorArgs);

    await expect(model.client.config.maxAttempts()).resolves.toBe(1);
  });

  test.each([4, async () => 5])(
    "preserves explicit SDK maxAttempts %s",
    async (maxAttempts) => {
      const model = new ChatBedrockConverse({
        ...baseConstructorArgs,
        clientOptions: { maxAttempts },
      });

      await expect(model.client.config.maxAttempts()).resolves.toBe(
        typeof maxAttempts === "number" ? maxAttempts : 5
      );
    }
  );

  test("leaves an injected client's retry configuration unchanged", async () => {
    const client = new BedrockRuntimeClient({
      ...baseConstructorArgs,
      maxAttempts: 4,
    });
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      client,
      clientOptions: { maxAttempts: 2 },
    });

    expect(model.client).toBe(client);
    await expect(client.config.maxAttempts()).resolves.toBe(4);
  });

  const errorCases = [
    {
      name: "400 ValidationException",
      createError: () =>
        new ValidationException({
          message: "Invalid request",
          $metadata: { httpStatusCode: 400 },
        }),
      sends: 1,
    },
    {
      name: "403 AccessDeniedException",
      createError: () =>
        new AccessDeniedException({
          message: "Access denied",
          $metadata: { httpStatusCode: 403 },
        }),
      sends: 1,
    },
    {
      name: "content-filter error without HTTP status",
      createError: () => new Error("Blocked by the content filtering policy"),
      sends: 1,
    },
    {
      name: "ThrottlingException",
      createError: () =>
        new ThrottlingException({
          message: "Too many requests",
          $metadata: { httpStatusCode: 429 },
        }),
      sends: 3,
    },
    {
      name: "ModelNotReadyException",
      createError: () =>
        new ModelNotReadyException({
          message: "Model not ready",
          $metadata: { httpStatusCode: 429 },
        }),
      sends: 3,
    },
    {
      name: "503 ServiceUnavailableException",
      createError: () =>
        new ServiceUnavailableException({
          message: "Service unavailable",
          $metadata: { httpStatusCode: 503 },
        }),
      sends: 3,
    },
    {
      name: "plain object 400 error",
      createError: () => ({
        message: "Invalid request",
        $metadata: { httpStatusCode: 400 },
      }),
      sends: 1,
    },
    {
      name: "plain object content-filter error",
      createError: () => ({
        Message: "Blocked by the content filtering policy",
      }),
      sends: 1,
    },
    {
      name: "unknown metadata-only 429",
      createError: () => ({
        message: "Too many requests",
        $metadata: { httpStatusCode: 429 },
      }),
      sends: 1,
    },
  ];

  describe.each(["invoke", "legacy stream", "event stream"])(
    "%s",
    (operation) => {
      test.each(errorCases)(
        "$name makes $sends send(s) with maxRetries: 2",
        async ({ createError, sends }) => {
          vi.useFakeTimers();
          try {
            const error = createError();
            const mockSend = vi.fn().mockRejectedValue(error);
            const model = new ChatBedrockConverse({
              ...baseConstructorArgs,
              client: { send: mockSend } as unknown as BedrockRuntimeClient,
              maxRetries: 2,
            });
            const result = (async () => {
              if (operation === "invoke") {
                await model.invoke([new HumanMessage("Hello")]);
                return;
              }
              const stream =
                operation === "legacy stream"
                  ? model._streamResponseChunks([new HumanMessage("Hello")], {})
                  : model._streamChatModelEvents(
                      [new HumanMessage("Hello")],
                      {}
                    );
              for await (const _chunk of stream) {
                continue;
              }
            })();
            const assertion = expect(result).rejects.toMatchObject({
              message: "message" in error ? error.message : error.Message,
            });
            await vi.runAllTimersAsync();
            await assertion;

            expect(mockSend).toHaveBeenCalledTimes(sends);
          } finally {
            vi.useRealTimers();
          }
        }
      );
    }
  );
});

describe("convertToConverseMessages", () => {
  const testCases: {
    name: string;
    input: BaseMessage[];
    output: {
      converseMessages: BedrockMessage[];
      converseSystem: BedrockSystemContentBlock[];
    };
  }[] = [
    {
      name: "empty input",
      input: [],
      output: {
        converseMessages: [],
        converseSystem: [],
      },
    },
    {
      name: "simple messages",
      input: [
        new SystemMessage("You're an advanced AI assistant."),
        new HumanMessage(
          "What's the weather like today in Berkeley, CA? Use weather.com to check."
        ),
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "retrieverTool",
              args: {
                url: "https://weather.com",
              },
              id: "123_retriever_tool",
            },
          ],
        }),
        new ToolMessage({
          tool_call_id: "123_retriever_tool",
          content: "The weather in Berkeley, CA is 70 degrees and sunny.",
        }),
      ],
      output: {
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What's the weather like today in Berkeley, CA? Use weather.com to check.",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                toolUse: {
                  name: "retrieverTool",
                  toolUseId: "123_retriever_tool",
                  input: {
                    url: "https://weather.com",
                  },
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "123_retriever_tool",
                  content: [
                    {
                      text: "The weather in Berkeley, CA is 70 degrees and sunny.",
                    },
                  ],
                },
              },
            ],
          },
        ],
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
        ],
      },
    },
    {
      name: "prompt caching",
      input: [
        new SystemMessage({
          content: [
            { type: "text", text: "You're an advanced AI assistant." },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
              },
            },
            {
              type: "text",
              text: "Answer the user's questions using your own knowledge or provided tool.",
            },
          ],
        }),
        new HumanMessage({
          content: [
            {
              type: "text",
              text: "What is the capital of France?",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
              },
            },
            {
              type: "text",
              text: "And what is the capital of Germany?",
            },
          ],
        }),
        new AIMessage({
          content: [
            {
              type: "text",
              text: "Sure! The capital of France is Paris.",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
              },
            },
            {
              type: "text",
              text: "The capital of Germany is Berlin.",
            },
          ],
        }),
        new ToolMessage({
          content: [
            {
              type: "text",
              text: "long text...",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
              },
            },
          ],
          tool_call_id: "long_content_tool",
        }),
      ],
      output: {
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What is the capital of France?",
              },
              {
                cachePoint: {
                  type: "default",
                },
              },
              {
                text: "And what is the capital of Germany?",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                text: "Sure! The capital of France is Paris.",
              },
              {
                cachePoint: {
                  type: "default",
                },
              },
              {
                text: "The capital of Germany is Berlin.",
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "long_content_tool",
                  content: [
                    {
                      text: "long text...",
                    },
                  ],
                },
              },
              {
                cachePoint: {
                  type: "default",
                },
              },
            ],
          },
        ],
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
          {
            cachePoint: {
              type: "default",
            },
          },
          {
            text: "Answer the user's questions using your own knowledge or provided tool.",
          },
        ],
      },
    },
    {
      name: "prompt caching with cache point ttl",
      input: [
        new SystemMessage({
          content: [
            { type: "text", text: "You're an advanced AI assistant." },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
                ttl: "1h",
              },
            },
          ],
        }),
        new HumanMessage({
          content: [
            {
              type: "text",
              text: "Summarize this long policy.",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
                ttl: "1h",
              },
            },
          ],
        }),
        new AIMessage({
          content: [
            {
              type: "text",
              text: "Here is a concise summary.",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
                ttl: "5m",
              },
            },
          ],
        }),
        new ToolMessage({
          content: [
            {
              type: "text",
              text: "long tool result...",
            },
            {
              type: "cache_point",
              cachePoint: {
                type: "default",
                ttl: "1h",
              },
            },
          ],
          tool_call_id: "long_policy_tool",
        }),
      ],
      output: {
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "Summarize this long policy.",
              },
              {
                cachePoint: {
                  type: "default",
                  ttl: "1h",
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                text: "Here is a concise summary.",
              },
              {
                cachePoint: {
                  type: "default",
                  ttl: "5m",
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "long_policy_tool",
                  content: [
                    {
                      text: "long tool result...",
                    },
                  ],
                },
              },
              {
                cachePoint: {
                  type: "default",
                  ttl: "1h",
                },
              },
            ],
          },
        ],
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
          {
            cachePoint: {
              type: "default",
              ttl: "1h",
            },
          },
        ],
      },
    },
    {
      name: "consecutive user tool messages",
      input: [
        new SystemMessage("You're an advanced AI assistant."),
        new HumanMessage(
          "What's the weather like today in Berkeley, CA and in Paris, France? Use weather.com to check."
        ),
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "retrieverTool",
              args: {
                url: "https://weather.com",
              },
              id: "123_retriever_tool",
            },
            {
              name: "retrieverTool",
              args: {
                url: "https://weather.com",
              },
              id: "456_retriever_tool",
            },
          ],
        }),
        new ToolMessage({
          tool_call_id: "123_retriever_tool",
          content: "The weather in Berkeley, CA is 70 degrees and sunny.",
        }),
        new ToolMessage({
          tool_call_id: "456_retriever_tool",
          content: "The weather in Paris, France is perfect.",
        }),
        new HumanMessage(
          "What's the weather like today in Berkeley, CA and in Paris, France? Use meteofrance.com to check."
        ),
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "retrieverTool",
              args: {
                url: "https://meteofrance.com",
              },
              id: "321_retriever_tool",
            },
            {
              name: "retrieverTool",
              args: {
                url: "https://meteofrance.com",
              },
              id: "654_retriever_tool",
            },
          ],
        }),
        new ToolMessage({
          tool_call_id: "321_retriever_tool",
          content: "Why don't you check yourself?",
        }),
        new ToolMessage({
          tool_call_id: "654_retriever_tool",
          content: "The weather in Paris, France is horrible.",
        }),
      ],
      output: {
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
        ],
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What's the weather like today in Berkeley, CA and in Paris, France? Use weather.com to check.",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                toolUse: {
                  name: "retrieverTool",
                  toolUseId: "123_retriever_tool",
                  input: {
                    url: "https://weather.com",
                  },
                },
              },
              {
                toolUse: {
                  name: "retrieverTool",
                  toolUseId: "456_retriever_tool",
                  input: {
                    url: "https://weather.com",
                  },
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "123_retriever_tool",
                  content: [
                    {
                      text: "The weather in Berkeley, CA is 70 degrees and sunny.",
                    },
                  ],
                },
              },
              {
                toolResult: {
                  toolUseId: "456_retriever_tool",
                  content: [
                    {
                      text: "The weather in Paris, France is perfect.",
                    },
                  ],
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What's the weather like today in Berkeley, CA and in Paris, France? Use meteofrance.com to check.",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                toolUse: {
                  name: "retrieverTool",
                  toolUseId: "321_retriever_tool",
                  input: {
                    url: "https://meteofrance.com",
                  },
                },
              },
              {
                toolUse: {
                  name: "retrieverTool",
                  toolUseId: "654_retriever_tool",
                  input: {
                    url: "https://meteofrance.com",
                  },
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "321_retriever_tool",
                  content: [
                    {
                      text: "Why don't you check yourself?",
                    },
                  ],
                },
              },
              {
                toolResult: {
                  toolUseId: "654_retriever_tool",
                  content: [
                    {
                      text: "The weather in Paris, France is horrible.",
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    },
    {
      name: "standard v1 format with tool_call blocks (e.g., from Anthropic provider)",
      input: [
        new SystemMessage("You're an advanced AI assistant."),
        new HumanMessage("What's the weather in SF?"),
        new AIMessage({
          content: [
            { type: "text", text: "Let me check the weather for you." },
            {
              type: "tool_call",
              id: "call_123",
              name: "get_weather",
              args: { location: "San Francisco" },
            },
          ],
          response_metadata: {
            output_version: "v1",
            model_provider: "anthropic",
          },
        }),
        new ToolMessage({
          tool_call_id: "call_123",
          content: "72°F and sunny",
        }),
      ],
      output: {
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
        ],
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What's the weather in SF?",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                text: "Let me check the weather for you.",
              },
              {
                toolUse: {
                  toolUseId: "call_123",
                  name: "get_weather",
                  input: { location: "San Francisco" },
                },
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                toolResult: {
                  toolUseId: "call_123",
                  content: [
                    {
                      text: "72°F and sunny",
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    },
    {
      name: "standard v1 format with reasoning blocks (e.g., from Anthropic provider)",
      input: [
        new SystemMessage("You're an advanced AI assistant."),
        new HumanMessage("What is 2+2?"),
        new AIMessage({
          content: [
            {
              type: "reasoning",
              reasoning: "I need to add 2 and 2 together.",
            },
            { type: "text", text: "The answer is 4." },
          ],
          response_metadata: {
            output_version: "v1",
            model_provider: "anthropic",
          },
        }),
        new HumanMessage("Thanks! What about 3+3?"),
      ],
      output: {
        converseSystem: [
          {
            text: "You're an advanced AI assistant.",
          },
        ],
        converseMessages: [
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "What is 2+2?",
              },
            ],
          },
          {
            role: BedrockConversationRole.ASSISTANT,
            content: [
              {
                reasoningContent: {
                  reasoningText: {
                    text: "I need to add 2 and 2 together.",
                  },
                },
              },
              {
                text: "The answer is 4.",
              },
            ],
          },
          {
            role: BedrockConversationRole.USER,
            content: [
              {
                text: "Thanks! What about 3+3?",
              },
            ],
          },
        ],
      },
    },
  ];

  it.each(testCases.map((tc) => [tc.name, tc]))(
    "convertToConverseMessages: case %s",
    (_, tc) => {
      const { converseMessages, converseSystem } = convertToConverseMessages(
        tc.input
      );
      expect(converseMessages).toEqual(tc.output.converseMessages);
      expect(converseSystem).toEqual(tc.output.converseSystem);
    }
  );
});

describe("reasoning content replay", () => {
  it("replays signature-only standard reasoning and preserves tool use", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning",
            reasoning: "",
            signature: "opaque-signature",
            index: 0,
          },
        ],
        tool_calls: [
          {
            id: "tool-call-1",
            name: "get_weather",
            args: { location: "San Francisco" },
          },
        ],
      }),
      new ToolMessage({
        tool_call_id: "tool-call-1",
        content: "72°F and sunny",
      }),
    ]);

    expect(result.converseMessages).toEqual([
      {
        role: "assistant",
        content: [
          {
            reasoningContent: {
              reasoningText: {
                text: "",
                signature: "opaque-signature",
              },
            },
          },
          {
            toolUse: {
              toolUseId: "tool-call-1",
              name: "get_weather",
              input: { location: "San Francisco" },
            },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            toolResult: {
              toolUseId: "tool-call-1",
              content: [{ text: "72°F and sunny" }],
            },
          },
        ],
      },
    ]);
  });

  it("replays signature-only legacy provider-native reasoning", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning_content",
            reasoningText: {
              text: "",
              signature: "opaque-signature",
            },
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("replays legacy provider-native reasoning that has a signature but no text field", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning_content",
            reasoningText: {
              signature: "opaque-signature",
            },
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("omits unsigned empty standard reasoning", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "" },
          { type: "text", text: "The answer is 4." },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      { text: "The answer is 4." },
    ]);
  });

  it("omits unsigned empty legacy provider-native reasoning", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning_content", reasoningText: { text: "" } },
          { type: "text", text: "The answer is 4." },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      { text: "The answer is 4." },
    ]);
  });

  it("drops whitespace after signed empty reasoning instead of merging it in", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "", signature: "opaque-signature" },
          { type: "text", text: "\n\n" },
        ],
        tool_calls: [{ id: "tool-call-1", name: "get_weather", args: {} }],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: { text: "", signature: "opaque-signature" },
        },
      },
      { toolUse: { toolUseId: "tool-call-1", name: "get_weather", input: {} } },
    ]);
  });

  it("still merges whitespace into the previous text block", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "text", text: "Checking." },
          { type: "text", text: "\n\n" },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      { text: "Checking.\n\n" },
    ]);
  });

  it("joins split standard reasoning so the signature covers its text", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "Let me " },
          { type: "reasoning", reasoning: "think.", signature: "sig" },
          { type: "text", text: "Answer" },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: { text: "Let me think.", signature: "sig" },
        },
      },
      { text: "Answer" },
    ]);
  });

  it("keeps separately signed reasoning blocks apart", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "First.", signature: "sig-1" },
          { type: "reasoning", reasoning: "Second.", signature: "sig-2" },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: { text: "First.", signature: "sig-1" },
        },
      },
      {
        reasoningContent: {
          reasoningText: { text: "Second.", signature: "sig-2" },
        },
      },
    ]);
  });

  it("treats an empty signature as unsigned", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "", signature: "" },
          { type: "text", text: "The answer is 4." },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      { text: "The answer is 4." },
    ]);
  });

  it("replays standard reasoning without an output version", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning",
            reasoning: "Reasoning summary",
            signature: "opaque-signature",
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "Reasoning summary",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("preserves redacted provider reasoning", () => {
    const redactedContent = Buffer.from("redacted-reasoning");
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning_content",
            redactedContent: redactedContent.toString("base64"),
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          redactedContent,
        },
      },
    ]);
  });

  it("combines streamed redacted reasoning bytes before replay", () => {
    const firstFragment = Buffer.from("a");
    const secondFragment = Buffer.from("bc");
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning_content",
            redactedContent: firstFragment.toString("base64"),
          },
          {
            type: "reasoning_content",
            redactedContent: secondFragment.toString("base64"),
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          redactedContent: Buffer.concat([firstFragment, secondFragment]),
        },
      },
    ]);
  });

  it("replays legacy provider-native reasoning", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning_content",
            reasoningText: {
              text: "Reasoning summary",
              signature: "opaque-signature",
            },
          },
        ],
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "Reasoning summary",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("unwraps legacy redacted Bedrock reasoning from standard content", () => {
    const redactedContent = Buffer.from("redacted-reasoning");
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "non_standard",
            value: {
              reasoningContent: {
                redactedContent,
              },
            },
          },
        ],
        response_metadata: {
          output_version: "v1",
          model_provider: "bedrock-converse",
        },
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          redactedContent,
        },
      },
    ]);
  });

  it("unwraps complete legacy Bedrock reasoning from standard content", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "non_standard",
            value: {
              type: "reasoning_content",
              reasoningText: {
                text: "Reasoning summary",
                signature: "opaque-signature",
              },
            },
          },
        ],
        response_metadata: {
          output_version: "v1",
          model_provider: "bedrock-converse",
        },
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "Reasoning summary",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("replays signature-only standard reasoning from v1 messages", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "reasoning",
            reasoning: "",
            signature: "opaque-signature",
          },
        ],
        response_metadata: {
          output_version: "v1",
          model_provider: "bedrock-converse",
        },
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("replays legacy Bedrock reasoning with a signature but no text field from v1 messages", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          {
            type: "non_standard",
            value: {
              type: "reasoning_content",
              reasoningText: {
                signature: "opaque-signature",
              },
            },
          },
        ],
        response_metadata: {
          output_version: "v1",
          model_provider: "bedrock-converse",
        },
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      {
        reasoningContent: {
          reasoningText: {
            text: "",
            signature: "opaque-signature",
          },
        },
      },
    ]);
  });

  it("omits unsigned empty standard reasoning from v1 messages", () => {
    const result = convertToConverseMessages([
      new AIMessage({
        content: [
          { type: "reasoning", reasoning: "" },
          { type: "text", text: "The answer is 4." },
        ],
        response_metadata: {
          output_version: "v1",
          model_provider: "bedrock-converse",
        },
      }),
    ]);

    expect(result.converseMessages[0].content).toEqual([
      { text: "The answer is 4." },
    ]);
  });
});

test("Streaming supports empty string chunks", async () => {
  const contentBlocks = [
    {
      contentBlockIndex: 0,
      delta: {
        text: "Hello",
      },
    },
    {
      contentBlockIndex: 0,
      delta: {
        text: "",
      },
    },
    {
      contentBlockIndex: 0,
      delta: {
        text: " ",
      },
    },
    {
      contentBlockIndex: 0,
      delta: {
        text: "world!",
      },
    },
  ];

  let finalChunk: BaseMessageChunk | undefined;
  for (const block of contentBlocks) {
    const chunk = handleConverseStreamContentBlockDelta(block).message;
    finalChunk = !finalChunk ? chunk : concat(finalChunk, chunk);
  }

  expect(finalChunk).toBeDefined();
  if (!finalChunk) return;
  expect(finalChunk.content).toBe("Hello world!");
});

test("Streaming throws when Bedrock stream stalls between chunks", async () => {
  vi.useFakeTimers();
  try {
    let aborted = false;
    const mockSend = vi
      .fn()
      .mockImplementation(
        (_command: unknown, options?: { abortSignal?: AbortSignal }) => {
          options?.abortSignal?.addEventListener("abort", () => {
            aborted = true;
          });
          return Promise.resolve({
            stream: (async function* () {
              await new Promise<never>(() => {});
              yield {};
            })(),
          });
        }
      );

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      region: "us-east-1",
      credentials: {
        secretAccessKey: "test-secret-key",
        accessKeyId: "test-access-key",
      },
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      client: mockClient,
      streamIdleTimeout: 50,
    });

    const consume = (async () => {
      for await (const chunk of model._streamResponseChunks(
        [new HumanMessage("Hello")],
        {}
      )) {
        expect(chunk).toBeDefined();
      }
    })();

    const expectation = expect(consume).rejects.toThrow(
      "Bedrock Converse timed out after 50 ms while waiting for the next chunk."
    );

    await vi.advanceTimersByTimeAsync(50);
    await expectation;
    await expect(consume).rejects.toHaveProperty(
      "lc_error_code",
      "MODEL_STREAM_TIMEOUT"
    );
    expect(aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("Streaming throws when Bedrock never responds to the initial request", async () => {
  vi.useFakeTimers();
  try {
    let aborted = false;
    const mockSend = vi
      .fn()
      .mockImplementation(
        (_command: unknown, options?: { abortSignal?: AbortSignal }) => {
          options?.abortSignal?.addEventListener("abort", () => {
            aborted = true;
          });
          return new Promise<never>(() => {});
        }
      );

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      region: "us-east-1",
      credentials: {
        secretAccessKey: "test-secret-key",
        accessKeyId: "test-access-key",
      },
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      client: mockClient,
      streamIdleTimeout: 50,
    });

    const consume = (async () => {
      for await (const chunk of model._streamResponseChunks(
        [new HumanMessage("Hello")],
        {}
      )) {
        expect(chunk).toBeDefined();
      }
    })();

    const expectation = expect(consume).rejects.toThrow(
      "Bedrock Converse timed out after 50 ms while waiting for the initial response."
    );

    await vi.advanceTimersByTimeAsync(50);
    await expectation;
    await expect(consume).rejects.toHaveProperty(
      "lc_error_code",
      "MODEL_STREAM_TIMEOUT"
    );
    expect(aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("Streaming resets idle timeout after each Bedrock stream chunk", async () => {
  vi.useFakeTimers();
  try {
    const mockSend = vi.fn().mockResolvedValue({
      stream: (async function* () {
        await new Promise((resolve) => setTimeout(resolve, 25));
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: {
              text: "Hel",
            },
          },
        };
        await new Promise((resolve) => setTimeout(resolve, 25));
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: {
              text: "lo",
            },
          },
        };
      })(),
    });

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      region: "us-east-1",
      credentials: {
        secretAccessKey: "test-secret-key",
        accessKeyId: "test-access-key",
      },
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      client: mockClient,
      streamIdleTimeout: 50,
    });

    const consume = (async () => {
      const chunks = [];
      for await (const chunk of model._streamResponseChunks(
        [new HumanMessage("Hello")],
        {}
      )) {
        chunks.push(chunk);
      }
      return chunks;
    })();

    await vi.advanceTimersByTimeAsync(25);
    await vi.advanceTimersByTimeAsync(25);

    const chunks = await consume;
    expect(chunks.map((chunk) => chunk.text).join("")).toBe("Hello");
  } finally {
    vi.useRealTimers();
  }
});

test("Streaming emits tool call start chunks via handleLLMNewToken", async () => {
  const mockSend = vi.fn().mockResolvedValue({
    stream: (async function* () {
      yield {
        contentBlockStart: {
          contentBlockIndex: 0,
          start: {
            toolUse: {
              name: "get_weather",
              toolUseId: "tooluse_123",
            },
          },
        },
      };
      yield {
        contentBlockDelta: {
          contentBlockIndex: 0,
          delta: {
            toolUse: {
              input: '{"location":"London"}',
            },
          },
        },
      };
    })(),
  });

  const mockClient = {
    send: mockSend,
  } as unknown as BedrockRuntimeClient;

  const model = new ChatBedrockConverse({
    region: "us-east-1",
    credentials: {
      secretAccessKey: "test-secret-key",
      accessKeyId: "test-access-key",
    },
    model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    client: mockClient,
  });

  const handleLLMNewToken = vi.fn();
  const runManager = {
    handleLLMNewToken,
  } as unknown as CallbackManagerForLLMRun;

  const chunks = [];
  for await (const chunk of model._streamResponseChunks(
    [new HumanMessage("Get the weather for London")],
    {},
    runManager
  )) {
    chunks.push(chunk);
  }

  expect(chunks).toHaveLength(2);
  expect(handleLLMNewToken).toHaveBeenCalledTimes(2);

  const firstCallbackFields = handleLLMNewToken.mock.calls[0][5] as {
    chunk: { message: AIMessageChunk };
  };
  expect(firstCallbackFields.chunk.message.tool_call_chunks).toEqual([
    {
      id: "tooluse_123",
      index: 0,
      name: "get_weather",
      type: "tool_call_chunk",
    },
  ]);

  const secondCallbackFields = handleLLMNewToken.mock.calls[1][5] as {
    chunk: { message: AIMessageChunk };
  };
  expect(secondCallbackFields.chunk.message.tool_call_chunks).toEqual([
    {
      args: '{"location":"London"}',
      index: 0,
      type: "tool_call_chunk",
    },
  ]);
});

describe("video content block conversion", () => {
  test("converts multimodal video block with base64 data", () => {
    const videoData = btoa("fake-video-bytes");
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          { type: "text", text: "Describe this video" },
          {
            type: "video",
            mimeType: "video/mp4",
            data: videoData,
          },
        ],
      }),
    ]);

    expect(result.converseMessages).toHaveLength(1);
    const content = result.converseMessages[0].content!;
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ text: "Describe this video" });
    expect(content[1]).toHaveProperty("video");
    expect(content[1].video?.format).toBe("mp4");
    expect(content[1].video?.source?.bytes).toBeInstanceOf(Uint8Array);
  });

  test("converts multimodal video block with Uint8Array data", () => {
    const videoBytes = new Uint8Array([1, 2, 3, 4]);
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "video",
            mimeType: "video/webm",
            data: videoBytes,
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("video");
    expect(content[0].video?.format).toBe("webm");
    expect(content[0].video?.source?.bytes).toBe(videoBytes);
  });

  test("passes through native Bedrock video block", () => {
    const videoSource = {
      bytes: new Uint8Array([1, 2, 3]),
    };
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "video",
            video: {
              format: "mp4",
              source: videoSource,
            },
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("video");
    expect(content[0].video?.format).toBe("mp4");
    expect(content[0].video?.source).toBe(videoSource);
  });

  test("converts video block with S3 fileId", () => {
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "video",
            mimeType: "video/mp4",
            fileId: "s3://my-bucket/my-video.mp4",
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("video");
    expect(content[0].video?.format).toBe("mp4");
    expect(content[0].video?.source?.s3Location?.uri).toBe(
      "s3://my-bucket/my-video.mp4"
    );
  });
});

describe("audio content block conversion", () => {
  test("converts multimodal audio block with base64 data", () => {
    const audioData = btoa("fake-audio-bytes");
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          { type: "text", text: "Transcribe this audio" },
          {
            type: "audio",
            mimeType: "audio/mp3",
            data: audioData,
          },
        ],
      }),
    ]);

    expect(result.converseMessages).toHaveLength(1);
    const content = result.converseMessages[0].content!;
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ text: "Transcribe this audio" });
    expect(content[1]).toHaveProperty("audio");
    expect(content[1].audio?.format).toBe("mp3");
    expect(content[1].audio?.source?.bytes).toBeInstanceOf(Uint8Array);
  });

  test("converts multimodal audio block with Uint8Array data", () => {
    const audioBytes = new Uint8Array([1, 2, 3, 4]);
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "audio",
            mimeType: "audio/wav",
            data: audioBytes,
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("audio");
    expect(content[0].audio?.format).toBe("wav");
    expect(content[0].audio?.source?.bytes).toBe(audioBytes);
  });

  test("passes through native Bedrock audio block", () => {
    const audioSource = {
      bytes: new Uint8Array([1, 2, 3]),
    };
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "audio",
            audio: {
              format: "flac",
              source: audioSource,
            },
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("audio");
    expect(content[0].audio?.format).toBe("flac");
    expect(content[0].audio?.source).toBe(audioSource);
  });

  test("converts audio block with S3 fileId", () => {
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "audio",
            mimeType: "audio/mp3",
            fileId: "s3://my-bucket/my-audio.mp3",
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0]).toHaveProperty("audio");
    expect(content[0].audio?.format).toBe("mp3");
    expect(content[0].audio?.source?.s3Location?.uri).toBe(
      "s3://my-bucket/my-audio.mp3"
    );
  });
});

describe("applicationInferenceProfile parameter", () => {
  const baseConstructorArgs = {
    region: "us-east-1",
    maxRetries: 0,
    credentials: {
      secretAccessKey: "test-secret-key",
      accessKeyId: "test-access-key",
    },
  };

  it("should initialize applicationInferenceProfile from constructor", () => {
    const testArn =
      "arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/test-profile";
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      applicationInferenceProfile: testArn,
    });
    expect(model.model).toBe("anthropic.claude-haiku-4-5-20251001-v1:0");
    expect(model.applicationInferenceProfile).toBe(testArn);
  });

  it("should be undefined when not provided in constructor", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    });

    expect(model.model).toBe("anthropic.claude-haiku-4-5-20251001-v1:0");
    expect(model.applicationInferenceProfile).toBeUndefined();
  });

  it("should send applicationInferenceProfile as modelId in ConverseCommand when provided", async () => {
    const testArn =
      "arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/test-profile";
    const mockSend = vi.fn().mockResolvedValue({
      output: {
        message: {
          role: "assistant",
          content: [{ text: "Test response" }],
        },
      },
      stopReason: "end_turn",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      },
    });

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      applicationInferenceProfile: testArn,
      client: mockClient,
    });

    await model.invoke([new HumanMessage("Hello")]);

    // Verify that send was called
    expect(mockSend).toHaveBeenCalledTimes(1);

    // Verify that the command was created with applicationInferenceProfile as modelId
    const commandArg = mockSend.mock.calls[0][0];
    expect(commandArg.input.modelId).toBe(testArn);
    expect(commandArg.input.modelId).not.toBe(
      "anthropic.claude-haiku-4-5-20251001-v1:0"
    );
  });

  it("should send model as modelId in ConverseCommand when applicationInferenceProfile is not provided", async () => {
    const mockSend = vi.fn().mockResolvedValue({
      output: {
        message: {
          role: "assistant",
          content: [{ text: "Test response" }],
        },
      },
      stopReason: "end_turn",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      },
    });

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      client: mockClient,
    });

    await model.invoke([new HumanMessage("Hello")]);

    // Verify that send was called
    expect(mockSend).toHaveBeenCalledTimes(1);

    // Verify that the command was created with model as modelId
    const commandArg = mockSend.mock.calls[0][0];
    expect(commandArg.input.modelId).toBe(
      "anthropic.claude-haiku-4-5-20251001-v1:0"
    );
  });

  it("should send applicationInferenceProfile as modelId in ConverseStreamCommand when provided", async () => {
    const testArn =
      "arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/test-profile";
    const mockSend = vi.fn().mockResolvedValue({
      stream: (async function* () {
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { text: "Test" },
          },
        };
        yield {
          metadata: {
            usage: {
              inputTokens: 10,
              outputTokens: 5,
              totalTokens: 15,
            },
          },
        };
      })(),
    });

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      applicationInferenceProfile: testArn,
      streaming: true,
      client: mockClient,
    });

    await model.invoke([new HumanMessage("Hello")]);

    expect(mockSend).toHaveBeenCalledTimes(1);

    const commandArg = mockSend.mock.calls[0][0];
    expect(commandArg.input.modelId).toBe(testArn);
    expect(commandArg.input.modelId).not.toBe(
      "anthropic.claude-haiku-4-5-20251001-v1:0"
    );
  });

  it("should send model as modelId in ConverseStreamCommand when applicationInferenceProfile is not provided", async () => {
    const mockSend = vi.fn().mockResolvedValue({
      stream: (async function* () {
        yield {
          contentBlockDelta: {
            contentBlockIndex: 0,
            delta: { text: "Test" },
          },
        };
        yield {
          metadata: {
            usage: {
              inputTokens: 10,
              outputTokens: 5,
              totalTokens: 15,
            },
          },
        };
      })(),
    });

    const mockClient = {
      send: mockSend,
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      streaming: true,
      client: mockClient,
    });

    await model.invoke([new HumanMessage("Hello")]);

    expect(mockSend).toHaveBeenCalledTimes(1);

    const commandArg = mockSend.mock.calls[0][0];
    expect(commandArg.input.modelId).toBe(
      "anthropic.claude-haiku-4-5-20251001-v1:0"
    );
  });

  it("should surface plain object Bedrock errors in non-streaming mode", async () => {
    const rawError = {
      message:
        "The model returned the following errors: Output blocked by content filtering policy",
    };
    const mockClient = {
      send: vi.fn().mockRejectedValue(rawError),
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      client: mockClient,
    });

    let thrown: unknown;
    try {
      await model.invoke([new HumanMessage("Hello")]);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    // oxlint-disable-next-line no-instanceof/no-instanceof
    if (thrown instanceof Error) {
      expect(thrown.message).toBe(rawError.message);
      expect(thrown.cause).toEqual(rawError);
    }
  });

  it("should surface plain object Bedrock errors in streaming mode", async () => {
    const rawError = {
      message:
        "The model returned the following errors: Output blocked by content filtering policy",
    };
    const mockClient = {
      send: vi.fn().mockRejectedValue(rawError),
    } as unknown as BedrockRuntimeClient;

    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      streaming: true,
      client: mockClient,
    });

    let thrown: unknown;
    try {
      await model.invoke([new HumanMessage("Hello")]);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    // oxlint-disable-next-line no-instanceof/no-instanceof
    if (thrown instanceof Error) {
      expect(thrown.message).toBe(rawError.message);
      expect(thrown.cause).toEqual(rawError);
    }
  });
});

describe("tool_choice works for supported models", () => {
  const tool = {
    name: "weather",
    schema: z.object({
      location: z.string(),
    }),
  };
  const baseConstructorArgs = {
    region: "us-east-1",
    credentials: {
      secretAccessKey: "process.env.BEDROCK_AWS_SECRET_ACCESS_KEY",
      accessKeyId: "process.env.BEDROCK_AWS_ACCESS_KEY_ID",
    },
  };
  const supportsToolChoiceValuesClaude3: Array<"auto" | "any" | "tool"> = [
    "auto",
    "any",
    "tool",
  ];
  const supportsToolChoiceValuesMistralLarge: Array<"auto" | "any" | "tool"> = [
    "auto",
    "any",
  ];

  it("throws an error if passing tool_choice with unsupported models", async () => {
    // Claude 2 should throw
    const claude2Model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-v2",
    });
    const claude2WithTool = claude2Model.bindTools([tool], {
      tool_choice: tool.name,
    });
    await expect(claude2WithTool.invoke("foo")).rejects.toThrow();

    // Cohere should throw
    const cohereModel = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "cohere.command-text-v14",
    });
    const cohereModelWithTool = cohereModel.bindTools([tool], {
      tool_choice: tool.name,
    });
    await expect(cohereModelWithTool.invoke("foo")).rejects.toThrow();

    // Mistral (not mistral large) should throw
    const mistralModel = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "mistral.mistral-7b-instruct-v0:2",
    });
    const mistralModelWithTool = mistralModel.bindTools([tool], {
      tool_choice: tool.name,
    });
    await expect(mistralModelWithTool.invoke("foo")).rejects.toThrow();
  });

  it("does NOT throw and binds tool_choice when calling bindTools with supported models", async () => {
    // Claude 3 should NOT throw
    const claude3Model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-sonnet-4-5-20250929-v1:0",
      supportsToolChoiceValues: supportsToolChoiceValuesClaude3,
    });
    const claude3ModelWithTool = claude3Model.bindTools([tool], {
      tool_choice: tool.name,
    });
    expect(claude3ModelWithTool).toBeDefined();
    const claude3ModelWithToolAsJSON = claude3ModelWithTool.toJSON();
    if (!("kwargs" in claude3ModelWithToolAsJSON)) {
      throw new Error("kwargs not found in claude3ModelWithToolAsJSON");
    }
    expect(claude3ModelWithToolAsJSON.kwargs.config).toHaveProperty(
      "tool_choice"
    );
    const { tool_choice: claude3ToolChoice } = claude3ModelWithToolAsJSON.kwargs
      .config as {
      tool_choice: string;
    };
    expect(claude3ToolChoice).toBe(tool.name);

    // Mistral large should NOT throw
    const mistralModel = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "mistral.mistral-large-2407-v1:0",
      supportsToolChoiceValues: supportsToolChoiceValuesMistralLarge,
    });
    const mistralModelWithTool = mistralModel.bindTools([tool], {
      tool_choice: tool.name,
    });
    expect(mistralModelWithTool).toBeDefined();
    const mistralModelWithToolAsJSON = mistralModelWithTool.toJSON();
    if (!("kwargs" in mistralModelWithToolAsJSON)) {
      throw new Error("kwargs not found in mistralModelWithToolAsJSON");
    }
    expect(mistralModelWithToolAsJSON.kwargs.config).toHaveProperty(
      "tool_choice"
    );

    const { tool_choice } = mistralModelWithToolAsJSON.kwargs.config as {
      tool_choice: string;
    };
    expect(tool_choice).toBe(tool.name);
  });

  it("should NOT bind and NOT throw when using WSO with unsupported models", async () => {
    // Claude 2 should NOT throw is using WSO
    const claude2Model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-v2",
    });
    const claude2ModelWSO = claude2Model.withStructuredOutput(tool.schema, {
      name: tool.name,
    });
    expect(claude2ModelWSO).toBeDefined();
    const claude2ModelWSOAsJSON = claude2ModelWSO.toJSON();
    if (!("kwargs" in claude2ModelWSOAsJSON)) {
      throw new Error("kwargs not found in claude2ModelWSOAsJSON");
    }
    expect(claude2ModelWSOAsJSON.kwargs.bound.first.kwargs).not.toHaveProperty(
      "tool_choice"
    );

    // Cohere should NOT throw is using WSO
    const cohereModel = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "cohere.command-text-v14",
    });
    const cohereModelWSO = cohereModel.withStructuredOutput(tool.schema, {
      name: tool.name,
    });
    expect(cohereModelWSO).toBeDefined();
    const cohereModelWSOAsJSON = cohereModelWSO.toJSON();
    if (!("kwargs" in cohereModelWSOAsJSON)) {
      throw new Error("kwargs not found in cohereModelWSOAsJSON");
    }
    expect(cohereModelWSOAsJSON.kwargs.bound.first.kwargs).not.toHaveProperty(
      "tool_choice"
    );

    // Mistral (not mistral large) should NOT throw is using WSO
    const mistralModel = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "mistral.mistral-7b-instruct-v0:2",
    });
    const mistralModelWSO = mistralModel.withStructuredOutput(tool.schema, {
      name: tool.name,
    });
    expect(mistralModelWSO).toBeDefined();
    const mistralModelWSOAsJSON = mistralModelWSO.toJSON();
    if (!("kwargs" in mistralModelWSOAsJSON)) {
      throw new Error("kwargs not found in mistralModelWSOAsJSON");
    }
    expect(mistralModelWSOAsJSON.kwargs.bound.first.kwargs).not.toHaveProperty(
      "tool_choice"
    );
  });

  it.each([
    "anthropic.claude-sonnet-4-5-20250929-v1:0",
    "anthropic.claude-sonnet-4-20250514-v1:0",
  ])(
    "should bind tool_choice when using WSO with model that supports tool choice: %s",
    (model) => {
      // Claude 3 should NOT throw is using WSO & it should have `tool_choice` bound.
      const claude3Model = new ChatBedrockConverse({
        ...baseConstructorArgs,
        model,
        // We are not passing the `supportsToolChoiceValues` arg here as
        // it should be inferred from the model name.
      });
      const claude3ModelWSO = claude3Model.withStructuredOutput(tool.schema, {
        name: tool.name,
      });
      expect(claude3ModelWSO).toBeDefined();
      const claude3ModelWSOAsJSON = claude3ModelWSO.toJSON();
      if (!("kwargs" in claude3ModelWSOAsJSON)) {
        throw new Error("kwargs not found in claude3ModelWSOAsJSON");
      }
      expect(claude3ModelWSOAsJSON.kwargs.bound.first.config).toHaveProperty(
        "tool_choice"
      );
      expect(claude3ModelWSOAsJSON.kwargs.bound.first.config.tool_choice).toBe(
        tool.name
      );
    }
  );

  it.each(["mistral.mistral-large-2407-v1:0"])(
    "should bind tool_choice when using WSO with model that doesn't support tool choice: %s",
    (model) => {
      // Mistral (not mistral large) should NOT throw is using WSO
      const mistralModel = new ChatBedrockConverse({
        ...baseConstructorArgs,
        model,
        // We are not passing the `supportsToolChoiceValues` arg here as
        // it should be inferred from the model name.
      });
      const mistralModelWSO = mistralModel.withStructuredOutput(tool.schema, {
        name: tool.name,
      });
      expect(mistralModelWSO).toBeDefined();
      const mistralModelWSOAsJSON = mistralModelWSO.toJSON();
      if (!("kwargs" in mistralModelWSOAsJSON)) {
        throw new Error("kwargs not found in mistralModelWSOAsJSON");
      }
      expect(mistralModelWSOAsJSON.kwargs.bound.first.config).toHaveProperty(
        "tool_choice"
      );
      // Mistral large only supports "auto" and "any" for tool_choice, not the actual tool name
      expect(mistralModelWSOAsJSON.kwargs.bound.first.config.tool_choice).toBe(
        "any"
      );
    }
  );
});

test("Test ChatBedrockConverse deserialization from model_id and region_name", async () => {
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.AWS_DEFAULT_REGION;

  // Simulate a serialized ChatBedrockConverse with Python naming (model_id, region_name)
  // This matches the format that LangSmith Hub stores prompts with model configuration
  const serialized = JSON.stringify({
    lc: 1,
    type: "constructor",
    id: [
      "langchain",
      "chat_models",
      "chat_bedrock_converse",
      "ChatBedrockConverse",
    ],
    kwargs: {
      model_id: "anthropic.claude-3-sonnet-20240229-v1:0",
      region_name: "us-west-2",
      temperature: 0.7,
      credentials: {
        accessKeyId: "test-key",
        secretAccessKey: "test-secret",
      },
    },
  });

  const loaded = await load<ChatBedrockConverse>(serialized, {
    importMap: {
      chat_models__chat_bedrock_converse: { ChatBedrockConverse },
    },
  });

  // Verify deserialization correctly maps model_id -> model and region_name -> region
  expect(loaded).toBeInstanceOf(ChatBedrockConverse);
  expect(loaded.model).toBe("anthropic.claude-3-sonnet-20240229-v1:0");
  expect(loaded.region).toBe("us-west-2");
  expect(loaded.temperature).toBe(0.7);
});

test("ChatBedrockConverse supports string model shorthand", () => {
  const modelId = "anthropic.claude-haiku-4-5-20251001-v1:0";
  const model = new ChatBedrockConverse(modelId, {
    region: "us-east-1",
    credentials: {
      accessKeyId: "test-key",
      secretAccessKey: "test-secret",
    },
  });

  expect(model.model).toBe(modelId);
  expect(model.region).toBe("us-east-1");
});

describe("serviceTier configuration", () => {
  const baseConstructorArgs = {
    region: "us-east-1",
    credentials: {
      secretAccessKey: "process.env.BEDROCK_AWS_SECRET_ACCESS_KEY",
      accessKeyId: "process.env.BEDROCK_AWS_ACCESS_KEY_ID",
    },
  };

  it("should set serviceTier in constructor", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      serviceTier: "priority",
    });
    expect(model.serviceTier).toBe("priority");
  });

  it("should set serviceTier as undefined when not provided", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
    });
    expect(model.serviceTier).toBeUndefined();
  });

  it.each(["priority", "default", "flex", "reserved"])(
    "should include serviceTier in invocationParams when set to %s",
    (serviceTier) => {
      const model = new ChatBedrockConverse({
        ...baseConstructorArgs,
        serviceTier: serviceTier as ServiceTierType,
      });
      const params = model.invocationParams({});
      expect(params.serviceTier).toEqual({ type: serviceTier });
    }
  );

  it("should not include serviceTier in invocationParams when not set", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
    });
    const params = model.invocationParams({});
    expect(params.serviceTier).toBeUndefined();
  });

  it("should override serviceTier from call options in invocationParams", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      serviceTier: "default",
    });
    const params = model.invocationParams({
      serviceTier: "priority",
    });
    expect(params.serviceTier).toEqual({ type: "priority" });
  });

  it("should use class-level serviceTier when call options don't override it", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      serviceTier: "flex",
    });
    const params = model.invocationParams({});
    expect(params.serviceTier).toEqual({ type: "flex" });
  });

  it("should handle serviceTier in invocationParams with other config options", () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      serviceTier: "reserved",
      temperature: 0.5,
      maxTokens: 100,
    });
    const params = model.invocationParams({
      stop: ["stop_sequence"],
    });
    expect(params.serviceTier).toEqual({ type: "reserved" });
    expect(params.inferenceConfig?.temperature).toBe(0.5);
    expect(params.inferenceConfig?.maxTokens).toBe(100);
    expect(params.inferenceConfig?.stopSequences).toEqual(["stop_sequence"]);
  });
});

describe("withStructuredOutput - StandardSchema", () => {
  function makeSerializableSchema() {
    return {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => {
          const v = value as Record<string, unknown>;
          if (v && typeof v === "object" && "name" in v) {
            return { value: v as { name: string } };
          }
          return {
            issues: [{ message: "Expected object with name" }],
          };
        },
        jsonSchema: {
          input: () => ({
            type: "object" as const,
            properties: {
              name: { type: "string", description: "A name" },
            },
            required: ["name"],
          }),
          output: () => ({ type: "object" as const, properties: {} }),
        },
      },
    };
  }

  const baseConstructorArgs = {
    region: "us-east-1",
    credentials: {
      secretAccessKey: "test-secret-key",
      accessKeyId: "test-access-key",
    },
  };

  test("functionCalling with valid output parses correctly", async () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "extract",
              args: { name: "cobalt" },
              id: "1",
              type: "tool_call",
            },
          ],
        })
      );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema);

    const result = await structured.invoke("What?");
    expect(result).toEqual({ name: "cobalt" });
  });

  test("functionCalling with custom name", async () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "GetName",
              args: { name: "test" },
              id: "1",
              type: "tool_call",
            },
          ],
        })
      );

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      name: "GetName",
    });

    const result = await structured.invoke("What?");
    expect(result).toEqual({ name: "test" });
  });

  test("functionCalling with includeRaw returns raw and parsed", async () => {
    const mockResponse = new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "extract",
          args: { name: "cobalt" },
          id: "1",
          type: "tool_call",
        },
      ],
    });
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(mockResponse);

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema, {
      includeRaw: true,
    });

    const result = await structured.invoke("What?");
    expect(result).toHaveProperty("raw");
    expect(result).toHaveProperty("parsed");
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    expect((result as any).parsed).toEqual({ name: "cobalt" });
  });

  test("no tool calls throws error", async () => {
    const model = new ChatBedrockConverse({
      ...baseConstructorArgs,
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
    });
    vi
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      .spyOn(model as any, "invoke")
      .mockResolvedValue(new AIMessage({ content: "No tools here" }));

    const schema = makeSerializableSchema();
    const structured = model.withStructuredOutput(schema);

    await expect(async () => {
      await structured.invoke("What?");
    }).rejects.toThrow("No tool calls found in the response.");
  });
});

describe("withStructuredOutput schema validation", () => {
  function createMockedModel(toolName: string, input: Record<string, unknown>) {
    const client = new BedrockRuntimeClient({
      region: "us-east-1",
      credentials: {
        secretAccessKey: "test-secret-key",
        accessKeyId: "test-access-key",
      },
    });
    client.send = (async () => ({
      output: {
        message: {
          role: "assistant",
          content: [
            {
              toolUse: {
                toolUseId: "call-1",
                name: toolName,
                input,
              },
            },
          ],
        },
      },
      stopReason: "tool_use",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    })) as unknown as typeof client.send;

    return new ChatBedrockConverse({
      model: "anthropic.claude-haiku-4-5-20251001-v1:0",
      region: "us-east-1",
      client,
    });
  }

  test("rejects with OutputParserException when output violates a zod schema", async () => {
    const model = createMockedModel("ticket", { priority: "whenever" });
    const schema = z.object({ priority: z.enum(["low", "high"]) });
    const structured = model.withStructuredOutput(schema, { name: "ticket" });

    await expect(structured.invoke("classify")).rejects.toThrow(
      OutputParserException
    );
  });

  test("returns parsed object when output matches a zod schema", async () => {
    const model = createMockedModel("ticket", { priority: "high" });
    const schema = z.object({ priority: z.enum(["low", "high"]) });
    const structured = model.withStructuredOutput(schema, { name: "ticket" });

    await expect(structured.invoke("classify")).resolves.toEqual({
      priority: "high",
    });
  });

  test("includeRaw returns parsed: null and preserves raw tool call on zod validation failure", async () => {
    const model = createMockedModel("ticket", { priority: "whenever" });
    const schema = z.object({ priority: z.enum(["low", "high"]) });
    const structured = model.withStructuredOutput(schema, {
      name: "ticket",
      includeRaw: true,
    });

    const result = await structured.invoke("classify");
    expect(result.parsed).toBeNull();
    expect(result.raw).toBeInstanceOf(AIMessage);
    expect((result.raw as AIMessage).tool_calls?.[0]?.args).toEqual({
      priority: "whenever",
    });
  });

  test("rejects with OutputParserException when output violates a standard schema", async () => {
    const model = createMockedModel("ticket", { priority: "whenever" });
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => {
          const v = value as Record<string, unknown>;
          if (v?.priority === "low" || v?.priority === "high") {
            return { value: v as { priority: "low" | "high" } };
          }
          return { issues: [{ message: "Invalid priority" }] };
        },
        jsonSchema: {
          input: () => ({
            type: "object" as const,
            properties: {
              priority: { type: "string", enum: ["low", "high"] },
            },
            required: ["priority"],
          }),
          output: () => ({ type: "object" as const, properties: {} }),
        },
      },
    };
    const structured = model.withStructuredOutput(schema, { name: "ticket" });

    await expect(structured.invoke("classify")).rejects.toThrow(
      OutputParserException
    );
  });

  test("returns unvalidated args for a plain JSON schema", async () => {
    const model = createMockedModel("ticket", { priority: "whenever" });
    const jsonSchema = {
      name: "ticket",
      type: "object",
      properties: {
        priority: { type: "string", enum: ["low", "high"] },
      },
      required: ["priority"],
    };
    const structured = model.withStructuredOutput(jsonSchema);

    await expect(structured.invoke("classify")).resolves.toEqual({
      priority: "whenever",
    });
  });

  test("throws when response has no tool call matching functionName", async () => {
    const model = createMockedModel("other_tool", { priority: "high" });
    const schema = z.object({ priority: z.enum(["low", "high"]) });
    const structured = model.withStructuredOutput(schema, { name: "ticket" });

    await expect(structured.invoke("classify")).rejects.toThrow(
      "No tool call found with name ticket."
    );
  });
});

describe("bedrockApiKey / bedrockApiSecret credentials", () => {
  it("should accept bedrockApiKey and bedrockApiSecret in constructor", () => {
    const model = new ChatBedrockConverse({
      region: "us-east-1",
      bedrockApiKey: "test-access-key-id",
      bedrockApiSecret: "test-secret-access-key",
    });
    expect(model.bedrockApiKey).toBe("test-access-key-id");
    expect(model.bedrockApiSecret).toBe("test-secret-access-key");
    expect(model.bedrockApiSessionToken).toBeUndefined();
    expect(model.region).toBe("us-east-1");
  });

  it("should accept bedrockApiSessionToken for temporary credentials", () => {
    const model = new ChatBedrockConverse({
      region: "us-east-1",
      bedrockApiKey: "test-access-key-id",
      bedrockApiSecret: "test-secret-access-key",
      bedrockApiSessionToken: "test-session-token",
    });
    expect(model.bedrockApiKey).toBe("test-access-key-id");
    expect(model.bedrockApiSecret).toBe("test-secret-access-key");
    expect(model.bedrockApiSessionToken).toBe("test-session-token");
  });

  it("should read bedrockApiKey from BEDROCK_AWS_ACCESS_KEY_ID env var", () => {
    process.env.BEDROCK_AWS_ACCESS_KEY_ID = "env-access-key";
    process.env.BEDROCK_AWS_SECRET_ACCESS_KEY = "env-secret-key";
    try {
      const model = new ChatBedrockConverse({
        region: "us-east-1",
      });
      expect(model.bedrockApiKey).toBe("env-access-key");
      expect(model.bedrockApiSecret).toBe("env-secret-key");
    } finally {
      delete process.env.BEDROCK_AWS_ACCESS_KEY_ID;
      delete process.env.BEDROCK_AWS_SECRET_ACCESS_KEY;
    }
  });

  it("should read bedrockApiSessionToken from BEDROCK_AWS_SESSION_TOKEN env var", () => {
    process.env.BEDROCK_AWS_ACCESS_KEY_ID = "env-access-key";
    process.env.BEDROCK_AWS_SECRET_ACCESS_KEY = "env-secret-key";
    process.env.BEDROCK_AWS_SESSION_TOKEN = "env-session-token";
    try {
      const model = new ChatBedrockConverse({
        region: "us-east-1",
      });
      expect(model.bedrockApiSessionToken).toBe("env-session-token");
    } finally {
      delete process.env.BEDROCK_AWS_ACCESS_KEY_ID;
      delete process.env.BEDROCK_AWS_SECRET_ACCESS_KEY;
      delete process.env.BEDROCK_AWS_SESSION_TOKEN;
    }
  });

  it("should prefer explicit credentials over bedrockApiKey/bedrockApiSecret", () => {
    const model = new ChatBedrockConverse({
      region: "us-east-1",
      bedrockApiKey: "api-key-value",
      bedrockApiSecret: "api-secret-value",
      credentials: {
        accessKeyId: "explicit-key",
        secretAccessKey: "explicit-secret",
      },
    });
    expect(model.bedrockApiKey).toBe("api-key-value");
    expect(model.bedrockApiSecret).toBe("api-secret-value");
    expect(model.region).toBe("us-east-1");
  });

  it("should use bedrockApiKey with string model shorthand", () => {
    const model = new ChatBedrockConverse(
      "anthropic.claude-3-haiku-20240307-v1:0",
      {
        region: "us-east-1",
        bedrockApiKey: "test-key",
        bedrockApiSecret: "test-secret",
      }
    );
    expect(model.model).toBe("anthropic.claude-3-haiku-20240307-v1:0");
    expect(model.bedrockApiKey).toBe("test-key");
    expect(model.bedrockApiSecret).toBe("test-secret");
  });

  it("should include bedrockApiKey and bedrockApiSecret in lc_secrets", () => {
    const model = new ChatBedrockConverse({
      region: "us-east-1",
      bedrockApiKey: "test-key",
      bedrockApiSecret: "test-secret",
    });
    expect(model.lc_secrets).toHaveProperty(
      "bedrockApiKey",
      "BEDROCK_AWS_ACCESS_KEY_ID"
    );
    expect(model.lc_secrets).toHaveProperty(
      "bedrockApiSecret",
      "BEDROCK_AWS_SECRET_ACCESS_KEY"
    );
    expect(model.lc_secrets).toHaveProperty(
      "bedrockApiSessionToken",
      "BEDROCK_AWS_SESSION_TOKEN"
    );
    expect(model.lc_secrets).toHaveProperty(
      "bedrockBearerToken",
      "AWS_BEARER_TOKEN_BEDROCK"
    );
  });
});

describe("document content block conversion", () => {
  test("imputes placeholder filename when no name is provided", () => {
    const pdfData = btoa("fake-pdf-bytes");
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "file",
            source_type: "base64",
            mime_type: "application/pdf",
            data: pdfData,
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content).toHaveLength(1);
    expect(content[0]).toHaveProperty("document");
    expect(content[0].document?.format).toBe("pdf");
    expect(content[0].document?.name).toBeDefined();
    expect(typeof content[0].document?.name).toBe("string");
    expect(content[0].document?.name!.length).toBe(12);
  });

  test("uses provided filename from metadata", () => {
    const pdfData = btoa("fake-pdf-bytes");
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "file",
            source_type: "base64",
            mime_type: "application/pdf",
            data: pdfData,
            metadata: { filename: "my-report.pdf" },
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content[0].document?.name).toBe("my-report.pdf");
  });

  test("generates unique placeholder filenames for multiple files", () => {
    const pdfData = btoa("fake-pdf-bytes");
    const result = convertToConverseMessages([
      new HumanMessage({
        content: [
          {
            type: "file",
            source_type: "base64",
            mime_type: "application/pdf",
            data: pdfData,
          },
          {
            type: "file",
            source_type: "base64",
            mime_type: "application/pdf",
            data: pdfData,
          },
        ],
      }),
    ]);

    const content = result.converseMessages[0].content!;
    expect(content).toHaveLength(2);
    const name1 = content[0].document?.name;
    const name2 = content[1].document?.name;
    expect(name1).toBeDefined();
    expect(name2).toBeDefined();
    expect(name1).not.toBe(name2);
  });
});

describe("additionalModelResponseFieldPaths / Anthropic thinking tokens", () => {
  const nativeUsage = {
    usage: {
      output_tokens: 565,
      output_tokens_details: { thinking_tokens: 562 },
    },
  };
  const usage = { inputTokens: 20, outputTokens: 565, totalTokens: 585 };

  function createModel() {
    return new ChatBedrockConverse({
      model: "anthropic.claude-3-haiku-20240307-v1:0",
      region: "us-east-1",
      credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
      additionalModelResponseFieldPaths: ["/usage"],
    });
  }

  test("forwards additionalModelResponseFieldPaths, call option first", () => {
    const model = createModel();
    expect(
      model.invocationParams({}).additionalModelResponseFieldPaths
    ).toEqual(["/usage"]);
    expect(
      model.invocationParams({
        additionalModelResponseFieldPaths: ["/stop_sequence"],
      }).additionalModelResponseFieldPaths
    ).toEqual(["/stop_sequence"]);
    expect(
      new ChatBedrockConverse({
        model: "anthropic.claude-3-haiku-20240307-v1:0",
        region: "us-east-1",
        credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
      }).invocationParams({}).additionalModelResponseFieldPaths
    ).toBeUndefined();
  });

  test("invoke maps thinking tokens to output_token_details.reasoning", async () => {
    const model = createModel();
    const send = vi.spyOn(model.client, "send").mockResolvedValue({
      output: { message: { role: "assistant", content: [{ text: "42" }] } },
      stopReason: "end_turn",
      usage,
      additionalModelResponseFields: nativeUsage,
    } as never);

    const result = await model.invoke("Hello");

    expect(
      (send.mock.calls[0][0] as { input: Record<string, unknown> }).input
        .additionalModelResponseFieldPaths
    ).toEqual(["/usage"]);
    expect(result.usage_metadata).toEqual({
      input_tokens: 20,
      output_tokens: 565,
      total_tokens: 585,
      output_token_details: { reasoning: 562 },
    });
  });

  test("stream maps thinking tokens to output_token_details.reasoning", async () => {
    const model = createModel();
    vi.spyOn(model.client, "send").mockResolvedValue({
      stream: (async function* () {
        yield {
          contentBlockDelta: { contentBlockIndex: 0, delta: { text: "42" } },
        };
        yield {
          messageStop: {
            stopReason: "end_turn",
            additionalModelResponseFields: nativeUsage,
          },
        };
        yield { metadata: { usage } };
      })(),
    } as never);

    let full: AIMessageChunk | undefined;
    for await (const chunk of await model.stream("Hello")) {
      full = full ? concat(full, chunk) : chunk;
    }

    expect(full?.usage_metadata).toMatchObject({
      input_tokens: 20,
      output_tokens: 565,
      total_tokens: 585,
      output_token_details: { reasoning: 562 },
    });
  });
});

describe("finish reason response metadata", () => {
  function createModel() {
    return new ChatBedrockConverse({
      model: "anthropic.claude-3-haiku-20240307-v1:0",
      region: "us-east-1",
      credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
    });
  }

  test.each([
    ["end_turn", "stop"],
    ["stop_sequence", "stop"],
    ["max_tokens", "length"],
    ["tool_use", "tool_call"],
    ["guardrail_intervened", "content_filter"],
    ["content_filtered", "content_filter"],
    ["model_context_window_exceeded", "context_exceeded"],
    ["malformed_model_output", "error"],
    ["malformed_tool_use", "error"],
    ["something_new", "other"],
  ])("invoke maps %s to %s", async (stopReason, normalized) => {
    const model = createModel();
    vi.spyOn(model.client, "send").mockResolvedValue({
      output: { message: { role: "assistant", content: [{ text: "hi" }] } },
      stopReason,
    } as never);

    const result = await model.invoke("Hello");

    expect(result.response_metadata).toMatchObject({
      stopReason,
      finish_reason: stopReason,
      normalized_finish_reason: normalized,
    });
  });

  test("invoke sets nothing without a stop reason", async () => {
    const model = createModel();
    vi.spyOn(model.client, "send").mockResolvedValue({
      output: { message: { role: "assistant", content: [{ text: "hi" }] } },
    } as never);

    const result = await model.invoke("Hello");

    expect(result.response_metadata).not.toHaveProperty("finish_reason");
    expect(result.response_metadata).not.toHaveProperty(
      "normalized_finish_reason"
    );
  });

  test("legacy stream sets finish keys only on the messageStop chunk", async () => {
    const model = createModel();
    vi.spyOn(model.client, "send").mockResolvedValue({
      stream: (async function* () {
        yield { messageStart: { role: "assistant" } };
        yield {
          contentBlockDelta: { contentBlockIndex: 0, delta: { text: "hi" } },
        };
        yield { messageStop: { stopReason: "malformed_tool_use" } };
        yield {
          metadata: {
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          },
        };
      })(),
    } as never);

    const chunks: ChatGenerationChunk[] = [];
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage("Hello")],
      {}
    )) {
      chunks.push(chunk);
    }

    const withFinish = chunks.filter(
      (c) =>
        (c.message.response_metadata as Record<string, unknown>)
          .finish_reason !== undefined
    );
    expect(withFinish).toHaveLength(1);
    expect(withFinish[0].message.response_metadata).toMatchObject({
      messageStop: { stopReason: "malformed_tool_use" },
      finish_reason: "malformed_tool_use",
      normalized_finish_reason: "error",
    });
  });
});
