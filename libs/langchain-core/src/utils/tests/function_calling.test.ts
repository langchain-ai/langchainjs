import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import { test, expect } from "vitest";
import {
  convertToOpenAIFunction,
  convertToOpenAITool,
} from "../function_calling.js";
import { FakeTool } from "../testing/index.js";

test("Zod 4 defaults may be omitted unless strict tool calling is requested", async () => {
  const tool = new FakeTool({
    name: "search",
    description: "Search documents",
    schema: z4.strictObject({
      query: z4.string(),
      limit: z4.number().int().default(10),
    }),
  });

  const converted = convertToOpenAITool(tool);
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
  expect(converted.function).not.toHaveProperty("strict");
  expect(
    convertToOpenAITool(rebound, { strict: false }).function.parameters
  ).toBe(input);
  expect(
    convertToOpenAITool(tool, { strict: false }).function.parameters
  ).toEqual(input);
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
