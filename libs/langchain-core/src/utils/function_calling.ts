import {
  StructuredToolInterface,
  StructuredToolParams,
  isLangChainTool,
} from "../tools/types.js";
import { FunctionDefinition, ToolDefinition } from "../language_models/base.js";
import { RunnableToolLike } from "../runnables/base.js";
import { toJsonSchema, type JSONSchema } from "./json_schema.js";
import { isZodSchemaV4, type InteropZodType } from "./types/zod.js";

// These utility functions were moved to a more appropriate location,
// but we still export them here for backwards compatibility.
export {
  isStructuredTool,
  isStructuredToolParams,
  isRunnableToolLike,
  isLangChainTool,
} from "../tools/types.js";

type ConversionOptions = {
  /** Ask the model to follow the exact JSON Schema. */
  strict?: boolean;
  /**
   * Use the Zod input shape when the provider accepts omitted defaults.
   * Defaults to output for providers that enable strict mode after conversion.
   * An explicit strict flag takes precedence.
   */
  io?: "input" | "output";
};

// Keep the source on the parameters so copies of the function survive CJS/ESM
// boundaries and caller-supplied replacement schemas remain authoritative.
const zodSource = Symbol.for("langchain.tool.zodSource");
const inputs = new WeakMap<InteropZodType, JSONSchema>();
const outputs = new WeakMap<InteropZodType, JSONSchema>();

function toolParameters(
  schema: InteropZodType,
  { strict, io }: ConversionOptions
) {
  const input = strict === undefined ? io === "input" : !strict;
  const cache = input ? inputs : outputs;
  const cached = cache.get(schema);
  if (cached) return cached;

  const parameters = input
    ? toJsonSchema(schema, {
        io: "input",
        override({ zodSchema, jsonSchema }) {
          // Preserve closed nested objects unless Zod declares a catchall.
          const def = zodSchema._zod.def;
          if (
            def.type === "object" &&
            !("catchall" in def && def.catchall) &&
            jsonSchema.type === "object"
          ) {
            jsonSchema.additionalProperties ??= false;
          }
        },
      })
    : { ...toJsonSchema(schema) };
  Object.defineProperty(parameters, zodSource, { value: schema });
  cache.set(schema, parameters);
  return parameters;
}

/**
 * Formats a `StructuredTool` or `RunnableToolLike` instance into a format
 * that is compatible with OpenAI function calling. If `StructuredTool` or
 * `RunnableToolLike` has a zod schema, the output will be converted into a
 * JSON schema, which is then used as the parameters for the OpenAI tool.
 *
 * @param {StructuredToolInterface | RunnableToolLike} tool The tool to convert to an OpenAI function.
 * @param fields Pass `{ io: "input" }` to allow omitted defaults without sending a strict flag.
 * @returns {FunctionDefinition} The inputted tool in OpenAI function format.
 */
export function convertToOpenAIFunction(
  tool: StructuredToolInterface | RunnableToolLike | StructuredToolParams,
  fields?: ConversionOptions | number
): FunctionDefinition {
  // @TODO 0.3.0 Remove the `number` typing
  const fieldsCopy = typeof fields === "number" ? undefined : fields;

  const { strict } = fieldsCopy ?? {};
  return {
    name: tool.name,
    description: tool.description,
    parameters: isZodSchemaV4(tool.schema)
      ? toolParameters(tool.schema, fieldsCopy ?? {})
      : toJsonSchema(tool.schema),
    ...(strict !== undefined ? { strict } : {}),
  };
}

/**
 * Formats a `StructuredTool` or `RunnableToolLike` instance into a
 * format that is compatible with OpenAI tool calling. If `StructuredTool` or
 * `RunnableToolLike` has a zod schema, the output will be converted into a
 * JSON schema, which is then used as the parameters for the OpenAI tool.
 *
 * @param {StructuredToolInterface | Record<string, any> | RunnableToolLike} tool The tool to convert to an OpenAI tool.
 * @param fields Pass `{ io: "input" }` to allow omitted defaults without sending a strict flag.
 * @returns {ToolDefinition} The inputted tool in OpenAI tool format.
 */
export function convertToOpenAITool(
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  tool: StructuredToolInterface | Record<string, any> | RunnableToolLike,
  fields?: ConversionOptions | number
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
  const fn: FunctionDefinition & { strict?: boolean } = toolDef.function;
  if (!fn || !fieldsCopy) return toolDef;

  const { strict, io } = fieldsCopy;
  const parameters = fn.parameters as { [zodSource]?: InteropZodType };
  const schema = parameters?.[zodSource];
  if (strict === undefined && (!schema || !io)) return toolDef;

  const converted = schema
    ? toolParameters(schema, { strict: strict ?? fn.strict, io })
    : fn.parameters;
  if (strict === undefined && converted === fn.parameters) return toolDef;

  return {
    ...toolDef,
    function: {
      ...fn,
      ...(strict !== undefined ? { strict } : {}),
      ...(schema ? { parameters: converted } : {}),
    },
  };
}
