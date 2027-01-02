import { expectTypeOf, test } from "vitest";
import { z } from "zod/v4";
import type {
  FunctionDefinition,
  ToolDefinition,
} from "../../language_models/base.js";
import {
  convertToOpenAIFunction,
  convertToOpenAITool,
} from "../function_calling.js";

test("tool schema options preserve function, tool and Array.map signatures", () => {
  const tool = {
    name: "search",
    schema: z.object({ limit: z.number().default(10) }),
  };
  expectTypeOf(
    convertToOpenAIFunction(tool, { io: "input" })
  ).toEqualTypeOf<FunctionDefinition>();
  expectTypeOf(
    convertToOpenAITool(tool, { strict: true, io: "output" })
  ).toEqualTypeOf<ToolDefinition>();
  expectTypeOf([tool].map(convertToOpenAITool)).toEqualTypeOf<
    ToolDefinition[]
  >();
  // @ts-expect-error Only Zod's input and output modes are supported.
  convertToOpenAITool(tool, { io: "other" });
});
