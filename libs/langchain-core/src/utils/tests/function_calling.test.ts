import { z } from "zod/v3";
import { test, expect } from "vitest";
import {
  convertToOpenAIFunction,
  convertToOpenAITool,
} from "../function_calling.js";
import { FakeTool } from "../testing/index.js";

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

test("convertToOpenAITool does not mutate a plain tool definition when setting strict", async () => {
  const tool = {
    type: "function" as const,
    function: {
      name: "get_weather",
      description: "Get the weather",
      parameters: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
      },
    },
  };

  const result = convertToOpenAITool(tool, { strict: true });

  expect(result).toEqual({
    type: "function",
    function: { ...tool.function, strict: true },
  });
  // The caller's object must be left untouched...
  expect(tool.function).not.toHaveProperty("strict");
  expect(result).not.toBe(tool);
  expect(result.function).not.toBe(tool.function);

  // ...so reusing it without `strict` does not inherit the earlier value.
  const reused = convertToOpenAITool(tool);
  expect(reused.function).not.toHaveProperty("strict");
});

test("convertToOpenAITool can override strict on a frozen plain tool definition", async () => {
  const tool = Object.freeze({
    type: "function" as const,
    function: Object.freeze({
      name: "get_weather",
      parameters: { type: "object", properties: {} },
      strict: true,
    }),
  });

  const result = convertToOpenAITool(tool, { strict: false });

  expect(result.function).toEqual({ ...tool.function, strict: false });
  expect(tool.function.strict).toBe(true);
});
