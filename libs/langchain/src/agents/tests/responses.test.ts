import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";

import { ChatOpenAI } from "@langchain/openai";
import { ChatAnthropic } from "@langchain/anthropic";
import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import type { SerializableSchema } from "@langchain/core/utils/standard_schema";

import { fakeModel } from "@langchain/core/testing";

import {
  createAgent,
  createMiddleware,
  toolStrategy,
  providerStrategy,
} from "../index.js";
import { FakeToolCallingModel, FakeToolCallingChatModel } from "./utils.js";
import {
  hasSupportForJsonSchemaOutput,
  ProviderStrategy,
  ToolStrategy,
} from "../responses.js";

function makeSerializableSchema(
  jsonSchema: Record<string, unknown> = {
    type: "object",
    properties: {
      foo: { type: "string" },
    },
    required: ["foo"],
  }
): SerializableSchema {
  return {
    "~standard": {
      version: 1 as const,
      vendor: "test",
      validate: (value: unknown) => ({ value }),
      jsonSchema: {
        input: () => jsonSchema,
        output: () => jsonSchema,
      },
    },
  } as unknown as SerializableSchema;
}

describe("structured output handling", () => {
  describe("toolStrategy", () => {
    describe("multiple structured output tool calls", () => {
      it("should retry by default when multiple structured outputs are called", async () => {
        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: [
                { name: "extract-1", args: { foo: "foo" }, id: "call_1" },
                { name: "extract-2", args: { bar: "bar" }, id: "call_2" },
              ],
            }),
            new AIMessage({
              content: "",
              tool_calls: [
                {
                  name: "extract-1",
                  args: { foo: "valid structured value" },
                  id: "call_1",
                },
              ],
            }),
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy([
            z.object({
              foo: z.string(),
            }),
            z.object({
              bar: z.string(),
            }),
          ]),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });

        expect(res.messages.length).toBeGreaterThan(1);
        expect(
          res.messages.some(
            (msg) =>
              typeof msg.content === "string" &&
              msg.content.includes("The model has called multiple tools")
          )
        ).toBe(true);
        expect(res.structuredResponse).toEqual({
          foo: "valid structured value",
        });
      });

      it("should throw if error handler is set to false", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [
              /**
               * `extract-3` and `extract-5` are the computed function names for the json schemas
               */
              { name: "extract-3", args: { foo: "foo" }, id: "call_1" },
              { name: "extract-4", args: { bar: "bar" }, id: "call_2" },
            ],
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            [
              z.object({
                foo: z.string(),
              }),
              z.object({
                bar: z.string(),
              }),
            ],
            {
              handleError: false,
            }
          ),
        });

        await expect(
          agent.invoke({
            messages: [{ role: "user", content: "hi" }],
          })
        ).rejects.toThrow("The model has called multiple tools");
      });

      it("should retry if error handler is set to true", async () => {
        const toolCalls = [
          { name: "extract-5", args: { foo: "foo" }, id: "call_1" },
          { name: "extract-6", args: { bar: "bar" }, id: "call_2" },
        ];
        const toolCall2 = [
          {
            name: "extract-5",
            args: { foo: "valid structured value" },
            id: "call_3",
          },
        ];
        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: toolCalls,
            }),
            new AIMessage({
              content: "",
              tool_calls: toolCall2,
            }),
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            [
              z.object({
                foo: z.string(),
              }),
              z.object({
                bar: z.string(),
              }),
            ],
            {
              handleError: true,
            }
          ),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi!" }],
        });

        expect(res.messages).toHaveLength(6);
        expect(res.messages[0].content).toContain("hi!");
        expect((res.messages[1] as AIMessage).tool_calls).toEqual(toolCalls);
        expect(res.messages[2].content).toContain(
          "The model has called multiple tools"
        );
        expect((res.messages[3] as AIMessage).tool_calls).toEqual(toolCall2);
        expect(res.messages[4].content).toContain(
          JSON.stringify({
            foo: "valid structured value",
          })
        );
        expect(res.messages[5].content).toContain(
          "Returning structured response"
        );
        expect(res.structuredResponse).toEqual({
          foo: "valid structured value",
        });
      });

      it("should retry if the error handler is set to the MultipleStructuredOutputsError", async () => {
        const toolCalls = [
          { name: "extract-7", args: { foo: "foo" }, id: "call_1" },
          { name: "extract-8", args: { bar: "bar" }, id: "call_2" },
        ];
        const toolCall2 = [
          {
            name: "extract-7",
            args: { foo: "fixed structured value" },
            id: "call_3",
          },
        ];
        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: [
                { name: "extract-7", args: { foo: "foo" }, id: "call_1" },
                { name: "extract-8", args: { bar: "bar" }, id: "call_2" },
              ],
            }),
            new AIMessage({
              content: "",
              tool_calls: [
                {
                  name: "extract-7",
                  args: { foo: "fixed structured value" },
                  id: "call_3",
                },
              ],
            }),
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            [
              z.object({
                foo: z.string(),
              }),
              z.object({
                bar: z.string(),
              }),
            ],
            {
              handleError: () => "foobar",
            }
          ),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi!" }],
        });

        expect(res.messages).toHaveLength(6);
        expect(res.messages[0].content).toContain("hi!");
        expect((res.messages[1] as AIMessage).tool_calls).toEqual(toolCalls);
        expect(res.messages[2].content).toContain("foobar");
        expect((res.messages[3] as AIMessage).tool_calls).toEqual(toolCall2);
        expect(res.messages[4].content).toContain(
          JSON.stringify({
            foo: "fixed structured value",
          })
        );
        expect(res.messages[5].content).toContain(
          "Returning structured response"
        );
        expect(res.structuredResponse).toEqual({
          foo: "fixed structured value",
        });
      });

      it("should throw if error handler throws an error", async () => {
        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({
              content: "",
              tool_calls: [
                { name: "extract-9", args: { foo: "foo" }, id: "call_1" },
                { name: "extract-10", args: { bar: "bar" }, id: "call_2" },
              ],
            }),
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            [
              z.object({
                foo: z.string(),
              }),
              z.object({
                bar: z.string(),
              }),
            ],
            {
              handleError: () => {
                throw new Error("foobar");
              },
            }
          ),
        });

        await expect(
          agent.invoke({
            messages: [{ role: "user", content: "hi" }],
          })
        ).rejects.toThrow("foobar");
      });
    });

    describe("single structured output tool call", () => {
      it("should retry if error handler is set to true", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [{ name: "extract-11", args: { bar: "foo" }, id: "call_1" }],
            [
              {
                name: "extract-11",
                args: { foo: "fixed structured value" },
                id: "call_2",
              },
            ],
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            z.object({
              foo: z.string(),
            }),
            {
              handleError: true,
            }
          ),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });
        expect(res.messages.length).toBe(6);
        expect(
          res.messages.some(
            (msg) =>
              typeof msg.content === "string" &&
              msg.content.includes("Failed to parse structured output")
          )
        ).toBe(true);
        expect(res.structuredResponse).toEqual({
          foo: "fixed structured value",
        });
      });

      it("should return a structured response if it matches the schema", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [
              { name: "something", args: { result: 123 }, id: "call_1" },
              { name: "extract-12", args: { foo: "bar" }, id: "call_2" },
            ],
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            z.object({
              foo: z.string(),
            })
          ),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });

        expect(res.structuredResponse).toEqual({ foo: "bar" });
      });

      it("should return a structured response if it matches the schema and toolMessageContent is provided", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [{ name: "extract-13", args: { foo: "bar" }, id: "call_1" }],
          ],
        });

        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy(
            z.object({
              foo: z.string(),
            }),
            {
              toolMessageContent: "foobar",
            }
          ),
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });

        expect(res.structuredResponse).toEqual({ foo: "bar" });
        /**
         * We expect 3 messages:
         * 1. The user message
         * 2. The AI message calling the tool
         * 3. The tool message
         * 4. A structured response message (for compatibility with some models)
         */
        expect(res.messages.length).toBe(4);
        expect(res.messages.at(-1)?.content).toContain("foobar");
      });

      it("should return structured response if it matches one of the schemas", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [{ name: "extract-15", args: { bar: "foo" }, id: "call_1" }],
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: toolStrategy([
            z.object({
              foo: z.string(),
            }),
            z.object({
              bar: z.string(),
            }),
          ]),
        });
        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });
        expect(res.structuredResponse).toEqual({ bar: "foo" });
      });
    });

    describe("schema title extraction", () => {
      it("should use title from Zod v4 schema with .meta({ title })", () => {
        const zodSchema = z4
          .object({
            status: z4.string(),
          })
          .meta({ title: "my_custom_tool" });

        const [strategy] = toolStrategy(zodSchema);

        expect(strategy.name).toBe("my_custom_tool");
      });

      it("should use title from JSON schema", () => {
        const jsonSchema = {
          type: "object" as const,
          title: "my_json_tool",
          properties: {
            status: { type: "string" },
          },
        };

        const [strategy] = toolStrategy(jsonSchema);

        expect(strategy.name).toBe("my_json_tool");
      });

      it("should fall back to extract-{n} when no title is provided", () => {
        const zodSchema = z4.object({
          status: z4.string(),
        });

        const [strategy] = toolStrategy(zodSchema);

        expect(strategy.name).toMatch(/^extract-\d+$/);
      });

      it("should use title from ToolStrategy.fromSchema with Zod v4 schema", () => {
        const zodSchema = z4
          .object({
            result: z4.number(),
          })
          .meta({ title: "calculate_result" });

        const strategy = ToolStrategy.fromSchema(zodSchema);

        expect(strategy.name).toBe("calculate_result");
      });

      it("should use title from ToolStrategy.fromSchema with JSON schema", () => {
        const jsonSchema = {
          type: "object" as const,
          title: "get_data",
          properties: {
            value: { type: "number" },
          },
        };

        const strategy = ToolStrategy.fromSchema(jsonSchema);

        expect(strategy.name).toBe("get_data");
      });
    });
  });

  describe("providerStrategy", () => {
    describe("use provider strategy directly", () => {
      it("should not throw error if use provider strategy directly", async () => {
        const model = new FakeToolCallingModel({
          toolCalls: [
            [{ name: "extract-16", args: { foo: "bar" }, id: "call_2" }],
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: providerStrategy(
            z.object({
              foo: z.string(),
            })
          ),
        });

        await expect(
          agent.invoke({
            messages: [{ role: "user", content: "hi" }],
          })
        ).resolves.not.toThrowError();
      });
    });

    describe("error handling on parse failure", () => {
      const errorMessage = /did not satisfy the provided response/;

      it("should throw when a terminal response cannot be parsed as JSON", async () => {
        const model = fakeModel().respond(
          new AIMessage({ content: "I cannot answer that question." })
        );
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: providerStrategy(
            z.object({
              temperature: z.number(),
            })
          ),
        });

        await expect(
          agent.invoke({ messages: [{ role: "user", content: "hi" }] })
        ).rejects.toThrow(errorMessage);
      });

      it("should throw when a terminal response is valid JSON but does not satisfy the schema", async () => {
        const model = fakeModel().respond(
          new AIMessage({ content: '{"foo":"bar"}' })
        );
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: providerStrategy(
            z.object({
              temperature: z.number(),
            })
          ),
        });

        await expect(
          agent.invoke({ messages: [{ role: "user", content: "hi" }] })
        ).rejects.toThrow(errorMessage);
      });

      it("should throw when a bare Zod responseFormat auto-promoted to providerStrategy fails to parse", async () => {
        const model = new FakeToolCallingChatModel({
          responses: [
            new AIMessage({ content: "I cannot answer that question." }),
          ],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: z.object({
            temperature: z.number(),
          }),
        });

        await expect(
          agent.invoke({ messages: [{ role: "user", content: "hi" }] })
        ).rejects.toThrow(errorMessage);
      });
    });

    describe("strict flag", () => {
      it("keeps Zod 4 defaults required only for strict provider output", () => {
        const schema = z4.object({
          query: z4.string(),
          limit: z4.number().default(10),
        });
        expect(providerStrategy(schema).schema.required).toEqual([
          "query",
          "limit",
        ]);
        expect(
          providerStrategy({ schema, strict: false }).schema.required
        ).toEqual(["query"]);
      });

      it("should default to true when strict is not provided", () => {
        const strategy = ProviderStrategy.fromSchema(
          z.object({
            foo: z.string(),
          })
        );
        expect(strategy.strict).toBe(true);
      });

      it("should set strict to false when explicitly provided as false", () => {
        const strategy = ProviderStrategy.fromSchema(
          z.object({
            foo: z.string(),
          }),
          false
        );
        expect(strategy.strict).toBe(false);
      });

      it("should work with providerStrategy helper function", () => {
        const strategyDefault = providerStrategy(
          z.object({
            foo: z.string(),
          })
        );
        expect(strategyDefault.strict).toBe(true);

        const strategyStrict = providerStrategy({
          schema: z.object({
            foo: z.string(),
          }),
          strict: false,
        });
        expect(strategyStrict.strict).toBe(false);
      });
    });
  });

  describe("Standard Schema support", () => {
    describe("toolStrategy with Standard Schema", () => {
      it("should accept a single Standard Schema", () => {
        const schema = makeSerializableSchema();
        const [strategy] = toolStrategy(schema);

        expect(strategy).toBeInstanceOf(ToolStrategy);
        expect(strategy.schema).toEqual({
          type: "object",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
      });

      it("should accept an array of Standard Schemas", () => {
        const schema1 = makeSerializableSchema({
          type: "object",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
        const schema2 = makeSerializableSchema({
          type: "object",
          properties: { bar: { type: "number" } },
          required: ["bar"],
        });
        const strategies = toolStrategy([schema1, schema2]);

        expect(strategies).toHaveLength(2);
        expect(strategies[0]).toBeInstanceOf(ToolStrategy);
        expect(strategies[1]).toBeInstanceOf(ToolStrategy);
      });

      it("should return a structured response with Standard Schema via toolStrategy", async () => {
        const schema = makeSerializableSchema();
        const strategies = toolStrategy(schema);
        const [strategy] = strategies;
        const toolName = strategy.name;

        const model = new FakeToolCallingModel({
          toolCalls: [[{ name: toolName, args: { foo: "bar" }, id: "call_1" }]],
        });
        const agent = createAgent({
          model,
          tools: [],
          responseFormat: strategies,
        });

        const res = await agent.invoke({
          messages: [{ role: "user", content: "hi" }],
        });

        expect(res.structuredResponse).toEqual({ foo: "bar" });
      });
    });

    describe("providerStrategy with Standard Schema", () => {
      it("should accept a Standard Schema directly", () => {
        const schema = makeSerializableSchema();
        const strategy = providerStrategy(schema);

        expect(strategy).toBeInstanceOf(ProviderStrategy);
        expect(strategy.schema).toEqual({
          type: "object",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
      });

      it("should accept a Standard Schema in options object", () => {
        const schema = makeSerializableSchema();
        const strategy = providerStrategy({ schema, strict: false });

        expect(strategy).toBeInstanceOf(ProviderStrategy);
        expect(strategy.strict).toBe(false);
      });
    });

    describe("ProviderStrategy.parse", () => {
      const parseSchema = z.object({ result: z.string() });

      it("should parse structured output from a plain string response", () => {
        const strategy = providerStrategy(parseSchema);
        const parsed = strategy.parse(
          new AIMessage({ content: JSON.stringify({ result: "ok" }) })
        );
        expect(parsed).toEqual({ result: "ok" });
      });

      it("should parse structured output from the first text block in array content", () => {
        const strategy = providerStrategy(parseSchema);
        const parsed = strategy.parse(
          new AIMessage({
            content: [{ type: "text", text: JSON.stringify({ result: "ok" }) }],
          })
        );
        expect(parsed).toEqual({ result: "ok" });
      });

      it("should skip a leading thought text block and parse the structured response", () => {
        // Regression test for #11435: @langchain/google represents a Gemini
        // thought summary as `{ type: "text", thought: true }` followed by the
        // structured JSON block. parse() must ignore the thought block.
        const strategy = providerStrategy(parseSchema);
        const parsed = strategy.parse(
          new AIMessage({
            content: [
              {
                type: "text",
                thought: true,
                text: "A returned thought summary.",
              },
              { type: "text", text: JSON.stringify({ result: "ok" }) },
            ],
          })
        );
        expect(parsed).toEqual({ result: "ok" });
      });
    });

    describe("ToolStrategy.fromSchema with Standard Schema", () => {
      it("should create a ToolStrategy from a Standard Schema", () => {
        const schema = makeSerializableSchema({
          type: "object",
          title: "my_standard_tool",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
        const strategy = ToolStrategy.fromSchema(schema);

        expect(strategy.name).toBe("my_standard_tool");
        expect(strategy.schema).toEqual({
          type: "object",
          title: "my_standard_tool",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
      });
    });

    describe("ProviderStrategy.fromSchema with Standard Schema", () => {
      it("should create a ProviderStrategy from a Standard Schema", () => {
        const schema = makeSerializableSchema();
        const strategy = ProviderStrategy.fromSchema(schema);

        expect(strategy).toBeInstanceOf(ProviderStrategy);
        expect(strategy.schema).toEqual({
          type: "object",
          properties: { foo: { type: "string" } },
          required: ["foo"],
        });
        expect(strategy.strict).toBe(true);
      });
    });
  });
});

describe("hasSupportForJsonSchemaOutput", () => {
  it("should return false for undefined model", () => {
    expect(hasSupportForJsonSchemaOutput(undefined)).toBe(false);
  });

  it("should use model.profile.structuredOutput to determine support", () => {
    const model = new FakeToolCallingModel({});
    expect(hasSupportForJsonSchemaOutput(model)).toBe(false);
    const model2 = new FakeToolCallingChatModel({});
    expect(hasSupportForJsonSchemaOutput(model2)).toBe(true);
  });

  it("should return true for OpenAI models whose profile reports structuredOutput", () => {
    const model = new ChatOpenAI({
      model: "gpt-4o",
    });
    expect(hasSupportForJsonSchemaOutput(model)).toBe(true);
  });

  it("should return false for OpenAI models whose profile does not report structuredOutput", () => {
    const model = new ChatOpenAI({
      model: "gpt-3.5-turbo",
    });
    expect(hasSupportForJsonSchemaOutput(model)).toBe(false);
  });

  it("should return false for Anthropic models whose profile does not report structuredOutput", () => {
    const model = new ChatAnthropic({
      model: "claude-sonnet-4-5-20250929",
      anthropicApiKey: "foobar",
    });
    expect(hasSupportForJsonSchemaOutput(model)).toBe(false);
  });
});

describe("Zod 4 defaults in structured responses", () => {
  const schema = z4
    .object({
      query: z4.string(),
      limit: z4.number().default(10),
    })
    .meta({ title: "search" });
  const messages = [new HumanMessage("search")];
  const input = { query: "abc" };
  const forceStrict = createMiddleware({
    name: "forceStrict",
    wrapModelCall: (request, handler) =>
      handler({ ...request, modelSettings: { strict: true } }),
  });

  it("applies defaults before asynchronous validation of the first tool result", async () => {
    const check = vi.fn(async (value: { limit: number }) => value.limit === 10);
    const model = fakeModel().respondWithTools([
      { name: "search", args: input },
    ]);
    const agent = createAgent({
      model,
      tools: [],
      responseFormat: toolStrategy(
        schema.refine(check).meta({ title: "search" }),
        { handleError: false }
      ),
    });
    const result = await agent.invoke({ messages });
    expect(result.structuredResponse).toEqual({ ...input, limit: 10 });
    expect(check).toHaveBeenCalledOnce();
  });

  it("keeps the original tool arguments in messages when Zod returns a BigInt", async () => {
    const args = { id: "1234" };
    const agent = createAgent({
      model: fakeModel().respondWithTools([{ name: "read_id", args }]),
      tools: [],
      responseFormat: toolStrategy(
        z4
          .object({ id: z4.string().transform(BigInt) })
          .meta({ title: "read_id" })
      ),
    });
    const result = await agent.invoke({ messages });
    expect(result.structuredResponse).toEqual({ id: 1234n });
    expect(result.messages.at(-2)?.content).toBe(JSON.stringify(args));
    expect(result.messages.at(-1)?.content).toContain(JSON.stringify(args));
  });

  it("uses the middleware override for provider requests and parsing", async () => {
    const model = fakeModel().respond(new AIMessage(JSON.stringify(input)));
    const bind = vi.spyOn(model, "bindTools");
    const agent = createAgent({
      model,
      tools: [],
      responseFormat: providerStrategy(
        schema.refine(async ({ limit }) => limit === 10)
      ),
      middleware: [
        createMiddleware({
          name: "relaxStrict",
          wrapModelCall: (request, handler) =>
            handler({ ...request, modelSettings: { strict: false } }),
        }),
      ],
    });
    const result = await agent.invoke({ messages });
    expect(result.structuredResponse).toEqual({ ...input, limit: 10 });
    expect(bind.mock.calls[0]).toMatchObject([
      [],
      {
        response_format: {
          json_schema: { strict: false, schema: { required: ["query"] } },
        },
      },
    ]);
  });

  it("preserves nested object restrictions when accepting omitted defaults", () => {
    const nested = z4.object({ payload: schema.optional() });
    const format = providerStrategy({ schema: nested, strict: false });
    expect(
      format.parse(new AIMessage(JSON.stringify({ payload: input })))
    ).toEqual({
      payload: { ...input, limit: 10 },
    });
    expect(
      format.parse(
        new AIMessage(
          JSON.stringify({
            payload: { ...input, extra: true },
          })
        )
      )
    ).toBeUndefined();
  });

  it("reads tool metadata from the input shape for a defaulted transform", () => {
    const withTransform = z4
      .object({
        value: z4
          .string()
          .transform((s) => s.toUpperCase())
          .default("ok"),
      })
      .meta({ title: "read", description: "Read a value" });
    const [strategy] = toolStrategy(withTransform);
    expect(strategy.tool.function).toMatchObject({
      name: "read",
      description: "Read a value",
    });
    expect(strategy.parse({})).toEqual({ value: "ok" });
    expect(strategy.parse({ value: "go" })).toEqual({ value: "GO" });
  });

  it("returns a falsy value produced from a default", async () => {
    const enabled = z4
      .object({ enabled: z4.boolean().default(false) })
      .transform((value) => value.enabled);
    const agent = createAgent({
      model: fakeModel().respond(new AIMessage("{}")),
      tools: [],
      responseFormat: providerStrategy({ schema: enabled, strict: false }),
    });
    const result = await agent.invoke({ messages });
    expect(result.structuredResponse).toBe(false);
  });

  it("preserves errors thrown by a user refinement", () => {
    const error = new Error("refinement failed");
    const throwing = schema.refine(() => {
      throw error;
    });
    expect(() => toolStrategy(throwing)[0].parse(input)).toThrow(error);
    expect(() =>
      providerStrategy({ schema: throwing, strict: false }).parse(
        new AIMessage(JSON.stringify(input))
      )
    ).toThrow(error);
  });

  it("resolves a model's strict default before binding extraction tools", async () => {
    const args = { ...input, limit: 3 };
    const model = Object.assign(
      fakeModel().respondWithTools([{ name: "search", args }]),
      { supportsStrictToolCalling: true }
    );
    const bind = vi.spyOn(model, "bindTools");
    const responseFormat = toolStrategy(schema);
    const agent = createAgent({ model, tools: [], responseFormat });
    await agent.invoke({ messages });
    expect(bind.mock.calls[0][0]).toMatchObject([
      {
        function: {
          strict: true,
          parameters: { required: ["query", "limit"] },
        },
      },
    ]);
    expect(responseFormat[0].schema.required).toEqual(["query"]);
  });

  it("honors a model's strict default for extraction tools", () => {
    const model = new ChatOpenAI({
      model: "gpt-4o",
      apiKey: "test",
      supportsStrictToolCalling: true,
    });
    const [strategy] = toolStrategy(schema);
    expect(
      model.invocationParams({ tools: [strategy.tool] }).tools
    ).toMatchObject([
      {
        function: {
          strict: true,
          parameters: { required: ["query", "limit"] },
        },
      },
    ]);
  });

  it("keeps defaults required when middleware enables strict extraction", async () => {
    const args = { ...input, limit: 3 };
    const model = fakeModel().respondWithTools([{ name: "search", args }]);
    const bind = vi.spyOn(model, "bindTools");
    const responseFormat = toolStrategy(schema);
    const agent = createAgent({
      model,
      tools: [],
      responseFormat,
      middleware: [forceStrict],
    });
    const result = await agent.invoke({ messages });
    expect(result.structuredResponse).toEqual(args);
    expect(bind.mock.calls[0][0]).toMatchObject([
      {
        function: {
          name: "search",
          parameters: { required: ["query", "limit"] },
        },
      },
    ]);
    expect(responseFormat[0].schema.required).toEqual(["query"]);
    expect(responseFormat[0].withStrict(true).withStrict(false).schema).toEqual(
      responseFormat[0].schema
    );
  });
});

describe("native structured output does not force strict tools", () => {
  const echo = tool(async () => "ok", {
    name: "echo",
    description: "Echo the text.",
    schema: z.object({ text: z.string(), times: z.number().optional() }),
  });
  const schema = z.object({ answer: z.string() });

  /** Spy on bindTools, run the agent, and return the options it bound with. */
  async function bindOptions(
    responseFormat: ProviderStrategy<Record<string, unknown>>,
    middleware?: Parameters<typeof createAgent>[0]["middleware"]
  ) {
    const model = new FakeToolCallingChatModel({
      responses: [new AIMessage('{"answer":"ok"}')],
    });
    const bindTools = vi.spyOn(model, "bindTools");
    const agent = createAgent({
      model,
      tools: [echo],
      responseFormat,
      middleware,
    });
    await agent.invoke({ messages: [new HumanMessage("hi")] });
    // `bindTools` is declared with a single `tools` param, but the agent passes
    // call options as a 2nd argument at runtime. Widen the captured call to read
    // the `strict` flag and `response_format` it bound with.
    const [, options] = bindTools.mock.calls[0] as unknown as [
      unknown,
      { strict?: boolean; response_format?: unknown } | undefined,
    ];
    return options ?? {};
  }

  it("leaves tools non-strict for a default ProviderStrategy (strict defaults true)", async () => {
    const opts = await bindOptions(ProviderStrategy.fromSchema(schema));
    expect(opts.strict).toBeUndefined();
    expect(opts.response_format).toBeDefined(); // native output still requested
  });

  it("honors an explicit modelSettings.strict override", async () => {
    const forceStrict = createMiddleware({
      name: "forceStrict",
      wrapModelCall: async (request, handler) =>
        handler({ ...request, modelSettings: { strict: true } }),
    });
    const withDefault = z4.object({ answer: z4.string().default("ok") });
    const opts = await bindOptions(
      ProviderStrategy.fromSchema(withDefault, false),
      [forceStrict]
    );
    expect(opts.strict).toBe(true);
    expect(opts.response_format).toMatchObject({
      json_schema: { strict: true, schema: { required: ["answer"] } },
    });
  });

  it("keeps tools non-strict for an explicit providerStrategy strict: false", async () => {
    const opts = await bindOptions(ProviderStrategy.fromSchema(schema, false));
    expect(opts.strict).toBeUndefined();
  });
});
