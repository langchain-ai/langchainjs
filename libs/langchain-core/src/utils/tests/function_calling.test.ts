import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import { test, expect } from "vitest";
import {
  convertToOpenAIFunction,
  convertToOpenAITool,
} from "../function_calling.js";
import { FakeTool } from "../testing/index.js";

test("Zod 4 tools allow omitted defaults when non-strict input is requested", async () => {
  const tool = new FakeTool({
    name: "search",
    description: "Search documents",
    schema: z4.strictObject({
      query: z4.string(),
      limit: z4.number().int().default(10),
    }),
  });

  // Earlier providers set strict after conversion, without passing options.
  expect(convertToOpenAITool(tool).function.parameters).toMatchObject({
    required: ["query", "limit"],
  });
  const converted = convertToOpenAITool(tool, { strict: false });
  const input = converted.function.parameters;
  expect(input).toMatchObject({
    required: ["query"],
    properties: { limit: { default: 10 } },
    additionalProperties: false,
  });
  expect(await tool.invoke({ query: "abc" })).toEqual(
    JSON.stringify({ query: "abc", limit: 10 })
  );

  const strict = convertToOpenAITool(tool, { strict: true }).function;
  expect(strict).toMatchObject({
    strict: true,
    parameters: { required: ["query", "limit"], additionalProperties: false },
  });
  expect(convertToOpenAITool(tool, { strict: true }).function.parameters).toBe(
    strict.parameters
  );
  const rebound = convertToOpenAITool(converted, { strict: true });
  expect(rebound.function).toEqual(strict);
  expect(converted.function).toMatchObject({ strict: false });
  expect(
    convertToOpenAITool(rebound, { strict: false }).function.parameters
  ).toBe(input);
  expect(
    convertToOpenAITool(tool, { strict: false }).function.parameters
  ).toEqual(input);
});

test("preserves Zod defaults across a shallow copy of the function", () => {
  const tool = convertToOpenAITool(
    {
      name: "search",
      description: "Search",
      schema: z4.object({ query: z4.string(), limit: z4.number().default(10) }),
    },
    { strict: false }
  );
  const copy = { ...tool, function: { ...tool.function, description: "Find" } };
  const strict = convertToOpenAITool(copy, { strict: true });
  expect(strict.function).toMatchObject({
    description: "Find",
    parameters: { required: ["query", "limit"] },
  });
});

test("keeps caller-supplied parameters when changing strict mode", () => {
  const tool = convertToOpenAITool({
    name: "search",
    description: "Search",
    schema: z4.object({ query: z4.string() }),
  });
  const parameters = {
    ...tool.function.parameters,
    properties: { query: { type: "string", enum: ["hello"] } },
  };
  tool.function.parameters = parameters;
  const strict = convertToOpenAITool(tool, { strict: true });
  expect(strict.function.parameters).toEqual(parameters);
});

test("honors a copied function's own strict flag unless the caller overrides it", () => {
  const search = {
    name: "search",
    description: "Search",
    schema: z4.object({ query: z4.string(), limit: z4.number().default(10) }),
  };
  for (const strict of [true, false]) {
    const original = convertToOpenAITool(search, { strict: !strict });
    const copy = { ...original, function: { ...original.function, strict } };
    expect(convertToOpenAITool(copy, { io: "input" }).function).toMatchObject({
      strict,
      parameters: { required: strict ? ["query", "limit"] : ["query"] },
    });
    expect(convertToOpenAITool(copy, { strict: !strict })).toEqual(original);
  }
});

test("describes nested inputs without relaxing closed objects", () => {
  const schema = z4.object({
    amount: z4.object({
      value: z4.number(),
      currency: z4.string().default("USD"),
    }),
    items: z4.array(
      z4.object({ name: z4.string(), count: z4.number().default(1) })
    ),
    choice: z4.union([
      z4.object({ key: z4.string().default("x") }),
      z4.number(),
    ]),
    extra: z4.object({ label: z4.string() }).catchall(z4.string()).optional(),
  });
  const tool = { name: "quote", description: "Quote", schema };
  const fn = convertToOpenAIFunction(tool, { strict: false });
  expect(fn.parameters).toMatchObject({
    required: ["amount", "items", "choice"],
    properties: {
      amount: { required: ["value"], additionalProperties: false },
      items: { items: { required: ["name"], additionalProperties: false } },
      choice: { anyOf: [{ additionalProperties: false }, { type: "number" }] },
      extra: { additionalProperties: { type: "string" } },
    },
  });
  expect(
    convertToOpenAIFunction(tool, { strict: true }).parameters
  ).toMatchObject({
    properties: { amount: { required: ["value", "currency"] } },
  });
});

test("Can convert tool to OpenAI Functions format", async () => {
  const tool = new FakeTool({
    name: "faketesttool",
    description: "A fake test tool",
    schema: z.object({
      prop1: z.string(),
      prop2: z.number().describe("Some desc"),
      optionalProp: z.optional(
        z.array(
          z.object({
            nestedRequired: z.string(),
            nestedOptional: z.optional(z.string()),
          })
        )
      ),
    }),
  });
  const result = convertToOpenAIFunction(tool);
  expect(result).toEqual({
    name: "faketesttool",
    description: "A fake test tool",
    parameters: {
      type: "object",
      properties: {
        prop1: {
          type: "string",
        },
        prop2: {
          type: "number",
          description: "Some desc",
        },
        optionalProp: {
          type: "array",
          items: {
            type: "object",
            properties: {
              nestedRequired: {
                type: "string",
              },
              nestedOptional: {
                type: "string",
              },
            },
            required: ["nestedRequired"],
            additionalProperties: false,
          },
        },
      },
      required: ["prop1", "prop2"],
      additionalProperties: false,
      $schema: "http://json-schema.org/draft-07/schema#",
    },
  });
});

test("Can convert tool to OpenAI Tool format", async () => {
  const tool = new FakeTool({
    name: "faketesttool",
    description: "A fake test tool",
    schema: z.object({
      prop1: z.string(),
      prop2: z.number().describe("Some desc"),
      optionalProp: z.optional(
        z.array(
          z.object({
            nestedRequired: z.string(),
            nestedOptional: z.optional(z.string()),
          })
        )
      ),
    }),
  });
  const result = convertToOpenAITool(tool);
  expect(result).toEqual({
    type: "function",
    function: {
      name: "faketesttool",
      description: "A fake test tool",
      parameters: {
        type: "object",
        properties: {
          prop1: {
            type: "string",
          },
          prop2: {
            type: "number",
            description: "Some desc",
          },
          optionalProp: {
            type: "array",
            items: {
              type: "object",
              properties: {
                nestedRequired: {
                  type: "string",
                },
                nestedOptional: {
                  type: "string",
                },
              },
              required: ["nestedRequired"],
              additionalProperties: false,
            },
          },
        },
        required: ["prop1", "prop2"],
        additionalProperties: false,
        $schema: "http://json-schema.org/draft-07/schema#",
      },
    },
  });
});
