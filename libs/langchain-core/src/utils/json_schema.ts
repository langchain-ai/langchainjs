import { toJSONSchema, type $ZodType } from "zod/v4/core";
import { dereference, type Schema } from "@cfworker/json-schema";
import {
  isZodSchemaV3,
  isZodSchemaV4,
  InteropZodType,
  interopZodObjectStrict,
  isZodObjectV4,
  interopZodTransformInputSchema,
} from "./types/zod.js";
import {
  type JsonSchema7Type as JSONSchema,
  zodToJsonSchema,
} from "./zod-to-json-schema/index.js";
import { StandardJSONSchemaV1 } from "@standard-schema/spec";
import { isStandardJsonSchema } from "./standard_schema.js";

export { deepCompareStrict, Validator } from "@cfworker/json-schema";

export type ToJSONSchemaParams = NonNullable<
  Parameters<typeof toJSONSchema>[1]
>;

/**
 * WeakMap cache for Zod/Standard-Schema → JSON Schema conversions.
 *
 * Keyed on the schema object reference. Since Zod schemas are immutable and
 * the same `tool.schema` reference is passed on every LLM call, this
 * eliminates redundant serializations. For example, an agent with 6 tools
 * doing 15 steps across 3 parallel subagents would otherwise run 270
 * identical conversions per invocation.
 *
 * Strict tools use a separate output cache. Custom conversions bypass both.
 *
 * @internal
 */
const _jsonSchemaCache = new WeakMap<object, JSONSchema>();
const _outputSchemaCache = new WeakMap<object, JSONSchema>();

/**
 * Describe the inputs accepted by Zod, including omitted defaults. Keep
 * nested objects closed by default, but honor explicit Zod conversion modes.
 */
function withInputDefaults(params?: ToJSONSchemaParams): ToJSONSchemaParams {
  if (params?.io !== undefined) return params;
  return {
    ...params,
    io: "input",
    override(ctx) {
      const def = ctx.zodSchema._zod.def;
      if (
        def.type === "object" &&
        !("catchall" in def && def.catchall) &&
        ctx.jsonSchema.type === "object" &&
        ctx.jsonSchema.additionalProperties === undefined
      ) {
        ctx.jsonSchema.additionalProperties = false;
      }
      params?.override?.(ctx);
    },
  };
}

/**
 * Converts a Standard JSON schema, Zod schema or JSON schema to a JSON schema.
 * Default conversions and Zod 4 output-only conversions are cached separately.
 * @param schema - The schema to convert.
 * @param params - The parameters to pass to the toJSONSchema function. For
 * zod v4 schemas, `io` defaults to `"input"`.
 * @returns The converted schema.
 */
export function toJsonSchema(
  schema: StandardJSONSchemaV1 | InteropZodType | JSONSchema,
  params?: ToJSONSchemaParams
): JSONSchema {
  let cache;
  if (!params) {
    cache = _jsonSchemaCache;
  } else if (
    params.io === "output" &&
    Object.keys(params).length === 1 &&
    isZodSchemaV4(schema)
  ) {
    cache = _outputSchemaCache;
  }
  const cached = cache?.get(schema);
  if (cached) return cached;

  let result: JSONSchema;

  if (isStandardJsonSchema(schema) && !isZodSchemaV4(schema)) {
    result = schema["~standard"].jsonSchema.input({
      target: "draft-07",
    }) as JSONSchema;
  } else if (isZodSchemaV4(schema)) {
    const zodParams = withInputDefaults(params);
    const inputSchema = interopZodTransformInputSchema(schema, true);
    if (isZodObjectV4(inputSchema)) {
      const strictSchema = interopZodObjectStrict(inputSchema, true);
      result = toJSONSchema(strictSchema as unknown as $ZodType, zodParams);
    } else {
      result = toJSONSchema(schema as unknown as $ZodType, zodParams);
    }
  } else if (isZodSchemaV3(schema)) {
    result = zodToJsonSchema(schema as never);
  } else {
    result = schema as JSONSchema;
  }

  if (
    schema != null &&
    typeof schema === "object" &&
    result != null &&
    typeof result === "object"
  ) {
    cache?.set(schema, result);
  }

  return result;
}

/**
 * Validates if a JSON schema validates only strings. May return false negatives in some edge cases
 * (like recursive or unresolvable refs).
 *
 * @param schema - The schema to validate.
 * @returns `true` if the schema validates only strings, `false` otherwise.
 */
export function validatesOnlyStrings(schema: unknown): boolean {
  // Null, undefined, or empty schema
  if (
    !schema ||
    typeof schema !== "object" ||
    Object.keys(schema).length === 0 ||
    Array.isArray(schema)
  ) {
    return false; // Validates anything, not just strings
  }

  // Explicit type constraint
  if ("type" in schema) {
    if (typeof schema.type === "string") {
      return schema.type === "string";
    }

    if (Array.isArray(schema.type)) {
      // not sure why someone would do `"type": ["string"]` or especially `"type": ["string",
      // "string", "string", ...]` but we're not here to judge
      return schema.type.every((t) => t === "string");
    }
    return false; // Invalid or non-string type
  }

  // Enum with only string values
  if ("enum" in schema) {
    return (
      Array.isArray(schema.enum) &&
      schema.enum.length > 0 &&
      schema.enum.every((val) => typeof val === "string")
    );
  }

  // String constant
  if ("const" in schema) {
    return typeof schema.const === "string";
  }

  // Schema combinations
  if ("allOf" in schema && Array.isArray(schema.allOf)) {
    // If any subschema validates only strings, then the overall schema validates only strings
    return schema.allOf.some((subschema) => validatesOnlyStrings(subschema));
  }

  if (
    ("anyOf" in schema && Array.isArray(schema.anyOf)) ||
    ("oneOf" in schema && Array.isArray(schema.oneOf))
  ) {
    const subschemas = (
      "anyOf" in schema ? schema.anyOf : schema.oneOf
    ) as unknown[];

    // All subschemas must validate only strings
    return (
      subschemas.length > 0 &&
      subschemas.every((subschema) => validatesOnlyStrings(subschema))
    );
  }

  // We're not going to try on this one, it's too complex - we just assume if it has a "not" key and hasn't matched one of the above checks, it's not a string schema.
  if ("not" in schema) {
    return false; // The not case can validate non-strings
  }

  if ("$ref" in schema && typeof schema.$ref === "string") {
    const ref = schema.$ref as string;
    const resolved = dereference(schema as Schema);
    if (resolved[ref]) {
      return validatesOnlyStrings(resolved[ref]);
    }
    return false;
  }

  // ignore recursive refs and other cases where type is omitted for now
  // ignore other cases for now where type is omitted

  return false;
}

// Re-export of the types used throughout langchain for json schema serialization.
// The plan is to eventually nix zod-to-json-schema altogether in place for
// zod v4 / a more standardized way of serializing validated inputs, so its re-exported
// here to remove the dependency on zod-to-json-schema in downstream packages until
// a determination is made.

export {
  type JsonSchema7Type,
  type JsonSchema7Type as JSONSchema,
  type JsonSchema7ArrayType,
  type JsonSchema7ObjectType,
  type JsonSchema7StringType,
  type JsonSchema7NumberType,
  type JsonSchema7NullableType,
} from "./zod-to-json-schema/index.js";
