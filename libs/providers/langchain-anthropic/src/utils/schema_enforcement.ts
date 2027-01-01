import {
  AIMessageChunk,
  type BaseMessage,
  isBaseMessage,
} from "@langchain/core/messages";
import type { Callbacks } from "@langchain/core/callbacks/manager";
import {
  BaseOutputParser,
  JsonOutputParser,
  OutputParserException,
  StandardSchemaOutputParser,
  StructuredOutputParser,
} from "@langchain/core/output_parsers";
import {
  ChatGenerationChunk,
  type ChatGeneration,
  type Generation,
} from "@langchain/core/outputs";
import { deepCompareStrict } from "@langchain/core/utils/json_schema";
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

/**
 * Checks for a schema enforcement failure, then keeps only the last text
 * block of a response with several.
 *
 * With server tools, Claude can write text or stale JSON in text blocks before
 * the tool call; the structured output is the last text block. The generation's
 * `text` joins every block, which would parse the wrong object or fail.
 */
function prepareGenerations<G extends Generation | ChatGeneration>(
  generations: G[]
): G[] {
  const generation = generations[0];
  if (!generation || !("message" in generation)) {
    return generations;
  }
  throwIfSchemaEnforcementFailed(generation.message);
  const { content } = generation.message;
  if (!Array.isArray(content)) {
    return generations;
  }
  const texts = content.flatMap((block) =>
    typeof block === "object" &&
    block !== null &&
    block.type === "text" &&
    "text" in block &&
    typeof block.text === "string" &&
    block.text.trim() !== ""
      ? [block.text]
      : []
  );
  if (texts.length < 2) {
    return generations;
  }
  return [
    {
      text: texts[texts.length - 1],
      message: generation.message,
      generationInfo: generation.generationInfo,
    } as G,
  ];
}

/**
 * `JsonOutputParser` that throws on a schema enforcement failure and parses
 * the last text block.
 */
class AnthropicJsonOutputParser<
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  T extends Record<string, any> = Record<string, any>,
> extends JsonOutputParser<T> {
  async parsePartialResult(
    generations: ChatGeneration[] | Generation[]
  ): Promise<T | undefined> {
    return super.parsePartialResult(prepareGenerations(generations));
  }

  /**
   * Core's cumulative transform only accepts string content. Claude streams
   * content blocks whenever thinking or tools are on, which is always the case
   * on models with always-on thinking, so accumulate the message chunks here.
   */
  override async *_transform(
    inputGenerator: AsyncGenerator<string | BaseMessage>
  ): AsyncGenerator<T> {
    let accumulated: AIMessageChunk | undefined;
    let accumulatedText = "";
    let prevParsed: T | undefined;
    for await (const chunk of inputGenerator) {
      let parsed: T | undefined;
      if (isBaseMessage(chunk)) {
        const messageChunk = AIMessageChunk.isInstance(chunk)
          ? chunk
          : new AIMessageChunk({
              content: chunk.content,
              response_metadata: chunk.response_metadata,
            });
        accumulated = accumulated
          ? accumulated.concat(messageChunk)
          : messageChunk;
        parsed = await this.parsePartialResult([
          new ChatGenerationChunk({
            message: accumulated,
            text: accumulated.text,
          }),
        ]);
      } else {
        accumulatedText += chunk;
        parsed = await this.parsePartialResult([{ text: accumulatedText }]);
      }
      if (
        parsed !== undefined &&
        parsed !== null &&
        !deepCompareStrict(parsed, prevParsed)
      ) {
        if (this.diff) {
          yield this._diff(prevParsed, parsed) as unknown as T;
        } else {
          yield parsed;
        }
        prevParsed = parsed;
      }
    }
  }

  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ): Promise<T> {
    return super.parseResult(prepareGenerations(generations), callbacks);
  }
}

/**
 * `StructuredOutputParser` that throws on a schema enforcement failure and
 * parses the last text block.
 */
class AnthropicStructuredOutputParser<
  T extends InteropZodType,
> extends StructuredOutputParser<T> {
  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ) {
    return super.parseResult(prepareGenerations(generations), callbacks);
  }
}

/**
 * `StandardSchemaOutputParser` that throws on a schema enforcement failure
 * and parses the last text block.
 */
class AnthropicStandardSchemaOutputParser<
  // oxlint-disable-next-line @typescript-eslint/no-explicit-any
  RunOutput extends Record<string, any> = Record<string, any>,
> extends StandardSchemaOutputParser<RunOutput> {
  override async parseResult(
    generations: Generation[] | ChatGeneration[],
    callbacks?: Callbacks
  ): Promise<RunOutput> {
    return super.parseResult(prepareGenerations(generations), callbacks);
  }
}

/**
 * Anthropic counterpart of core's `createContentParser`, whose parsers also
 * throw on a schema enforcement failure and parse the last text block.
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
