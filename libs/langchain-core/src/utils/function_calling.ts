import {
  StructuredToolInterface,
  StructuredToolParams,
  isLangChainTool,
} from "../tools/types.js";
import { FunctionDefinition, ToolDefinition } from "../language_models/base.js";
import { RunnableToolLike } from "../runnables/base.js";
import { toJsonSchema } from "./json_schema.js";
import { isZodSchemaV4, type InteropZodType } from "./types/zod.js";

// These utility functions were moved to a more appropriate location,
// but we still export them here for backwards compatibility.
export {
  isStructuredTool,
  isStructuredToolParams,
  isRunnableToolLike,
  isLangChainTool,
} from "../tools/types.js";

// A model can override strict after binding. Keep the source off the wire.
const boundSchemas = new WeakMap<FunctionDefinition, InteropZodType>();

/**
 * Formats a `StructuredTool` or `RunnableToolLike` instance into a format
 * that is compatible with OpenAI function calling. If `StructuredTool` or
 * `RunnableToolLike` has a zod schema, the output will be converted into a
 * JSON schema, which is then used as the parameters for the OpenAI tool.
 *
 * @param {StructuredToolInterface | RunnableToolLike} tool The tool to convert to an OpenAI function.
 * @returns {FunctionDefinition} The inputted tool in OpenAI function format.
 */
export function convertToOpenAIFunction(
  tool: StructuredToolInterface | RunnableToolLike | StructuredToolParams,
  fields?:
    | {
        /**
         * If `true`, model output is guaranteed to exactly match the JSON Schema
         * provided in the function definition.
         */
        strict?: boolean;
      }
    | number
): FunctionDefinition {
  // @TODO 0.3.0 Remove the `number` typing
  const fieldsCopy = typeof fields === "number" ? undefined : fields;

  const fn = {
    name: tool.name,
    description: tool.description,
    // OpenAI strict mode requires every property, including Zod defaults.
    parameters: toJsonSchema(
      tool.schema,
      fieldsCopy?.strict ? { io: "output" } : undefined
    ),
    // Do not include the `strict` field if it is `undefined`.
    ...(fieldsCopy?.strict !== undefined ? { strict: fieldsCopy.strict } : {}),
  };
  if (isZodSchemaV4(tool.schema)) boundSchemas.set(fn, tool.schema);
  return fn;
}

/**
 * Formats a `StructuredTool` or `RunnableToolLike` instance into a
 * format that is compatible with OpenAI tool calling. If `StructuredTool` or
 * `RunnableToolLike` has a zod schema, the output will be converted into a
 * JSON schema, which is then used as the parameters for the OpenAI tool.
 *
 * @param {StructuredToolInterface | Record<string, any> | RunnableToolLike} tool The tool to convert to an OpenAI tool.
 * @returns {ToolDefinition} The inputted tool in OpenAI tool format.
 */
export function convertToOpenAITool(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  tool: StructuredToolInterface | Record<string, any> | RunnableToolLike,
  fields?:
    | {
        /**
         * If `true`, model output is guaranteed to exactly match the JSON Schema
         * provided in the function definition.
         */
        strict?: boolean;
      }
    | number
): ToolDefinition {
  // @TODO 0.3.0 Remove the `number` typing
  const fieldsCopy = typeof fields === "number" ? undefined : fields;

  if (isLangChainTool(tool)) {
    return {
      type: "function",
      function: convertToOpenAIFunction(tool, fieldsCopy),
    };
  }

  const toolDef = tool as ToolDefinition;
  if (fieldsCopy?.strict === undefined) return toolDef;

  const fn = { ...toolDef.function, strict: fieldsCopy.strict };
  const schema = boundSchemas.get(toolDef.function);
  if (schema) {
    fn.parameters = toJsonSchema(
      schema,
      fn.strict ? { io: "output" } : undefined
    );
    boundSchemas.set(fn, schema);
  }
  return { ...toolDef, function: fn };
}
