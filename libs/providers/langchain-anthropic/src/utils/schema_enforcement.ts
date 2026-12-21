import type { BaseMessage } from "@langchain/core/messages";
import { OutputParserException } from "@langchain/core/output_parsers";
import { Runnable, type RunnableConfig } from "@langchain/core/runnables";

const SCHEMA_ENFORCEMENT_FAILED = "schema_enforcement_failed";

/**
 * Throws if the API stopped because the output didn't match the requested
 * schema.
 *
 * Claude Opus 5.6 and Claude Sonnet 5.6 can end a structured output or strict
 * tool response with `stop_reason: "schema_enforcement_failed"`. Its JSON or
 * tool calls can still parse, so the response must be discarded before
 * parsing. Sending the same request again can succeed.
 */
export function throwIfSchemaEnforcementFailed<T extends BaseMessage>(
  message: T
): T {
  if (message.response_metadata?.finish_reason === SCHEMA_ENFORCEMENT_FAILED) {
    throw new OutputParserException(
      `The model's output did not match the requested schema ` +
        `(stop_reason "${SCHEMA_ENFORCEMENT_FAILED}"). Discard this response; ` +
        `retrying the request can succeed.`,
      message.text
    );
  }
  return message;
}

/**
 * Passes messages through unchanged, throwing on a schema enforcement failure.
 *
 * Streams chunk by chunk so a downstream parser still emits partial output.
 * The stop reason is on the last chunk, so a stream can yield partial or
 * complete objects before this throws: treat streamed values as unverified
 * until the stream ends, or use `invoke()`.
 */
export class SchemaEnforcementCheck<
  T extends BaseMessage = BaseMessage,
> extends Runnable<T, T> {
  lc_namespace = ["langchain", "anthropic", "schema_enforcement"];

  async invoke(input: T, options?: Partial<RunnableConfig>): Promise<T> {
    return this._callWithConfig(
      async (message: T) => throwIfSchemaEnforcementFailed(message),
      input,
      options
    );
  }

  async *_transform(generator: AsyncGenerator<T>): AsyncGenerator<T> {
    for await (const chunk of generator) {
      yield throwIfSchemaEnforcementFailed(chunk);
    }
  }

  transform(
    generator: AsyncGenerator<T>,
    options?: Partial<RunnableConfig>
  ): AsyncGenerator<T> {
    return this._transformStreamWithConfig(
      generator,
      this._transform.bind(this),
      options
    );
  }
}
