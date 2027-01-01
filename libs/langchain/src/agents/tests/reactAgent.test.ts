import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import { v4 as uuidv4 } from "@langchain/core/utils/uuid";

import {
  BaseMessage,
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import type { ChatResult } from "@langchain/core/outputs";
import { StructuredTool, tool } from "@langchain/core/tools";
import { RunnableLambda } from "@langchain/core/runnables";
import {
  Command,
  getCurrentTaskInput,
  MessagesAnnotation,
  START,
  StateGraph,
  type BaseCheckpointSaver,
  type BaseStore,
} from "@langchain/langgraph";
import { CallbackManager } from "@langchain/core/callbacks/manager";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import type { LangSmithTracingClientInterface } from "langsmith";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import type { ChainValues } from "@langchain/core/utils/types";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";

import {
  providerStrategy,
  createAgent,
  createMiddleware,
  toolStrategy,
} from "../index.js";

import {
  FakeToolCallingChatModel,
  FakeToolCallingModel,
  createCheckpointer,
  SearchAPI,
} from "./utils.js";

describe("createAgent", () => {
  let syncCheckpointer: BaseCheckpointSaver;

  beforeEach(() => {
    syncCheckpointer = createCheckpointer();
  });

  it("should work with no prompt", async () => {
    const model = new FakeToolCallingModel();

    const agent = createAgent({
      model,
      tools: [],
      checkpointer: syncCheckpointer,
    });

    const inputs = [new HumanMessage("hi?")];
    const thread = { configurable: { thread_id: "123" } };
    const response = await agent.invoke({ messages: inputs }, thread);

    const expectedResponse = {
      messages: [
        ...inputs,
        new AIMessage({ name: "model", content: "hi?", id: "0" }),
      ],
    };
    expect(response).toEqual(expectedResponse);

    const saved = await syncCheckpointer.get(thread);
    expect(saved).toBeDefined();
    expect(saved?.channel_values).toMatchObject({
      messages: [
        expect.objectContaining({ content: "hi?" }),
        new AIMessage({ name: "model", content: "hi?", id: "0" }),
      ],
    });
    // Note: Checkpoint properties may vary by implementation
    expect(saved).toHaveProperty("channel_values");
  });

  it("should propagate checkpointer set after construction", async () => {
    const model = new FakeToolCallingModel();

    const agent = createAgent({
      model,
      tools: [],
    });

    const externalCheckpointer = createCheckpointer();
    agent.checkpointer = externalCheckpointer;

    const inputs = [new HumanMessage("hi?")];
    const thread = { configurable: { thread_id: "propagation-test" } };
    await agent.invoke({ messages: inputs }, thread);

    const saved = await externalCheckpointer.get(thread);
    expect(saved).toBeDefined();
    expect(saved?.channel_values).toMatchObject({
      messages: [
        expect.objectContaining({ content: "hi?" }),
        new AIMessage({ name: "model", content: "hi?", id: "0" }),
      ],
    });
  });

  it("should propagate store set after construction", async () => {
    const model = new FakeToolCallingModel();

    const agent = createAgent({
      model,
      tools: [],
    });

    expect(agent.store).toBeUndefined();

    const newStore = {} as BaseStore;
    agent.store = newStore;
    expect(agent.store).toBe(newStore);
    expect(agent.graph.store).toBe(newStore);
  });

  it("should reject LLM with bound tools", async () => {
    const model = new FakeToolCallingModel();
    const searchTool = new SearchAPI();

    // Create a model with bound tools
    const modelWithTools = model.bindTools([searchTool]);

    // Should throw when trying to create agent with bound tools
    expect(() =>
      createAgent({
        model: modelWithTools,
        tools: [searchTool],
      })
    ).toThrow(
      "The provided LLM already has bound tools. " +
        "Please provide an LLM without bound tools to createAgent. " +
        "The agent will bind the tools provided in the 'tools' parameter."
    );
  });

  it("should work with string prompt", async () => {
    const systemPrompt = "Foo";
    const agent = createAgent({
      model: new FakeToolCallingModel(),
      tools: [],
      systemPrompt,
    });

    const inputs = [new HumanMessage("hi?")];
    const response = await agent.invoke({ messages: inputs });

    const expectedResponse = {
      messages: [
        ...inputs,
        new AIMessage({
          name: "model",
          content: "Foo-hi?",
          id: "0",
          tool_calls: [],
        }),
      ],
    };
    expect(response).toEqual(expectedResponse);
  });

  it("should validate messages correctly", () => {
    // The validation function isn't exported, so we'll test it through agent creation
    // Empty input should work
    const agent = createAgent({
      model: new FakeToolCallingModel(),
      tools: [],
    });

    // Single human message should work
    expect(async () => {
      await agent.invoke({
        messages: [new HumanMessage("What's the weather?")],
      });
    }).not.toThrow();

    // Human + AI should work
    expect(async () => {
      await agent.invoke({
        messages: [
          new HumanMessage("What's the weather?"),
          new AIMessage("The weather is sunny and 75°F."),
        ],
      });
    }).not.toThrow();
  });

  it("should work with structured response", async () => {
    const WeatherResponseSchema = z.object({
      temperature: z.number().describe("The temperature in fahrenheit"),
    });

    type WeatherResponse = z.infer<typeof WeatherResponseSchema>;

    const toolCalls = [
      [
        {
          args: { temperature: 75 },
          id: "2",
          name: "extract-1",
          type: "tool_call" as const,
        },
      ],
    ];

    const getWeather = tool(() => "The weather is sunny and 75°F.", {
      name: "getWeather",
      description: "Get the weather",
      schema: z.object({}),
    });

    const expectedStructuredResponse: WeatherResponse = { temperature: 75 };
    const model = new FakeToolCallingModel({
      toolCalls,
      structuredResponse: expectedStructuredResponse,
    });

    const agent = createAgent({
      model,
      tools: [getWeather],
      responseFormat: WeatherResponseSchema,
    });

    const response = await agent.invoke({
      messages: [new HumanMessage("What's the weather?")],
    });

    expect(response.structuredResponse).toEqual(expectedStructuredResponse);
  });

  it("should support native response format", async () => {
    const WeatherResponseSchema = z.object({
      temperature: z.number().describe("The temperature in fahrenheit"),
    });

    type WeatherResponse = z.infer<typeof WeatherResponseSchema>;
    const getWeather = tool(() => "The weather is sunny and 75°F.", {
      name: "getWeather",
      description: "Get the weather",
      schema: z.object({}),
    });

    const expectedStructuredResponse: WeatherResponse = { temperature: 75 };
    const model = new FakeToolCallingChatModel({
      structuredResponse: expectedStructuredResponse,
    });

    const agent = createAgent({
      model,
      tools: [getWeather],
      responseFormat: providerStrategy(WeatherResponseSchema),
    });

    const response = await agent.invoke({
      messages: [
        new AIMessage('{"temperature":75}'),
        new AIMessage("You are a weather assistant"),
      ],
    });

    expect(response.structuredResponse).toEqual(expectedStructuredResponse);
    expect(response.messages).toHaveLength(2);
    expect((response.messages[0] as ToolMessage).content).toBe(
      `{"temperature":75}`
    );
  });

  it("should work with async no prompt", async () => {
    const model = new FakeToolCallingModel();
    const asyncCheckpointer = createCheckpointer();

    const agent = createAgent({
      model,
      tools: [],
      checkpointer: asyncCheckpointer,
    });

    const inputs = [new HumanMessage("hi?")];
    const thread = { configurable: { thread_id: "123" } };
    const response = await agent.invoke({ messages: inputs }, thread);

    const expectedResponse = {
      messages: [
        ...inputs,
        new AIMessage({ name: "model", content: "hi?", id: "0" }),
      ],
    };
    expect(response).toEqual(expectedResponse);

    const saved = await asyncCheckpointer.get(thread);
    expect(saved).toBeDefined();
    expect(saved?.channel_values).toMatchObject({
      messages: [
        expect.objectContaining({ content: "hi?" }),
        new AIMessage({ name: "model", content: "hi?", id: "0" }),
      ],
    });
    expect(saved).toHaveProperty("channel_values");
  });

  it("should support tool returning direct results", async () => {
    const toolReturnDirect = tool(
      (input: { input: string }) => `Direct result: ${input.input}`,
      {
        name: "toolReturnDirect",
        description: "A tool that returns directly.",
        schema: z.object({
          input: z.string().describe("Input string"),
        }),
        returnDirect: true,
      }
    );

    const toolNormal = tool(
      (input: { input: string }) => `Normal result: ${input.input}`,
      {
        name: "toolNormal",
        description: "A normal tool.",
        schema: z.object({
          input: z.string().describe("Input string"),
        }),
      }
    );

    // Test direct return for toolReturnDirect
    const firstToolCall = [
      {
        name: "toolReturnDirect",
        args: { input: "Test direct" },
        id: "1",
      },
    ];

    let model = new FakeToolCallingModel({
      toolCalls: [firstToolCall, []],
    });

    let agent = createAgent({
      model,
      tools: [toolReturnDirect, toolNormal],
    });

    let result = await agent.invoke({
      messages: [new HumanMessage({ content: "Test direct", id: "hum0" })],
    });

    expect(result.messages).toEqual([
      new HumanMessage({ content: "Test direct", id: "hum0" }),
      new AIMessage({
        content: "Test direct",
        id: "0",
        name: "model",
        tool_calls: firstToolCall.map((tc) => ({
          ...tc,
          type: "tool_call" as const,
        })),
      }),
      expect.objectContaining({
        content: "Direct result: Test direct",
        name: "toolReturnDirect",
        tool_call_id: "1",
      }),
    ]);

    // Test normal tool behavior
    const secondToolCall = [
      {
        name: "toolNormal",
        args: { input: "Test normal" },
        id: "2",
      },
    ];

    model = new FakeToolCallingModel({
      toolCalls: [secondToolCall, []],
    });

    agent = createAgent({
      model,
      tools: [toolReturnDirect, toolNormal],
    });

    result = await agent.invoke({
      messages: [new HumanMessage({ content: "Test normal", id: "hum1" })],
    });

    expect(result.messages).toHaveLength(4);
    expect(HumanMessage.isInstance(result.messages[0])).toBe(true);
    expect(result.messages[0]).toEqual(
      new HumanMessage({ content: "Test normal", id: "hum1" })
    );
    expect(AIMessage.isInstance(result.messages[1])).toBe(true);
    expect((result.messages[1] as AIMessage).tool_calls?.length).toBe(1);
    expect(ToolMessage.isInstance(result.messages[2])).toBe(true);
    expect((result.messages[2] as ToolMessage).content).toBe(
      "Normal result: Test normal"
    );
    expect((result.messages[2] as ToolMessage).name).toBe("toolNormal");
    expect(AIMessage.isInstance(result.messages[3])).toBe(true);
    expect((result.messages[3] as AIMessage).tool_calls?.length).toBe(0);
  });

  it("passes a Command from another copy of langgraph to the graph unchanged", async () => {
    class ForeignCommand {
      readonly lg_name = "Command";

      resume = "approved";
    }
    const agent = createAgent({
      model: new FakeToolCallingModel(),
      tools: [],
      middleware: [createMiddleware({ name: "noop" })],
      checkpointer: syncCheckpointer,
    });
    const graphInvoke = vi.spyOn(agent.graph, "invoke");
    const command = new ForeignCommand();

    await agent.invoke(command as unknown as Command, {
      configurable: { thread_id: "foreign-command" },
    });

    expect(graphInvoke.mock.calls[0][0]).toBe(command);
  });

  describe("returnDirect tool errors", () => {
    const renderCall = (id: string, ui: string) => [
      { name: "render", args: { ui }, id },
    ];

    it("returns a tool that throws to the model instead of ending the run", async () => {
      let attempts = 0;
      const render = tool(
        async (input: { ui: string }) => {
          attempts += 1;
          if (attempts === 1) throw new Error(`invalid_ui: ${input.ui}`);
          return `rendered ${input.ui}`;
        },
        {
          name: "render",
          description: "Render the UI.",
          schema: z.object({ ui: z.string() }),
          returnDirect: true,
        }
      );
      const model = new FakeToolCallingModel({
        toolCalls: [renderCall("1", "Tabel"), renderCall("2", "Table"), []],
      });
      const agent = createAgent({ model, tools: [render] });

      const result = await agent.invoke({
        messages: [new HumanMessage("show the invoice")],
      });

      // Two model calls: the failed call went back to the model, and the
      // successful retry ended the run.
      expect(result.messages.filter(AIMessage.isInstance)).toHaveLength(2);
      const toolMessages = result.messages.filter(ToolMessage.isInstance);
      expect(toolMessages.map((m) => m.status)).toEqual(["error", "success"]);
      const last = result.messages.at(-1) as ToolMessage;
      expect(ToolMessage.isInstance(last)).toBe(true);
      expect(last.content).toBe("rendered Table");
    });

    it("returns invalid tool arguments to the model instead of ending the run", async () => {
      const render = tool(
        async (input: { ui: "Table" | "Chart" }) => `rendered ${input.ui}`,
        {
          name: "render",
          description: "Render the UI.",
          schema: z.object({ ui: z.enum(["Table", "Chart"]) }),
          returnDirect: true,
        }
      );
      const model = new FakeToolCallingModel({
        toolCalls: [renderCall("1", "Tabel"), renderCall("2", "Table"), []],
      });
      const agent = createAgent({ model, tools: [render] });

      const result = await agent.invoke({
        messages: [new HumanMessage("show the invoice")],
      });

      expect(result.messages.filter(AIMessage.isInstance)).toHaveLength(2);
      const toolMessages = result.messages.filter(ToolMessage.isInstance);
      expect(toolMessages.map((m) => m.status)).toEqual(["error", "success"]);
      expect((result.messages.at(-1) as ToolMessage).content).toBe(
        "rendered Table"
      );
    });

    it("calls the model after a failed returnDirect tool when a response format is set", async () => {
      const render = tool(
        async (input: { ui: "Table" | "Chart" }) => `rendered ${input.ui}`,
        {
          name: "render",
          description: "Render the UI.",
          schema: z.object({ ui: z.enum(["Table", "Chart"]) }),
          returnDirect: true,
        }
      );
      const model = new FakeToolCallingModel({
        toolCalls: [renderCall("1", "Tabel"), renderCall("2", "Table"), []],
        structuredResponse: { rendered: true },
      });
      const agent = createAgent({
        model,
        tools: [render],
        responseFormat: z.object({ rendered: z.boolean() }),
      });

      const result = await agent.invoke({
        messages: [new HumanMessage("show the invoice")],
      });

      // The model node must not short-circuit on the failed call: it runs
      // again, and the successful retry then ends the run.
      expect(result.messages.filter(AIMessage.isInstance)).toHaveLength(2);
      const toolMessages = result.messages.filter(ToolMessage.isInstance);
      expect(toolMessages.map((m) => m.status)).toEqual(["error", "success"]);
    });
  });

  it("should work with store integration", async () => {
    const add = tool((input: { a: number; b: number }) => input.a + input.b, {
      name: "add",
      description: "Adds a and b",
      schema: z.object({
        a: z.number(),
        b: z.number(),
      }),
    });

    const model = new FakeToolCallingModel();

    // Test state modifier works
    const agent = createAgent({
      model,
      tools: [add],
      middleware: [
        createMiddleware({
          name: "prompt",
          wrapModelCall: (request, handler) => {
            return handler({ ...request, systemPrompt: "User name is Alice" });
          },
        }),
      ],
    });

    const response = await agent.invoke({
      messages: [{ role: "user", content: "hi" }],
    });

    // Check that the system message was applied
    expect(response.messages).toHaveLength(2);
    expect(response.messages[1].content).toBe("User name is Alice-hi");
  });

  it("should handle mixed Command and non-Command tool outputs", async () => {
    // Create a tool that returns a Command
    const commandTool = tool(
      (_input: { action: string }) => {
        // Return a Command with no effect - just for testing mixed outputs
        return new Command({
          update: {}, // Empty update
        });
      },
      {
        name: "commandTool",
        description: "A tool that returns a Command object",
        schema: z.object({
          action: z.string().describe("The action to perform"),
        }),
      }
    );

    // Create a tool that returns a normal ToolMessage
    const normalTool = tool(
      (input: { input: string }) => `Normal result: ${input.input}`,
      {
        name: "normalTool",
        description: "A normal tool that returns a string",
        schema: z.object({
          input: z.string().describe("Input string"),
        }),
      }
    );

    // Set up tool calls that will trigger both tools
    const mixedToolCalls = [
      {
        name: "commandTool",
        args: { action: "test_command" },
        id: "cmd_1",
      },
      {
        name: "normalTool",
        args: { input: "test_normal" },
        id: "norm_1",
      },
    ];

    const model = new FakeToolCallingModel({
      toolCalls: [mixedToolCalls],
    });

    const agent = createAgent({
      model,
      tools: [commandTool, normalTool],
    });

    const result = await agent.invoke({
      messages: [
        new HumanMessage({ content: "Test mixed outputs", id: "test1" }),
      ],
    });

    // The result should have: Human message + AI message with tool calls + Tool message from normalTool
    // The commandTool returns a Command (control flow) which doesn't add a message
    expect(result.messages).toHaveLength(3);

    // Find the AIMessage (it might not be at a fixed index)
    const aiMessage = result.messages.find(
      (msg) => msg.getType() === "ai"
    ) as AIMessage;
    expect(aiMessage).toBeDefined();
    expect(aiMessage.tool_calls).toHaveLength(2);
    expect(aiMessage.tool_calls?.some((tc) => tc.name === "commandTool")).toBe(
      true
    );
    expect(aiMessage.tool_calls?.some((tc) => tc.name === "normalTool")).toBe(
      true
    );

    // Find the tool message from the normal tool
    const toolMessage = result.messages.find((msg) => msg.getType() === "tool");
    expect(toolMessage).toBeDefined();
    expect(toolMessage?.content).toBe("Normal result: test_normal");

    // Verify we have a human message
    const humanMessage = result.messages.find(
      (msg) => msg.getType() === "human"
    );
    expect(humanMessage).toBeDefined();
    expect(humanMessage?.content).toBe("Test mixed outputs");
  });

  it("should work with includeAgentName: 'inline'", async () => {
    // Create a fake model that returns a message with a name
    class FakeModelWithName extends FakeToolCallingModel {
      async _generate(
        messages: BaseMessage[],
        _options?: this["ParsedCallOptions"],
        _runManager?: CallbackManagerForLLMRun
      ): Promise<ChatResult> {
        const lastMessage = messages[messages.length - 1];
        let content = lastMessage.content as string;

        // Handle prompt concatenation
        if (messages.length > 1) {
          const parts = messages
            .map((m) => m.content as string)
            .filter(Boolean);
          content = parts.join("-");
        }

        const messageId = this.index.toString();

        // Move to next set of tool calls for subsequent invocations
        this.index = (this.index + 1) % Math.max(1, this.toolCalls.length);

        const message = new AIMessage({
          content,
          id: messageId,
          name: "test-agent", // Set agent name
        });

        return {
          generations: [
            {
              text: content,
              message,
            },
          ],
          llmOutput: {},
        };
      }
    }

    const model = new FakeModelWithName();

    const agent = createAgent({
      model,
      tools: [],
      name: "test-agent",
      includeAgentName: "inline",
    });

    const inputs = [new HumanMessage("Hello agent")];
    const response = await agent.invoke({ messages: inputs });

    // Verify that the agent was created and works
    expect(response.messages).toHaveLength(2);
    expect(response.messages[0]).toEqual(inputs[0]);

    // Check that the AI message was processed through withAgentName
    const aiMessage = response.messages[1] as AIMessage;
    expect(aiMessage.content).toBe("Hello agent");
    expect(aiMessage.name).toBe("test-agent");
  });

  it("Should respect a passed signal", async () => {
    const model = new FakeToolCallingChatModel({
      responses: [new AIMessage("result")],
      sleep: 500, // Add delay to allow cancellation
    });

    const agent = createAgent({
      model,
      tools: [],
      systemPrompt: "You are a helpful assistant",
    });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);

    await expect(async () => {
      await agent.invoke(
        { messages: [new HumanMessage("Hello Input!")] },
        { signal: controller.signal }
      );
    }).rejects.toThrowError();
  });

  it("Works with tools that return content_and_artifact response format", async () => {
    class SearchAPIWithArtifact extends StructuredTool {
      name = "search_api";

      description = "A simple API that returns content with artifact.";

      schema = z.object({
        query: z.string().describe("The query to search for."),
      });

      async _call(_input: z.infer<typeof this.schema>) {
        return {
          content: "some response format",
          artifact: Buffer.from("123"),
        };
      }
    }

    const model = new FakeToolCallingChatModel({
      responses: [
        new AIMessage({
          content: "result1",
          tool_calls: [
            {
              name: "search_api",
              id: "tool_abcd123",
              args: { query: "foo" },
            },
          ],
        }),
        new AIMessage("result2"),
      ],
    });

    const agent = createAgent({
      model,
      tools: [new SearchAPIWithArtifact()],
      systemPrompt: "You are a helpful assistant",
    });

    const result = await agent.invoke({
      messages: [new HumanMessage("Hello Input!")],
    });

    expect(result.messages).toHaveLength(4);
    const toolMessage = JSON.parse(
      result.messages[2].content as string
    ) as ToolMessage;
    expect(toolMessage.content).toBe("some response format");
    expect(Buffer.from(toolMessage.artifact.data)).toEqual(Buffer.from("123"));
  });

  it("Can accept RunnableToolLike", async () => {
    const searchApiTool = new SearchAPI();
    const runnableToolLikeTool = RunnableLambda.from<
      z.infer<typeof searchApiTool.schema>,
      ToolMessage
    >(async (input, config) => searchApiTool.invoke(input, config)).asTool({
      name: searchApiTool.name,
      description: searchApiTool.description,
      schema: searchApiTool.schema,
    });

    const model = new FakeToolCallingChatModel({
      responses: [
        new AIMessage({
          content: "result1",
          tool_calls: [
            {
              name: "search_api",
              id: "tool_abcd123",
              args: { query: "foo" },
            },
          ],
        }),
        new AIMessage("result2"),
      ],
    });

    const agent = createAgent({
      model,
      tools: [runnableToolLikeTool],
      systemPrompt: "You are a helpful assistant",
    });

    const result = await agent.invoke({
      messages: [new HumanMessage("Hello Input!")],
    });

    expect(result.messages).toHaveLength(4);
    expect((result.messages[2] as ToolMessage).content).toBe("result for foo");
  });

  describe("supports abort signal", () => {
    it("should handle abort signal", async () => {
      const model = new FakeToolCallingChatModel({
        responses: [new AIMessage("ai response")],
      });

      const abortController = new AbortController();
      const agent = createAgent({
        model,
        tools: [],
        signal: abortController.signal,
      });

      abortController.abort(new Error("custom abortion"));

      await expect(agent.invoke({ messages: "hello" })).rejects.toThrow(
        "custom abortion"
      );
    });

    it("should handle abort signal in tools", async () => {
      const abortController = new AbortController();

      const abortableTool = tool(
        async () => {
          // Simulate some long running async work
          await new Promise((resolve) => {
            setTimeout(resolve, 10000);
          });
          return "Tool completed successfully";
        },
        {
          name: "abortable_tool",
          description: "A tool that can be aborted",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                id: "test-call-1",
                name: "abortable_tool",
                args: { input: "test" },
                type: "tool_call",
              },
            ],
          }),
        ],
      });

      const agent = createAgent({
        model,
        tools: [abortableTool],
        signal: abortController.signal,
      });

      // Start the agent execution
      const executionPromise = agent.invoke({
        messages: [
          {
            role: "user",
            content: "Please run the abortable tool with input 'test'",
          },
        ],
      });

      // Abort after a short delay
      setTimeout(() => {
        abortController.abort("custom abort");
      }, 1000);

      // Verify that the execution throws an abort error
      await expect(executionPromise).rejects.toMatchObject({
        message: "custom abort",
      });
    });

    it("should merge abort signals from agent and config", async () => {
      const agentAbortController = new AbortController();
      const configAbortController = new AbortController();

      const signalCheckTool = tool(
        async () => {
          // some long running async work
          return new Promise((resolve) => {
            setTimeout(() => resolve("Not aborted"), 500);
          });
        },
        {
          name: "signal_check_tool",
          description: "Checks abort signal",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                id: "test-call-2",
                name: "signal_check_tool",
                args: { input: "test" },
                type: "tool_call",
              },
            ],
          }),
          new AIMessage({
            content: "",
            tool_calls: [
              {
                id: "test-call-3",
                name: "signal_check_tool",
                args: { input: "test" },
                type: "tool_call",
              },
            ],
          }),
        ],
      });

      const agent = createAgent({
        model,
        tools: [signalCheckTool],
        signal: agentAbortController.signal,
      });

      // Test aborting via config signal
      const configExecution = agent.invoke(
        {
          messages: [
            {
              role: "user",
              content: "Run signal_check_tool with input 'test'",
            },
          ],
        },
        { signal: configAbortController.signal }
      );

      setTimeout(() => {
        configAbortController.abort(new Error("Config abort"));
      }, 1000);
      setTimeout(() => {
        agentAbortController.abort(new Error("Agent abort"));
      }, 2000);

      await expect(configExecution).rejects.toThrow(/Config abort/);
      expect(agentAbortController.signal.aborted).toBe(false);
      expect(configAbortController.signal.aborted).toBe(true);
    });
  });

  describe("model option", () => {
    it("should throw if no model or llm option is provided", async () => {
      await expect(() =>
        // @ts-expect-error - model is required
        createAgent({
          tools: [],
        })
      ).toThrow("`model` option is required to create an agent.");
    });

    describe("OpenAI API selection", () => {
      const requestedPath = async (model: string | ChatOpenAI) => {
        const urls: string[] = [];
        vi.stubGlobal(
          "fetch",
          vi.fn(async (input: RequestInfo | URL) => {
            urls.push(input instanceof Request ? input.url : String(input));
            return new Response(
              JSON.stringify({ error: { message: "stop" } }),
              {
                status: 400,
                headers: { "content-type": "application/json" },
              }
            );
          })
        );
        const agent = createAgent({ model, tools: [] });
        await agent
          .invoke({ messages: [{ role: "user", content: "hi" }] })
          .catch(() => {});
        return urls
          .map((url) => new URL(url).pathname)
          .find((path) => /\/(responses|chat\/completions)$/.test(path));
      };

      afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      });

      it("uses the Responses API for openai: strings", async () => {
        vi.stubEnv("OPENAI_API_KEY", "test");
        expect(await requestedPath("openai:gpt-5.5")).toMatch(/\/responses$/);
      });

      it("keeps an explicit Chat Completions model instance", async () => {
        const model = new ChatOpenAI({
          model: "gpt-5.5",
          apiKey: "test",
          useResponsesApi: false,
          maxRetries: 0,
        });
        expect(await requestedPath(model)).toMatch(/\/chat\/completions$/);
      });
    });
  });

  it("should make passed in state available in context", async () => {
    const model = new FakeToolCallingChatModel({
      responses: [
        new AIMessage({
          content: "result1",
          tool_calls: [
            {
              name: "state_check_tool",
              id: "tool_abcd123",
              args: { query: "foo" },
            },
          ],
        }),
        new AIMessage("result2"),
      ],
    });

    const stateCheckTool = tool(
      async (_, config) => {
        const taskInput = await getCurrentTaskInput(config);
        return JSON.stringify(taskInput);
      },
      {
        name: "state_check_tool",
        description: "A tool that checks the current task input",
        schema: z.object({
          query: z.string(),
        }),
      }
    );

    const agent = createAgent({
      model,
      tools: [stateCheckTool],
      stateSchema: z.object({
        customField: z.string().optional(),
      }),
    });

    const result = await agent.invoke({
      messages: [new HumanMessage("Hello Input!")],
      customField: "test-value",
    });

    expect(result.messages).toHaveLength(4);
    const toolMessage = result.messages[2] as ToolMessage;
    const taskInput = JSON.parse(toolMessage.content as string);
    expect(taskInput.customField).toBe("test-value");
  });

  // https://github.com/langchain-ai/langchainjs/issues/9299
  it("supports zod 3/4 schemas in createAgent and middleware", async () => {
    // Create middleware with Zod v3 schemas
    const middleware1 = createMiddleware({
      name: "middleware1",
      stateSchema: z.object({
        middleware1Value: z.string().default("v3-default"),
      }),
      contextSchema: z.object({
        middleware1Context: z.number(),
      }),
      beforeModel: (_state, { context }) => {
        expect(context.middleware1Context).toBe(42);
        return {
          middleware1Value: "v3-modified",
        };
      },
    });

    // Create middleware with Zod v4 schemas
    const middleware2 = createMiddleware({
      name: "middleware2",
      stateSchema: z4.object({
        middleware2Value: z4.string().default("v4-default"),
      }),
      contextSchema: z4.object({
        middleware2Context: z4.boolean(),
      }),
      beforeModel: (_state, { context }) => {
        expect(context.middleware2Context).toBe(true);
        return {
          middleware2Value: "v4-modified",
        };
      },
    });

    // Create a tool with Zod v3 schema
    const testTool = tool(async (input) => `Result: ${input.query}`, {
      name: "test_tool",
      description: "A test tool",
      schema: z.object({
        query: z.string(),
      }),
    });

    const responseFormat = toolStrategy(
      z.object({
        result: z.string(),
        score: z.number(),
      })
    );

    const expectedStructuredResponse = { result: "success", score: 95 };
    const model = new FakeToolCallingChatModel({
      responses: [
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: "test_tool",
              id: "tool_1",
              args: { query: "test" },
            },
          ],
        }),
        new AIMessage({
          content: "",
          tool_calls: [
            {
              name: responseFormat[0].tool.function.name,
              id: "extract",
              args: expectedStructuredResponse,
            },
          ],
        }),
      ],
      structuredResponse: expectedStructuredResponse,
    });

    const agent = createAgent({
      model,
      tools: [testTool],
      // Use Zod v4 for agent stateSchema
      stateSchema: z4.object({
        agentCounter: z4.number().default(0),
        agentName: z4.string().optional(),
      }),
      responseFormat,
      middleware: [middleware1, middleware2],
    });

    const result = await agent.invoke(
      {
        messages: [new HumanMessage("Test mixed schemas")],
        agentCounter: 1,
        agentName: "test-agent",
      },
      {
        context: {
          middleware1Context: 42,
          middleware2Context: true,
        },
      }
    );

    // Verify agent state schema (Zod v3)
    expect(result.agentCounter).toBe(1);
    expect(result.agentName).toBe("test-agent");

    // Verify middleware1 state (Zod v3)
    expect(result.middleware1Value).toBe("v3-modified");

    // Verify middleware2 state (Zod v4)
    expect(result.middleware2Value).toBe("v4-modified");

    // Verify structured response (Zod v4)
    expect(result.structuredResponse).toEqual(expectedStructuredResponse);
    expect(result.structuredResponse.result).toBe("success");
    expect(result.structuredResponse.score).toBe(95);

    // Verify messages were processed correctly
    expect(result.messages.length).toBeGreaterThan(0);
  });

  it("supports StateSchema in middleware stateSchema", async () => {
    const { StateSchema } = await import("@langchain/langgraph");

    // Create middleware with StateSchema instead of Zod object
    const middleware = createMiddleware({
      name: "stateSchemaMiddleware",
      stateSchema: new StateSchema({
        middlewareValue: z4.string().default("default"),
      }),
      contextSchema: z4.object({
        middlewareContext: z4.number(),
      }),
      beforeModel: (_state, { context }) => {
        expect(context.middlewareContext).toBe(42);
        return {
          middlewareValue: "modified",
        };
      },
    });

    const model = new FakeToolCallingChatModel({
      responses: [new AIMessage("Done")],
    });

    const agent = createAgent({
      model,
      tools: [],
      middleware: [middleware],
    });

    const result = await agent.invoke(
      {
        messages: [new HumanMessage("Test StateSchema middleware")],
      },
      {
        context: {
          middlewareContext: 42,
        },
      }
    );

    // Verify middleware state (StateSchema)
    expect(result.middlewareValue).toBe("modified");

    // Verify messages were processed correctly
    expect(result.messages.length).toBeGreaterThan(0);
  });

  describe("withConfig", () => {
    describe.each(["array", "manager"] as const)("%s callbacks", (kind) => {
      const callbacks = (handler: BaseCallbackHandler, format = kind) => {
        if (format === "array") return [handler];
        const manager = new CallbackManager();
        manager.addHandler(handler);
        return manager;
      };

      it.each([
        [false, "invoke"],
        [true, "invoke"],
        [true, "streamEvents"],
      ] as const)(
        "preserves callbacks on the extracted graph (copy: %s, method: %s)",
        async (copy, method) => {
          const existing = BaseCallbackHandler.fromMethods({
            handleChatModelStart: vi.fn(),
          });
          const bound = BaseCallbackHandler.fromMethods({
            handleChatModelStart: vi.fn(),
          });
          const invoked = BaseCallbackHandler.fromMethods({
            handleChatModelStart: vi.fn(),
          });
          const original = createAgent({ model: new FakeToolCallingModel() });
          let agent = original
            .withConfig({ callbacks: callbacks(existing) })
            .withConfig({ callbacks: callbacks(bound), recursionLimit: 100 });
          if (copy) agent = agent.withConfig({ tags: ["copied"] });

          const graph = agent.graph.withConfig({
            metadata: { extracted: true },
          });
          const input = { messages: [new HumanMessage("hello")] };
          const config = { callbacks: callbacks(invoked) };
          if (method === "invoke") {
            await graph.invoke(input, config);
          } else {
            for await (const _chunk of graph.streamEvents(input, {
              ...config,
              version: "v2",
            })) {
              // Consume the stream to complete callback delivery.
            }
          }

          for (const handler of [existing, bound, invoked]) {
            expect(handler.handleChatModelStart).toHaveBeenCalledTimes(1);
          }
          expect(original.graph.config?.callbacks).toBeUndefined();
          expect(graph.config?.recursionLimit).toBe(100);
          expect(graph.config?.metadata).toMatchObject({
            ls_integration: "langchain_create_agent",
            extracted: true,
          });
          if (copy) expect(graph.config?.tags).toContain("copied");
        }
      );

      describe.each(["array", "manager", undefined] as const)(
        "with %s invocation callbacks",
        (invocationKind) => {
          it.each([
            "invoke",
            "stream",
            "streamEvents",
            "streamEventsV3",
          ] as const)("calls each handler once through %s", async (method) => {
            const bound = BaseCallbackHandler.fromMethods({
              handleChainStart: vi.fn(),
              handleChainEnd: vi.fn(),
              handleChatModelStart: vi.fn(),
            });
            const invoked = BaseCallbackHandler.fromMethods({
              handleChainStart: vi.fn(),
              handleChainEnd: vi.fn(),
              handleChatModelStart: vi.fn(),
            });
            const agent = createAgent({ model: new FakeToolCallingModel() })
              .withConfig({ callbacks: callbacks(bound) })
              .withConfig({ tags: ["copied"] });
            const input = { messages: [new HumanMessage("hello")] };
            const config = {
              callbacks: invocationKind
                ? callbacks(invoked, invocationKind)
                : undefined,
            };

            if (method === "invoke") {
              await agent.invoke(input, config);
            } else if (method === "streamEventsV3") {
              const stream = await agent.streamEvents(input, {
                ...config,
                version: "v3",
              });
              await stream.output;
            } else {
              const stream =
                method === "stream"
                  ? await agent.stream(input, config)
                  : agent.streamEvents(input, { ...config, version: "v2" });
              for await (const _chunk of stream) {
                // Consume the stream to complete callback delivery.
              }
            }

            for (const handler of invocationKind ? [bound, invoked] : [bound]) {
              expect(handler.handleChatModelStart).toHaveBeenCalledTimes(1);
              const starts = vi.mocked(handler.handleChainStart!).mock.calls;
              const ends = vi.mocked(handler.handleChainEnd!).mock.calls;
              expect(starts.length).toBeGreaterThan(0);
              expect(new Set(starts.map((call) => call[2])).size).toBe(
                starts.length
              );
              expect(new Set(ends.map((call) => call[1])).size).toBe(
                ends.length
              );
              expect(ends).toHaveLength(starts.length);
            }
          });
        }
      );
    });

    it.each(["invoke", "stream", "streamEventsV3"] as const)(
      "preserves middleware state initialization through %s with callbacks",
      async (method) => {
        const beforeModel = vi.fn();
        const handler = BaseCallbackHandler.fromMethods({
          handleChatModelStart: vi.fn(),
        });
        const agent = createAgent({
          model: new FakeToolCallingModel(),
          middleware: [
            createMiddleware({
              name: "defaults",
              stateSchema: z.object({ count: z.number().default(7) }),
              beforeModel: (state) => {
                beforeModel(state.count);
              },
            }),
          ],
        }).withConfig({ callbacks: [handler] });
        const input = { messages: [new HumanMessage("hello")] };
        if (method === "invoke") {
          await agent.invoke(input);
        } else if (method === "stream") {
          for await (const _chunk of await agent.stream(input)) {
            // Consume the stream to complete callback delivery.
          }
        } else {
          const stream = await agent.streamEvents(input, { version: "v3" });
          await stream.output;
        }
        expect(beforeModel).toHaveBeenCalledExactlyOnceWith(7);
        expect(handler.handleChatModelStart).toHaveBeenCalledTimes(1);
      }
    );

    it("should return a new ReactAgent instance", () => {
      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
      });

      const configuredAgent = agent.withConfig({ recursionLimit: 1000 });

      // Should return a new instance, not the same one
      expect(configuredAgent).not.toBe(agent);
      // Both should be ReactAgent instances
      expect(configuredAgent).toHaveProperty("invoke");
      expect(configuredAgent).toHaveProperty("stream");
      expect(configuredAgent).toHaveProperty("withConfig");
    });

    it("should allow chaining multiple withConfig calls", () => {
      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
      });

      const configuredAgent = agent
        .withConfig({ recursionLimit: 500 })
        .withConfig({ tags: ["test"] });

      // Should return a new instance after chaining
      expect(configuredAgent).not.toBe(agent);
      expect(configuredAgent).toHaveProperty("invoke");
    });

    it("should preserve original agent options", () => {
      const systemPrompt = "You are a helpful assistant";
      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
        systemPrompt,
      });

      const configuredAgent = agent.withConfig({ recursionLimit: 1000 });

      // Both agents should have the same options
      expect(configuredAgent.options.systemPrompt).toBe(systemPrompt);
    });

    it("should propagate withConfig defaults to the compiled graph", () => {
      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
      }).withConfig({ recursionLimit: 1000, tags: ["test"] });

      expect(agent.graph.config?.recursionLimit).toBe(1000);
      expect(agent.graph.config?.tags).toContain("test");
    });

    it("should apply built-in default metadata to the compiled graph", () => {
      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
        name: "weather-agent",
      });

      expect(agent.graph.config?.metadata?.ls_integration).toBe(
        "langchain_create_agent"
      );
      expect(agent.graph.config?.metadata?.lc_agent_name).toBe("weather-agent");
      expect(agent.graph.config?.configurable?.ls_agent_type).toBe("root");
    });

    it("should propagate configurable values to tools", async () => {
      // This test verifies that config values set via withConfig()
      // are actually propagated to the graph and accessible in tools
      let capturedConfig: Record<string, unknown> | undefined;

      const configCaptureTool = tool(
        async (_input, config) => {
          // Capture the config that was passed to this tool
          capturedConfig = config?.configurable;
          return "done";
        },
        {
          name: "config_capture_tool",
          description: "Captures the config for testing",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                name: "config_capture_tool",
                id: "test-1",
                args: { input: "test" },
              },
            ],
          }),
          new AIMessage("Done"),
        ],
      });

      const agent = createAgent({
        model,
        tools: [configCaptureTool],
      });

      // Set a custom configurable value via withConfig
      const configuredAgent = agent.withConfig({
        configurable: { custom_test_value: "hello-from-withConfig" },
      });

      await configuredAgent.invoke({
        messages: [new HumanMessage("test")],
      });

      // Verify the configurable value was propagated to the tool
      expect(capturedConfig).toBeDefined();
      expect(capturedConfig?.custom_test_value).toBe("hello-from-withConfig");
    });

    it("should merge withConfig values with invocation config", async () => {
      // Verify that withConfig values are merged with invocation-time config
      let capturedConfig: Record<string, unknown> | undefined;

      const configCaptureTool = tool(
        async (_input, config) => {
          capturedConfig = config?.configurable;
          return "done";
        },
        {
          name: "config_capture_tool",
          description: "Captures the config for testing",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                name: "config_capture_tool",
                id: "test-1",
                args: { input: "test" },
              },
            ],
          }),
          new AIMessage("Done"),
        ],
      });

      const agent = createAgent({
        model,
        tools: [configCaptureTool],
      });

      // Set a default value via withConfig
      const configuredAgent = agent.withConfig({
        configurable: { default_value: "from-withConfig" },
      });

      // Invoke with additional configurable values
      await configuredAgent.invoke(
        { messages: [new HumanMessage("test")] },
        { configurable: { invocation_value: "from-invoke" } }
      );

      // Both values should be present (merged)
      expect(capturedConfig).toBeDefined();
      expect(capturedConfig?.default_value).toBe("from-withConfig");
      expect(capturedConfig?.invocation_value).toBe("from-invoke");
    });

    it("should allow invocation config to override withConfig values", async () => {
      // Verify that invocation-time values override withConfig defaults
      let capturedConfig: Record<string, unknown> | undefined;

      const configCaptureTool = tool(
        async (_input, config) => {
          capturedConfig = config?.configurable;
          return "done";
        },
        {
          name: "config_capture_tool",
          description: "Captures the config for testing",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                name: "config_capture_tool",
                id: "test-1",
                args: { input: "test" },
              },
            ],
          }),
          new AIMessage("Done"),
        ],
      });

      const agent = createAgent({
        model,
        tools: [configCaptureTool],
      });

      // Set a default value via withConfig
      const configuredAgent = agent.withConfig({
        configurable: { shared_key: "default-value" },
      });

      // Override with invocation config
      await configuredAgent.invoke(
        { messages: [new HumanMessage("test")] },
        { configurable: { shared_key: "overridden-value" } }
      );

      // Invocation value should win
      expect(capturedConfig?.shared_key).toBe("overridden-value");
    });
  });

  describe("lc_agent_name metadata", () => {
    it("should propagate lc_agent_name in config.metadata when name is provided", async () => {
      let capturedMetadata: Record<string, unknown> | undefined;

      const metadataCaptureTool = tool(
        async (_input, config) => {
          capturedMetadata = config?.metadata;
          return "done";
        },
        {
          name: "metadata_capture_tool",
          description: "Captures the metadata for testing",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                name: "metadata_capture_tool",
                id: "test-1",
                args: { input: "test" },
              },
            ],
          }),
          new AIMessage("Done"),
        ],
      });

      const agent = createAgent({
        model,
        tools: [metadataCaptureTool],
        name: "my-test-agent",
      });

      await agent.invoke({
        messages: [new HumanMessage("test")],
      });

      expect(capturedMetadata).toBeDefined();
      expect(capturedMetadata?.lc_agent_name).toBe("my-test-agent");
    });

    it("should not set lc_agent_name when name is not provided", async () => {
      let capturedMetadata: Record<string, unknown> | undefined;

      const metadataCaptureTool = tool(
        async (_input, config) => {
          capturedMetadata = config?.metadata;
          return "done";
        },
        {
          name: "metadata_capture_tool",
          description: "Captures the metadata for testing",
          schema: z.object({
            input: z.string(),
          }),
        }
      );

      const model = new FakeToolCallingChatModel({
        responses: [
          new AIMessage({
            content: "",
            tool_calls: [
              {
                name: "metadata_capture_tool",
                id: "test-1",
                args: { input: "test" },
              },
            ],
          }),
          new AIMessage("Done"),
        ],
      });

      const agent = createAgent({
        model,
        tools: [metadataCaptureTool],
      });

      await agent.invoke({
        messages: [new HumanMessage("test")],
      });

      expect(capturedMetadata).toBeDefined();
      expect(capturedMetadata?.lc_agent_name).toBeUndefined();
    });
  });

  describe("tracing metadata", () => {
    it("should add ls_agent_type to tracing metadata only, not to streamed metadata", async () => {
      // Capture metadata from regular callback handler (simulates streamed metadata)
      const capturedCallbackMetadata: {
        metadata?: Record<string, unknown>;
        tags?: string[];
      }[] = [];

      class CaptureHandler extends BaseCallbackHandler {
        name = `capture-${uuidv4()}`;

        async handleChainStart(
          _chain: Serialized,
          _inputs: ChainValues,
          _runId: string,
          _runType?: string,
          tags?: string[],
          metadata?: Record<string, unknown>
        ) {
          capturedCallbackMetadata.push({ tags, metadata });
        }
      }

      // Mock the LangSmith client to capture what gets sent to the tracer
      const createRunMock = vi.fn().mockResolvedValue(undefined);
      const updateRunMock = vi.fn().mockResolvedValue(undefined);
      const mockClient = {
        createRun: createRunMock,
        updateRun: updateRunMock,
      } as LangSmithTracingClientInterface;

      const tracer = new LangChainTracer({ client: mockClient });
      const capture = new CaptureHandler();

      const callbacks = CallbackManager.configure([tracer, capture]);

      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
      });

      await agent.invoke(
        { messages: [new HumanMessage("hi?")] },
        { callbacks: callbacks! }
      );

      // Wait for any async callbacks to complete
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Verify that ls_agent_type is NOT in the regular callback metadata
      // (it should only go to the tracer)
      expect(capturedCallbackMetadata.length).toBeGreaterThan(0);
      for (const { metadata } of capturedCallbackMetadata) {
        expect(metadata?.ls_agent_type).toBeUndefined();
      }

      // Verify that ls_agent_type IS in the tracer metadata (sent to LangSmith)
      expect(createRunMock).toHaveBeenCalled();
      const postedRun = createRunMock.mock.calls[0]?.[0];
      expect(postedRun).toBeDefined();
      expect(postedRun.extra?.metadata?.ls_agent_type).toBe("root");
    });

    it("should allow ls_agent_type to be overridden via configurable", async () => {
      // Mock the LangSmith client to capture what gets sent to the tracer
      const createRunMock = vi.fn().mockResolvedValue(undefined);
      const updateRunMock = vi.fn().mockResolvedValue(undefined);
      const mockClient = {
        createRun: createRunMock,
        updateRun: updateRunMock,
      } as LangSmithTracingClientInterface;

      const tracer = new LangChainTracer({ client: mockClient });

      const callbacks = CallbackManager.configure([tracer]);

      const model = new FakeToolCallingModel();
      const agent = createAgent({
        model,
        tools: [],
      });

      await agent.invoke(
        { messages: [new HumanMessage("hi?")] },
        {
          callbacks: callbacks!,
          configurable: { ls_agent_type: "subagent" },
        }
      );

      // Wait for any async callbacks to complete
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Verify that ls_agent_type is overridden in the tracer metadata
      expect(createRunMock).toHaveBeenCalled();
      const postedRun = createRunMock.mock.calls[0]?.[0];
      expect(postedRun).toBeDefined();
      expect(postedRun.extra?.metadata?.ls_agent_type).toBe("subagent");
    });
  });

  describe("streamEvents inside a LangGraph node", () => {
    it.each(["handler", "plain object"] as const)(
      "delivers each token once to a %s passed in when the outer run is traced",
      async (kind) => {
        let handlerTokens = 0;
        const handleLLMNewToken = (token: string) => {
          if (token) handlerTokens += 1;
        };
        const counter =
          kind === "handler"
            ? BaseCallbackHandler.fromMethods({ handleLLMNewToken })
            : { handleLLMNewToken };
        const agent = createAgent({
          model: new FakeStreamingChatModel({
            chunks: ["Hello", "!", " How are you?"].map(
              (content) => new AIMessageChunk({ content })
            ),
          }),
          tools: [],
        });
        let streamedChunks = 0;
        const graph = new StateGraph(MessagesAnnotation)
          .addNode("run_agent", async () => {
            const events = agent.streamEvents(
              { messages: [new HumanMessage("hi")] },
              { version: "v2", callbacks: [counter] }
            );
            for await (const event of events) {
              if (
                event.event === "on_chat_model_stream" &&
                event.data.chunk.text
              ) {
                streamedChunks += 1;
              }
            }
            return {};
          })
          .addEdge(START, "run_agent")
          .compile();
        const tracer = new LangChainTracer({
          client: {
            createRun: vi.fn().mockResolvedValue(undefined),
            updateRun: vi.fn().mockResolvedValue(undefined),
          } as LangSmithTracingClientInterface,
        });

        await graph.invoke({ messages: [] }, { callbacks: [tracer] });

        expect({ handlerTokens, streamedChunks }).toEqual({
          handlerTokens: 3,
          streamedChunks: 3,
        });
      }
    );
  });

  describe("tool_call_id scoping across turns", () => {
    it.each(["v1", "v2"] as const)(
      "executes repeated tool_call_id across assistant turns in %s",
      async (version) => {
        const executeTool = vi.fn(
          async ({ value }: { value: string }) => `echo:${value}`
        );
        const echoTool = tool(executeTool, {
          name: "echo",
          description: "Echo a value",
          schema: z.object({ value: z.string() }),
        });

        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: [
                { id: "call_1", name: "echo", args: { value: "first" } },
              ],
            }),
            new AIMessage({
              content: "",
              tool_calls: [
                { id: "call_1", name: "echo", args: { value: "second" } },
              ],
            }),
            new AIMessage("done"),
          ],
        });

        const agent = createAgent({
          model,
          tools: [echoTool],
          version,
        });

        const result = await agent.invoke({
          messages: [new HumanMessage("run twice")],
        });

        expect(executeTool).toHaveBeenCalledTimes(2);
        expect(executeTool).toHaveBeenNthCalledWith(
          1,
          { value: "first" },
          expect.anything()
        );
        expect(executeTool).toHaveBeenNthCalledWith(
          2,
          { value: "second" },
          expect.anything()
        );
        expect(result.messages.at(-1)?.content).toBe("done");
      }
    );

    it.each(["v1", "v2"] as const)(
      "does not execute a tool twice when afterModel middleware supplies a ToolMessage in %s",
      async (version) => {
        const executeTool = vi.fn(
          async ({ value }: { value: string }) => `echo:${value}`
        );
        const echoTool = tool(executeTool, {
          name: "echo",
          description: "Echo a value",
          schema: z.object({ value: z.string() }),
        });

        const middleware = createMiddleware({
          name: "preAnswerToolCall",
          afterModel: (state) => {
            const last = state.messages.at(-1);
            if (AIMessage.isInstance(last) && last.tool_calls?.length) {
              return {
                messages: [
                  new ToolMessage({
                    content: "from-middleware",
                    tool_call_id: last.tool_calls[0].id!,
                  }),
                ],
              };
            }
            return undefined;
          },
        });

        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: [
                { id: "call_1", name: "echo", args: { value: "skip" } },
              ],
            }),
            new AIMessage("done"),
          ],
        });

        const agent = createAgent({
          model,
          tools: [echoTool],
          middleware: [middleware],
          version,
        });

        const result = await agent.invoke({
          messages: [new HumanMessage("middleware answers")],
        });

        expect(executeTool).not.toHaveBeenCalled();
        expect(result.messages.at(-1)?.content).toBe("done");
      }
    );
  });
});
