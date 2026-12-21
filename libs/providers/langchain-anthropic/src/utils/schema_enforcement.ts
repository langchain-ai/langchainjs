import type { BaseMessage } from "@langchain/core/messages";
import type { Callbacks } from "@langchain/core/callbacks/manager";
import {
  BaseOutputParser,
  JsonOutputParser,
  OutputParserException,
  StandardSchemaOutputParser,
  StructuredOutputParser,
} from "@langchain/core/output_parsers";
import type { ChatGeneration, Generation } from "@langchain/core/outputs";
import {
  isSerializableSchema,
  type SerializableSchema,
} from "@langchain/core/utils/standard_schema";
import {
  isInteropZodSchema,
  type InteropZodType,
} from "@langchain/core/utils/types";

const SCHEMA_ENFORCEMENT_FAILED = "schema_enforcement_failed";

/** Whether the API stopped this response with `schema_enforcement_failed`. */
export function isSchemaEnforcementFailure(message: BaseMessage): boolean {
  const metadata = message.response_metadata as
    | Record<string, unknown>
    | undefined;
  return metadata?.finish_reason === SCHEMA_ENFORCEMENT_FAILED;
}

/**
 * Throws if the API stopped because the output didn't match the requested
 * schema.
 *
 * Claude Opus 5.6 and Claude Sonnet 5.6 can end a structured output or strict
 * tool response with `stop_reason: "schema_enforcement_failed"`. Its JSON or
 * tool calls can still parse, so the response must be discarded before
 * parsing. Sending the same request again can succeed. When streaming, the
 * stop reason arrives on the last chunk, so partial output is yielded before
 * this throws.
 */
export function throwIfSchemaEnforcementFailed(message?: BaseMessage): void {
  if (message && isSchemaEnforcementFailure(message)) {
    throw new OutputParserException(
      `The model's output did not match the requested schema ` +
        `(stop_reason "${SCHEMA_ENFORCEMENT_FAILED}"). Discard this response; ` +
        `retrying the request can succeed.`,
      message.text
    );
  }
}

function checkGenerations(generations: Generation[] | ChatGeneration[]): void {
  const generation = generations[0];
  if (generation && "message" in generation) {
    throwIfSchemaEnforcementFailed(generation.message);
  }
}

/** `JsonOutputParser` that throws on a schema enforcement failure. */
class AnthropicJsonOutputParser<
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  T extends Record<string, any> = Record<string, any>,
> extends JsonOutputParser<T> {
  async parsePartialResult(
    generations: ChatGeneration[] | Generation[]
  ): Promise<T | undefined> {
    checkGenerations(generations);
    return super.parsePartialResult(generations);
  }

  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ): Promise<T> {
    checkGenerations(generations);
    return super.parseResult(generations, callbacks);
  }
}

/** `StructuredOutputParser` that throws on a schema enforcement failure. */
class AnthropicStructuredOutputParser<
  T extends InteropZodType,
> extends StructuredOutputParser<T> {
  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ) {
    checkGenerations(generations);
    return super.parseResult(generations, callbacks);
  }
}

/** `StandardSchemaOutputParser` that throws on a schema enforcement failure. */
class AnthropicStandardSchemaOutputParser<
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  RunOutput extends Record<string, any> = Record<string, any>,
> extends StandardSchemaOutputParser<RunOutput> {
  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ): Promise<RunOutput> {
    checkGenerations(generations);
    return super.parseResult(generations, callbacks);
  }
}

/**
 * Anthropic counterpart of core's `createContentParser`, whose parsers also
 * throw on a schema enforcement failure.
 */
export function createAnthropicContentParser<
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  RunOutput extends Record<string, any> = Record<string, any>,
>(
  schema:
    | InteropZodType<RunOutput>
    | SerializableSchema<RunOutput>
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    | Record<string, any>
): BaseOutputParser<RunOutput> {
  if (isInteropZodSchema(schema)) {
    return AnthropicStructuredOutputParser.fromZodSchema(
      schema
    ) as BaseOutputParser<RunOutput>;
  }
  if (isSerializableSchema(schema)) {
    return AnthropicStandardSchemaOutputParser.fromSerializableSchema(
      schema
    ) as BaseOutputParser<RunOutput>;
  }
  return new AnthropicJsonOutputParser<RunOutput>();
}
