import { APIError, OpenAI as OpenAIClient } from "openai";
import { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { ChatGenerationChunkAggregator } from "@langchain/core/language_models/chat_models";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import type { ModelProfile } from "@langchain/core/language_models/profile";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import { isOpenAITool as isOpenAIFunctionTool } from "@langchain/core/language_models/base";
import { wrapOpenAIClientError } from "../utils/client.js";
import {
  ChatOpenAIToolType,
  convertCompletionsCustomTool,
  formatToOpenAIToolChoice,
  isBuiltInTool,
  isBuiltInToolChoice,
  isCustomTool,
  isOpenAICustomTool,
  ResponsesTool,
} from "../utils/tools.js";
import {
  BaseChatOpenAI,
  BaseChatOpenAICallOptions,
  BaseChatOpenAIFields,
  getChatOpenAIModelParams,
} from "./base.js";
import {
  convertMessagesToResponsesInput,
  convertResponsesDeltaToChatGenerationChunk,
  convertResponsesMessageToAIMessage,
} from "../converters/responses.js";
import { OpenAIVerbosityParam } from "../types.js";
import { convertOpenAIResponsesStream } from "../utils/responses_stream_events.js";
import { normalizePromptCacheRetention } from "../utils/misc.js";
import { profileForApi } from "../utils/profile.js";

export interface ChatOpenAIResponsesCallOptions extends BaseChatOpenAICallOptions {
  /**
   * Configuration options for a text response from the model. Can be plain text or
   * structured JSON data.
   */
  text?: OpenAIClient.Responses.ResponseCreateParams["text"];

  /**
   * The truncation strategy to use for the model response.
   */
  truncation?: OpenAIClient.Responses.ResponseCreateParams["truncation"];

  /**
   * Specify additional output data to include in the model response.
   */
  include?: OpenAIClient.Responses.ResponseCreateParams["include"];

  /**
   * The unique ID of the previous response to the model. Use this to create multi-turn
   * conversations.
   */
  previous_response_id?: OpenAIClient.Responses.ResponseCreateParams["previous_response_id"];

  /**
   * The verbosity of the model's response.
   */
  verbosity?: OpenAIVerbosityParam;
}

/**
 * Throws when a Responses stream reports that the response failed.
 *
 * The OpenAI SDK only throws for an SSE `event: error` line, so a
 * `response.failed` event (or an `error` data event) would otherwise end the
 * stream as if the model had answered, leaving the caller with a partial
 * message.
 */
function throwIfResponseStreamFailed(
  event: OpenAIClient.Responses.ResponseStreamEvent
): void {
  if (event.type === "response.failed") {
    const { error, id } = event.response ?? {};
    throw new APIError(
      undefined,
      error ?? undefined,
      id ? `The response ${id} failed.` : "The response failed.",
      undefined
    );
  }
  if (event.type === "error") {
    const { code, message, param } = event;
    throw new APIError(undefined, { code, message, param }, message, undefined);
  }
}

export type ChatResponsesInvocationParams = Omit<
  OpenAIClient.Responses.ResponseCreateParams,
  "input"
>;

/**
 * OpenAI Responses API implementation.
 *
 * Will be exported in a later version of @langchain/openai.
 *
 * @internal
 */
export class ChatOpenAIResponses<
  CallOptions extends ChatOpenAIResponsesCallOptions =
    ChatOpenAIResponsesCallOptions,
> extends BaseChatOpenAI<CallOptions> {
  constructor(model: string, fields?: Omit<BaseChatOpenAIFields, "model">);
  constructor(fields?: BaseChatOpenAIFields);
  constructor(
    modelOrFields?: string | BaseChatOpenAIFields,
    fieldsArg?: Omit<BaseChatOpenAIFields, "model">
  ) {
    super(getChatOpenAIModelParams(modelOrFields, fieldsArg));
  }

  override get profile(): ModelProfile {
    return profileForApi(super.profile, true);
  }

  override invocationParams(
    options?: this["ParsedCallOptions"]
  ): ChatResponsesInvocationParams {
    let strict: boolean | undefined;
    if (options?.strict !== undefined) {
      strict = options.strict;
    }
    if (strict === undefined && this.supportsStrictToolCalling !== undefined) {
      strict = this.supportsStrictToolCalling;
    }
    const maxTokens = options?.maxTokens ?? this.maxTokens;

    const params: ChatResponsesInvocationParams = {
      model: this.model,
      temperature: this.temperature,
      top_p: this.topP,
      user: this.user,
      service_tier: this.service_tier,

      // if include_usage is set or streamUsage then stream must be set to true.
      stream: this.streaming,
      previous_response_id: options?.previous_response_id,
      truncation: options?.truncation,
      include: options?.include,
      tools: options?.tools?.length
        ? this._reduceChatOpenAITools(options.tools, {
            stream: this.streaming,
            strict,
          })
        : undefined,
      tool_choice: isBuiltInToolChoice(options?.tool_choice)
        ? options?.tool_choice
        : (() => {
            const formatted = formatToOpenAIToolChoice(options?.tool_choice);
            // "none" | "auto" | "required" are valid Responses `tool_choice`
            // values (ToolChoiceOptions) and need no conversion — only the
            // named-function shape differs between the two APIs.
            if (typeof formatted === "string") {
              return formatted;
            }
            if (typeof formatted === "object" && "type" in formatted) {
              if (formatted.type === "function") {
                const name =
                  "name" in formatted && typeof formatted.name === "string"
                    ? formatted.name
                    : formatted.function?.name;
                if (typeof name !== "string" || name.length === 0) {
                  throw new Error(
                    "Invalid tool_choice: function name must be a non-empty string."
                  );
                }
                return { type: "function", name };
              } else if (formatted.type === "allowed_tools") {
                return {
                  type: "allowed_tools",
                  mode: formatted.allowed_tools.mode,
                  tools: formatted.allowed_tools.tools,
                };
              } else if (formatted.type === "custom") {
                return {
                  type: "custom",
                  name: formatted.custom.name,
                };
              }
            }
            return undefined;
          })(),
      text: (() => {
        if (options?.text) return options.text;
        const format = this._getResponseFormat(options?.response_format);
        if (format?.type === "json_schema") {
          if (format.json_schema.schema != null) {
            return {
              format: {
                type: "json_schema",
                schema: format.json_schema.schema,
                description: format.json_schema.description,
                name: format.json_schema.name,
                strict: format.json_schema.strict,
              },
              verbosity: options?.verbosity,
            };
          }
          return undefined;
        }
        return { format, verbosity: options?.verbosity };
      })(),
      parallel_tool_calls: options?.parallel_tool_calls,
      max_output_tokens: maxTokens === -1 ? undefined : maxTokens,
      ...(this.zdrEnabled ? { store: false } : {}),
      ...this.modelKwargs,
      prompt_cache_key:
        options?.promptCacheKey ??
        this.modelKwargs?.prompt_cache_key ??
        this.promptCacheKey,
      prompt_cache_retention: normalizePromptCacheRetention(
        options?.promptCacheRetention ??
          this.modelKwargs?.prompt_cache_retention ??
          this.promptCacheRetention
      ),
      prompt_cache_options:
        options?.promptCacheOptions ??
        this.modelKwargs?.prompt_cache_options ??
        this.promptCacheOptions,
    };

    const reasoning = this._getReasoningParams(options);

    if (reasoning !== undefined) {
      params.reasoning = reasoning;
    }

    return params;
  }

  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun
  ): Promise<ChatResult> {
    options.signal?.throwIfAborted();
    const invocationParams = this.invocationParams(options);
    if (invocationParams.stream) {
      const stream = this._streamResponseChunks(messages, options, runManager);
      const aggregator = new ChatGenerationChunkAggregator();
      for await (const chunk of stream) {
        chunk.message.response_metadata = {
          ...chunk.generationInfo,
          ...chunk.message.response_metadata,
        };
        aggregator.add(chunk);
      }
      const finalChunk = aggregator.result();

      return {
        generations: finalChunk ? [finalChunk] : [],
        llmOutput: {
          estimatedTokenUsage: (finalChunk?.message as AIMessage | undefined)
            ?.usage_metadata,
        },
      };
    } else {
      const data = await this.completionWithRetry(
        {
          input: convertMessagesToResponsesInput({
            messages,
            zdrEnabled: this.zdrEnabled ?? false,
            model: this.model,
          }),
          ...invocationParams,
          stream: false,
        },
        {
          signal: options?.signal,
          maxRetries: options?.maxRetries,
          ...options?.options,
        }
      );

      return {
        generations: [
          {
            text: data.output_text,
            message: convertResponsesMessageToAIMessage(data),
          },
        ],
        llmOutput: {
          id: data.id,
          estimatedTokenUsage: data.usage
            ? {
                promptTokens: data.usage.input_tokens,
                completionTokens: data.usage.output_tokens,
                totalTokens: data.usage.total_tokens,
              }
            : undefined,
        },
      };
    }
  }

  async *_streamChatModelEvents(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun
  ): AsyncGenerator<ChatModelStreamEvent> {
    const streamIterable = await this.completionWithRetry(
      {
        ...this.invocationParams(options),
        input: convertMessagesToResponsesInput({
          messages,
          zdrEnabled: this.zdrEnabled ?? false,
          model: this.model,
        }),
        stream: true,
      },
      options
    );

    const shouldStreamUsage = this.streamUsage ?? options.streamUsage;

    const abortableStream = async function* (
      source: AsyncIterable<OpenAIClient.Responses.ResponseStreamEvent>,
      signal?: AbortSignal
    ) {
      for await (const data of source) {
        if (signal?.aborted) {
          return;
        }
        throwIfResponseStreamFailed(data);
        yield data;
      }
    };

    yield* convertOpenAIResponsesStream(
      abortableStream(streamIterable, options.signal),
      {
        streamUsage: shouldStreamUsage ?? true,
        provider: this.streamEventProvider,
      }
    );
  }

  /** Provider id used in native stream protocol passthrough events. */
  protected get streamEventProvider(): string {
    return "openai";
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun
  ): AsyncGenerator<ChatGenerationChunk> {
    const streamIterable = await this.completionWithRetry(
      {
        ...this.invocationParams(options),
        input: convertMessagesToResponsesInput({
          messages,
          zdrEnabled: this.zdrEnabled ?? false,
          model: this.model,
        }),
        stream: true,
      },
      options
    );

    try {
      for await (const data of streamIterable) {
        if (options.signal?.aborted) {
          return;
        }
        throwIfResponseStreamFailed(data);
        const chunk = convertResponsesDeltaToChatGenerationChunk(data);
        if (chunk == null) continue;
        yield chunk;
        await runManager?.handleLLMNewToken(
          chunk.text || "",
          {
            prompt: options.promptIndex ?? 0,
            completion: 0,
          },
          undefined,
          undefined,
          undefined,
          { chunk }
        );
      }
    } catch (e) {
      const error = wrapOpenAIClientError(e);
      throw error;
    }
  }

  /**
   * Calls the Responses API with retry logic in case of failures.
   * @param request The request to send to the OpenAI API.
   * @param options Optional configuration for the API call.
   * @returns The response from the OpenAI API.
   */
  async completionWithRetry(
    request: OpenAIClient.Responses.ResponseCreateParamsStreaming,
    requestOptions?: OpenAIClient.RequestOptions
  ): Promise<AsyncIterable<OpenAIClient.Responses.ResponseStreamEvent>>;

  async completionWithRetry(
    request: OpenAIClient.Responses.ResponseCreateParamsNonStreaming,
    requestOptions?: OpenAIClient.RequestOptions
  ): Promise<OpenAIClient.Responses.Response>;

  async completionWithRetry(
    request: OpenAIClient.Responses.ResponseCreateParams,
    requestOptions?: OpenAIClient.RequestOptions
  ): Promise<
    | AsyncIterable<OpenAIClient.Responses.ResponseStreamEvent>
    | OpenAIClient.Responses.Response
  > {
    // The SDK has its own `maxRetries`; take it for our caller instead so
    // the two retry loops don't multiply.
    const { maxRetries, ...sdkOptions } = requestOptions ?? {};
    const clientOptions = this._getClientOptions(sdkOptions);
    return this.caller.callWithOptions({ maxRetries }, async () => {
      try {
        // use parse if dealing with json_schema
        if (request.text?.format?.type === "json_schema" && !request.stream) {
          return await this.client.responses.parse(request, clientOptions);
        }
        return await this.client.responses.create(request, clientOptions);
      } catch (e) {
        const error = wrapOpenAIClientError(e);
        throw error;
      }
    });
  }

  /** @internal */
  protected _reduceChatOpenAITools(
    tools: ChatOpenAIToolType[],
    fields: { stream?: boolean; strict?: boolean }
  ): ResponsesTool[] {
    const reducedTools: ResponsesTool[] = [];
    for (const tool of tools) {
      if (isBuiltInTool(tool)) {
        if (tool.type === "image_generation" && fields?.stream) {
          // OpenAI sends a 400 error if partial_images is not set and we want to stream.
          // We also set it to 1 since we don't support partial images yet.
          tool.partial_images = 1;
        }
        reducedTools.push(tool);
      } else if (isCustomTool(tool)) {
        const customToolData = tool.metadata.customTool;
        reducedTools.push({
          type: "custom",
          name: customToolData.name,
          description: customToolData.description,
          format: customToolData.format,
        } as ResponsesTool);
      } else if (isOpenAIFunctionTool(tool)) {
        const extra: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool)) {
          if (k !== "type" && k !== "function") {
            extra[k] = v;
          }
        }
        reducedTools.push({
          type: "function",
          name: tool.function.name,
          parameters: tool.function.parameters,
          description: tool.function.description,
          strict: fields?.strict ?? null,
          ...extra,
        });
      } else if (isOpenAICustomTool(tool)) {
        reducedTools.push(convertCompletionsCustomTool(tool));
      }
    }
    return reducedTools;
  }
}
