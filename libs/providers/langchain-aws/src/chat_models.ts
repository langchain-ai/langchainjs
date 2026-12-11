import type { BaseMessage } from "@langchain/core/messages";
import { AIMessageChunk } from "@langchain/core/messages";
import type {
  BaseLanguageModelInput,
  StructuredOutputMethodOptions,
  ToolDefinition,
} from "@langchain/core/language_models/base";
import { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import type { ChatModelStreamEvent } from "@langchain/core/language_models/event";
import { convertBedrockConverseStream } from "./utils/stream_events.js";
import { getFinishReasonMetadata } from "./utils/finish_reason.js";
import {
  type BaseChatModelParams,
  BaseChatModel,
  LangSmithParams,
  BaseChatModelCallOptions,
} from "@langchain/core/language_models/chat_models";
import type {
  ToolConfiguration,
  GuardrailConfiguration,
  OutputConfig,
  PerformanceConfiguration,
  ConverseRequest,
  ServiceTierType,
} from "@aws-sdk/client-bedrock-runtime";
import {
  BedrockRuntimeClient,
  BedrockRuntimeClientConfig,
  ConverseCommand,
  ConverseStreamCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { ChatGenerationChunk, ChatResult } from "@langchain/core/outputs";
import { getEnvironmentVariable } from "@langchain/core/utils/env";
import {
  defaultProvider,
  DefaultProviderInit,
} from "@aws-sdk/credential-provider-node";
import type { DocumentType as __DocumentType } from "@smithy/types";
import { Runnable, RunnableLambda } from "@langchain/core/runnables";
import {
  getSchemaDescription,
  InteropZodType,
  isInteropZodSchema,
} from "@langchain/core/utils/types";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import {
  ChatBedrockConverseToolType,
  ConverseCommandParams,
  CredentialType,
  BedrockPromptCacheControl,
} from "./types.js";
import {
  BedrockConverseToolChoice,
  convertToBedrockToolChoice,
  convertToConverseTools,
  rejectsForcedToolChoice,
  supportedToolChoiceValuesForModel,
} from "./utils/tools.js";
import {
  applyCachePointsToConversePayload,
  convertToConverseMessages,
} from "./utils/message_inputs.js";
import {
  convertConverseMessageToLangChainMessage,
  handleConverseStreamContentBlockDelta,
  handleConverseStreamContentBlockStart,
  handleConverseStreamMetadata,
  getReasoningTokensFromAdditionalFields,
} from "./utils/message_outputs.js";
import { normalizeBedrockError } from "./utils/errors.js";
import {
  DEFAULT_STREAM_IDLE_TIMEOUT,
  createLinkedAbortController,
  resolveStreamIdleTimeout,
  withRequestIdleTimeout,
  withStreamIdleTimeout,
} from "./utils/stream_timeout.js";
import {
  AWS_BEARER_TOKEN_BEDROCK,
  createBedrockBearerTokenClientConfig,
  resolveBedrockBearerToken,
  resolveBedrockGatewayConfig,
} from "./utils/bedrock_auth.js";
import {
  isSerializableSchema,
  SerializableSchema,
} from "@langchain/core/utils/standard_schema";
import {
  assembleStructuredOutputPipeline,
  createContentParser,
} from "@langchain/core/language_models/structured_output";
import {
  convertToConverseOutputConfig,
  throwIfOutputIncomplete,
  toolsFromMessageHistory,
} from "./utils/structured_output.js";

/**
 * Inputs for ChatBedrockConverse.
 */
export interface ChatBedrockConverseInput
  extends BaseChatModelParams, Partial<DefaultProviderInit> {
  /**
   * The BedrockRuntimeClient to use.
   * It gives ability to override the default client with a custom one, allowing you to pass requestHandler {NodeHttpHandler} parameter
   * in case it is not provided here.
   */
  client?: BedrockRuntimeClient;

  /**
   * Overrideable configuration options for the BedrockRuntimeClient.
   * Allows customization of client configuration such as requestHandler, etc.
   * Will be ignored if 'client' is provided.
   */
  clientOptions?: BedrockRuntimeClientConfig;

  /**
   * AWS access key ID. If provided along with `bedrockApiSecret`, these will be
   * used to construct credentials for the Bedrock client. Falls back to the
   * `BEDROCK_AWS_ACCESS_KEY_ID` environment variable.
   */
  bedrockApiKey?: string;

  /**
   * AWS secret access key. If provided along with `bedrockApiKey`, these will be
   * used to construct credentials for the Bedrock client. Falls back to the
   * `BEDROCK_AWS_SECRET_ACCESS_KEY` environment variable.
   */
  bedrockApiSecret?: string;

  /**
   * AWS session token. Optionally provided alongside `bedrockApiKey` and
   * `bedrockApiSecret` for temporary credentials. Falls back to the
   * `BEDROCK_AWS_SESSION_TOKEN` environment variable.
   */
  bedrockApiSessionToken?: string;

  /**
   * Bedrock API key for bearer-token authentication. Falls back to the
   * LangSmith Gateway key when gateway routing is enabled, then to the
   * `AWS_BEARER_TOKEN_BEDROCK` environment variable.
   */
  bedrockBearerToken?: string;

  /**
   * Whether or not to stream responses
   */
  streaming?: boolean;

  /**
   * Model to use.
   * For example, "anthropic.claude-haiku-4-5-20251001-v1:0", this is equivalent to the modelId property in the
   * list-foundation-models api.
   * See the below link for a full list of models.
   * @link https://docs.aws.amazon.com/bedrock/latest/userguide/model-ids.html#model-ids-arns
   *
   * @default anthropic.claude-haiku-4-5-20251001-v1:0
   */
  model?: string;

  /**
   * Application Inference Profile ARN to use for the model.
   * For example, "arn:aws:bedrock:eu-west-1:123456789102:application-inference-profile/fm16bt65tzgx", will override this.model in final /invoke URL call.
   * Must still provide `model` as normal modelId to benefit from all the metadata.
   * See the below link for more details on creating and using application inference profiles.
   * @link https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-create.html
   */
  applicationInferenceProfile?: string;

  /**
   * The AWS region e.g. `us-west-2`.
   * Fallback to AWS_DEFAULT_REGION env variable or region specified in ~/.aws/config
   * in case it is not provided here.
   */
  region?: string;

  /**
   * AWS Credentials. If no credentials are provided, the default credentials from
   * `@aws-sdk/credential-provider-node` will be used.
   */
  credentials?: CredentialType;

  /**
   * Temperature.
   */
  temperature?: number;

  /**
   * Max tokens.
   */
  maxTokens?: number;

  /**
   * Override the default endpoint hostname.
   */
  endpointHost?: string;

  /**
   * The percentage of most-likely candidates that the model considers for the next token. For
   * example, if you choose a value of 0.8 for `topP`, the model selects from the top 80% of the
   * probability distribution of tokens that could be next in the sequence.
   * The default value is the default value for the model that you are using.
   * For more information, see the inference parameters for foundation models link below.
   * @link https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters.html
   */
  topP?: number;

  /**
   * Additional inference parameters that the model supports, beyond the
   * base set of inference parameters that the Converse API supports in the `inferenceConfig`
   * field. For more information, see the model parameters link below.
   * @link https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters.html
   */
  additionalModelRequestFields?: __DocumentType;
  /**
   * JSON pointers to return in `additionalModelResponseFields`; `["/usage"]` adds thinking tokens to `usage_metadata`.
   * @link https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html#bedrock-runtime_Converse-request-additionalModelResponseFieldPaths
   */
  additionalModelResponseFieldPaths?: string[];
  /**
   * Whether or not to include usage data, like token counts
   * in the streamed response chunks. Passing as a call option will
   * take precedence over the class-level setting.
   * @default true
   */
  streamUsage?: boolean;

  /**
   * Milliseconds to wait for the first or next Bedrock Converse stream chunk.
   * Set to 0 to disable the idle timeout.
   * @default 60000
   */
  streamIdleTimeout?: number;

  /**
   * Configuration information for a guardrail that you want to use in the request.
   */
  guardrailConfig?: GuardrailConfiguration;

  /**
   * Model performance configuration.
   * See https://docs.aws.amazon.com/bedrock/latest/userguide/latency-optimized-inference.html
   */
  performanceConfig?: PerformanceConfiguration;

  /**
   * Service tier for model invocation.
   *
   * Specifies the processing tier type used for serving the request. Supported values are
   * 'priority', 'default', 'flex', and 'reserved'.
   *
   * - 'priority': Prioritized processing for lower latency
   * - 'default': Standard processing tier
   * - 'flex': Flexible processing tier with lower cost
   * - 'reserved': Reserved capacity for consistent performance
   *
   * If not provided, AWS uses the default tier.
   *
   * For more information, see:
   * https://docs.aws.amazon.com/bedrock/latest/userguide/service-tiers-inference.html
   */
  serviceTier?: ServiceTierType;

  /**
   * Which types of `tool_choice` values the model supports.
   *
   * Inferred if not specified. Inferred as ['auto', 'any', 'tool'] if a 'claude-3'
   * model is used, ['auto'] if a 'claude-opus-5-5' or 'claude-sonnet-5-5' model is
   * used, ['auto', 'any'] if a 'mistral-large' model is used, empty otherwise.
   */
  supportsToolChoiceValues?: Array<"auto" | "any" | "tool">;

  /**
   * Default headers to include in every request to the Bedrock API.
   * Useful for custom authentication headers, Anthropic beta features,
   * or proxy tagging. Mirrors `default_headers` in the Python implementation.
   * @example { "anthropic-beta": "prompt-caching-2024-07-31" }
   */
  defaultHeaders?: Record<string, string>;
}

export interface ChatBedrockConverseCallOptions
  extends
    BaseChatModelCallOptions,
    Pick<
      ChatBedrockConverseInput,
      | "additionalModelRequestFields"
      | "additionalModelResponseFieldPaths"
      | "streamUsage"
      | "streamIdleTimeout"
      | "guardrailConfig"
      | "performanceConfig"
      | "serviceTier"
    > {
  /**
   * A list of stop sequences. A stop sequence is a sequence of characters that causes
   * the model to stop generating the response.
   */
  stop?: string[];

  tools?: ChatBedrockConverseToolType[];

  /**
   * Tool choice for the model. If passing a string, it must be "any", "auto" or the
   * name of the tool to use. Or, pass a BedrockToolChoice object.
   *
   * If "any" is passed, the model must request at least one tool.
   * If "auto" is passed, the model automatically decides if a tool should be called
   * or whether to generate text instead.
   * If a tool name is passed, it will force the model to call that specific tool.
   */
  tool_choice?: BedrockConverseToolChoice;

  /**
   * Key-value pairs that you can use to filter invocation logs.
   */
  requestMetadata?: ConverseRequest["requestMetadata"];

  /**
   * Output configuration for the response, such as a JSON schema for the model's
   * text. `withStructuredOutput` sets it when called with `method: "jsonSchema"`.
   * @link https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html
   */
  outputConfig?: OutputConfig;

  /**
   * Prompt cache-control settings.
   *
   * When provided, cache points are applied at request-build time for
   * Bedrock Converse payloads (system, last message, and tools where
   * applicable), matching Python ChatBedrockConverse behavior.
   */
  cache_control?: BedrockPromptCacheControl;
}

/**
 * AWS Bedrock Converse chat model integration.
 *
 * Setup:
 * Install `@langchain/aws` and set the following environment variables:
 *
 * ```bash
 * npm install @langchain/aws
 * export BEDROCK_AWS_REGION="your-aws-region"
 * export BEDROCK_AWS_SECRET_ACCESS_KEY="your-aws-secret-access-key"
 * export BEDROCK_AWS_ACCESS_KEY_ID="your-aws-access-key-id"
 * ```
 *
 * ## [Constructor args](https://api.js.langchain.com/classes/langchain_aws.ChatBedrockConverse.html#constructor)
 *
 * ## [Runtime args](https://api.js.langchain.com/interfaces/langchain_aws.ChatBedrockConverseCallOptions.html)
 *
 * Runtime args can be passed as the second argument to any of the base runnable methods `.invoke`. `.stream`, `.batch`, etc.
 * They can also be passed via `.withConfig`, or the second arg in `.bindTools`, like shown in the examples below:
 *
 * ```typescript
 * // When calling `.withConfig`, call options should be passed via the first argument
 * const llmWithArgsBound = llm.withConfig({
 *   stop: ["\n"],
 *   tools: [...],
 * });
 *
 * // When calling `.bindTools`, call options should be passed via the second argument
 * const llmWithTools = llm.bindTools(
 *   [...],
 *   {
 *     stop: ["\n"],
 *   }
 * );
 * ```
 *
 * ## Examples
 *
 * <details open>
 * <summary><strong>Instantiate</strong></summary>
 *
 * ```typescript
 * import { ChatBedrockConverse } from '@langchain/aws';
 *
 * const llm = new ChatBedrockConverse({
 *   model: "anthropic.claude-sonnet-4-5-20250929-v1:0",
 *   temperature: 0,
 *   maxTokens: undefined,
 *   timeout: undefined,
 *   maxRetries: 2,
 *   region: process.env.BEDROCK_AWS_REGION,
 *   credentials: {
 *     secretAccessKey: process.env.BEDROCK_AWS_SECRET_ACCESS_KEY!,
 *     accessKeyId: process.env.BEDROCK_AWS_ACCESS_KEY_ID!,
 *   },
 *   // Configure client options (e.g., custom request handler)
 *   // clientOptions: {
 *   //   requestHandler: myCustomRequestHandler,
 *   // },
 *   // other params...
 * });
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Invoking</strong></summary>
 *
 * ```typescript
 * const input = `Translate "I love programming" into French.`;
 *
 * // Models also accept a list of chat messages or a formatted prompt
 * const result = await llm.invoke(input);
 * console.log(result);
 * ```
 *
 * ```txt
 * AIMessage {
 *   "id": "81a27f7a-550c-473d-8307-c2fbb9c74956",
 *   "content": "Here's the translation to French:\n\nJ'adore la programmation.",
 *   "response_metadata": {
 *     "$metadata": {
 *       "httpStatusCode": 200,
 *       "requestId": "81a27f7a-550c-473d-8307-c2fbb9c74956",
 *       "attempts": 1,
 *       "totalRetryDelay": 0
 *     },
 *     "metrics": {
 *       "latencyMs": 1109
 *     },
 *     "stopReason": "end_turn",
 *     "usage": {
 *       "inputTokens": 25,
 *       "outputTokens": 19,
 *       "totalTokens": 44
 *     }
 *   },
 *   "usage_metadata": {
 *     "input_tokens": 25,
 *     "output_tokens": 19,
 *     "total_tokens": 44
 *   }
 * }
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Streaming Chunks</strong></summary>
 *
 * ```typescript
 * for await (const chunk of await llm.stream(input)) {
 *   console.log(chunk);
 * }
 * ```
 *
 * ```txt
 * AIMessageChunk {
 *   "content": ""
 *   "response_metadata": {
 *     "messageStart": {
 *       "p": "abcdefghijk",
 *       "role": "assistant"
 *     }
 *   }
 * }
 * AIMessageChunk {
 *   "content": "Here"
 * }
 * AIMessageChunk {
 *   "content": "'s"
 * }
 * AIMessageChunk {
 *   "content": " the translation"
 * }
 * AIMessageChunk {
 *   "content": " to"
 * }
 * AIMessageChunk {
 *   "content": " French:\n\nJ"
 * }
 * AIMessageChunk {
 *   "content": "'adore la"
 * }
 * AIMessageChunk {
 *   "content": " programmation."
 * }
 * AIMessageChunk {
 *   "content": ""
 *   "response_metadata": {
 *     "contentBlockStop": {
 *       "contentBlockIndex": 0,
 *       "p": "abcdefghijk"
 *     }
 *   }
 * }
 * AIMessageChunk {
 *   "content": ""
 *   "response_metadata": {
 *     "messageStop": {
 *       "stopReason": "end_turn"
 *     }
 *   }
 * }
 * AIMessageChunk {
 *   "content": ""
 *   "response_metadata": {
 *     "metadata": {
 *       "metrics": {
 *         "latencyMs": 838
 *       },
 *       "p": "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123",
 *       "usage": {
 *         "inputTokens": 25,
 *         "outputTokens": 19,
 *         "totalTokens": 44
 *       }
 *     }
 *   }
 *   "usage_metadata": {
 *     "input_tokens": 25,
 *     "output_tokens": 19,
 *     "total_tokens": 44
 *   }
 * }
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Aggregate Streamed Chunks</strong></summary>
 *
 * ```typescript
 * import { AIMessageChunk } from '@langchain/core/messages';
 * import { concat } from '@langchain/core/utils/stream';
 *
 * const stream = await llm.stream(input);
 * let full: AIMessageChunk | undefined;
 * for await (const chunk of stream) {
 *   full = !full ? chunk : concat(full, chunk);
 * }
 * console.log(full);
 * ```
 *
 * ```txt
 * AIMessageChunk {
 *   "content": "Here's the translation to French:\n\nJ'adore la programmation.",
 *   "response_metadata": {
 *     "messageStart": {
 *       "p": "ab",
 *       "role": "assistant"
 *     },
 *     "contentBlockStop": {
 *       "contentBlockIndex": 0,
 *       "p": "abcdefghijklmnopqrstuvwxyzABCDEFGHIJK"
 *     },
 *     "messageStop": {
 *       "stopReason": "end_turn"
 *     },
 *     "metadata": {
 *       "metrics": {
 *         "latencyMs": 838
 *       },
 *       "p": "abcdefghijklmnopqrstuvwxyz",
 *       "usage": {
 *         "inputTokens": 25,
 *         "outputTokens": 19,
 *         "totalTokens": 44
 *       }
 *     }
 *   },
 *   "usage_metadata": {
 *     "input_tokens": 25,
 *     "output_tokens": 19,
 *     "total_tokens": 44
 *   }
 * }
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Bind tools</strong></summary>
 *
 * ```typescript
 * import { z } from 'zod';
 *
 * const GetWeather = {
 *   name: "GetWeather",
 *   description: "Get the current weather in a given location",
 *   schema: z.object({
 *     location: z.string().describe("The city and state, e.g. San Francisco, CA")
 *   }),
 * }
 *
 * const GetPopulation = {
 *   name: "GetPopulation",
 *   description: "Get the current population in a given location",
 *   schema: z.object({
 *     location: z.string().describe("The city and state, e.g. San Francisco, CA")
 *   }),
 * }
 *
 * const llmWithTools = llm.bindTools(
 *   [GetWeather, GetPopulation],
 *   {
 *     // strict: true  // enforce tool args schema is respected
 *   }
 * );
 * const aiMsg = await llmWithTools.invoke(
 *   "Which city is hotter today and which is bigger: LA or NY?"
 * );
 * console.log(aiMsg.tool_calls);
 * ```
 *
 * ```txt
 * [
 *   {
 *     id: 'tooluse_hIaiqfweRtSiJyi6J4naJA',
 *     name: 'GetWeather',
 *     args: { location: 'Los Angeles, CA' },
 *     type: 'tool_call'
 *   },
 *   {
 *     id: 'tooluse_nOS8B0UlTd2FdpH4MSHw9w',
 *     name: 'GetWeather',
 *     args: { location: 'New York, NY' },
 *     type: 'tool_call'
 *   },
 *   {
 *     id: 'tooluse_XxMpZiETQ5aVS5opVDyIaw',
 *     name: 'GetPopulation',
 *     args: { location: 'Los Angeles, CA' },
 *     type: 'tool_call'
 *   },
 *   {
 *     id: 'tooluse_GpYvAfldT2aR8VQfH-p4PQ',
 *     name: 'GetPopulation',
 *     args: { location: 'New York, NY' },
 *     type: 'tool_call'
 *   }
 * ]
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Structured Output</strong></summary>
 *
 * ```typescript
 * import { z } from 'zod';
 *
 * const Joke = z.object({
 *   setup: z.string().describe("The setup of the joke"),
 *   punchline: z.string().describe("The punchline to the joke"),
 *   rating: z.number().optional().describe("How funny the joke is, from 1 to 10")
 * }).describe('Joke to tell user.');
 *
 * const structuredLlm = llm.withStructuredOutput(Joke, { name: "Joke" });
 * const jokeResult = await structuredLlm.invoke("Tell me a joke about cats");
 * console.log(jokeResult);
 * ```
 *
 * ```txt
 * {
 *   setup: "Why don't cats play poker in the jungle?",
 *   punchline: 'Too many cheetahs!',
 *   rating: 7
 * }
 * ```
 *
 * By default this forces a tool call. Claude Opus 5.5 and Claude Sonnet 5.5
 * reject a forced tool, so on these models the default is `method: "jsonSchema"`,
 * which any model with Bedrock structured outputs can use. The model then returns
 * JSON as text and Bedrock holds it to the schema. Constraints Bedrock does not
 * support, such as `minimum` or `maxLength`, are removed from the request. Zod and
 * Standard Schema inputs still validate them locally:
 *
 * ```typescript
 * const structuredLlm = llm.withStructuredOutput(Joke, {
 *   name: "Joke",
 *   method: "jsonSchema",
 * });
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Multimodal</strong></summary>
 *
 * ```typescript
 * import { HumanMessage } from '@langchain/core/messages';
 *
 * const imageUrl = "https://example.com/image.jpg";
 * const imageData = await fetch(imageUrl).then(res => res.arrayBuffer());
 * const base64Image = Buffer.from(imageData).toString('base64');
 *
 * const message = new HumanMessage({
 *   content: [
 *     { type: "text", text: "describe the weather in this image" },
 *     {
 *       type: "image_url",
 *       image_url: { url: `data:image/jpeg;base64,${base64Image}` },
 *     },
 *   ]
 * });
 *
 * const imageDescriptionAiMsg = await llm.invoke([message]);
 * console.log(imageDescriptionAiMsg.content);
 * ```
 *
 * ```txt
 * The weather in this image appears to be clear and pleasant. The sky is a vibrant blue with scattered white clouds, suggesting a sunny day with good visibility. The clouds are light and wispy, indicating fair weather conditions. There's no sign of rain, storm, or any adverse weather patterns. The lush green grass on the rolling hills looks well-watered and healthy, which could indicate recent rainfall or generally favorable weather conditions. Overall, the image depicts a beautiful, calm day with blue skies and sunshine - perfect weather for enjoying the outdoors.
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Usage Metadata</strong></summary>
 *
 * ```typescript
 * const aiMsgForMetadata = await llm.invoke(input);
 * console.log(aiMsgForMetadata.usage_metadata);
 * ```
 *
 * ```txt
 * { input_tokens: 25, output_tokens: 19, total_tokens: 44 }
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Stream Usage Metadata</strong></summary>
 *
 * ```typescript
 * const streamForMetadata = await llm.stream(input);
 * let fullForMetadata: AIMessageChunk | undefined;
 * for await (const chunk of streamForMetadata) {
 *   fullForMetadata = !fullForMetadata ? chunk : concat(fullForMetadata, chunk);
 * }
 * console.log(fullForMetadata?.usage_metadata);
 * ```
 *
 * ```txt
 * { input_tokens: 25, output_tokens: 19, total_tokens: 44 }
 * ```
 * </details>
 *
 * <br />
 *
 * <details>
 * <summary><strong>Response Metadata</strong></summary>
 *
 * ```typescript
 * const aiMsgForResponseMetadata = await llm.invoke(input);
 * console.log(aiMsgForResponseMetadata.response_metadata);
 * ```
 *
 * ```txt
 * {
 *   '$metadata': {
 *     httpStatusCode: 200,
 *     requestId: '5de2a2e5-d1dc-4dff-bb02-31361f4107bc',
 *     extendedRequestId: undefined,
 *     cfId: undefined,
 *     attempts: 1,
 *     totalRetryDelay: 0
 *   },
 *   metrics: { latencyMs: 1163 },
 *   stopReason: 'end_turn',
 *   usage: { inputTokens: 25, outputTokens: 19, totalTokens: 44 }
 * }
 * ```
 * </details>
 *
 * <br />
 */
export class ChatBedrockConverse
  extends BaseChatModel<ChatBedrockConverseCallOptions, AIMessageChunk>
  implements Omit<ChatBedrockConverseInput, "profile">
{
  // Used for tracing, replace with the same name as your class
  static lc_name() {
    return "ChatBedrockConverse";
  }

  /**
   * Replace with any secrets this class passes to `super`.
   * See {@link ../../langchain-cohere/src/chat_model.ts} for
   * an example.
   */
  get lc_secrets(): { [key: string]: string } | undefined {
    return {
      apiKey: "API_KEY_NAME",
      bedrockApiKey: "BEDROCK_AWS_ACCESS_KEY_ID",
      bedrockApiSecret: "BEDROCK_AWS_SECRET_ACCESS_KEY",
      bedrockApiSessionToken: "BEDROCK_AWS_SESSION_TOKEN",
      bedrockBearerToken: AWS_BEARER_TOKEN_BEDROCK,
    };
  }

  get lc_aliases(): { [key: string]: string } | undefined {
    return {
      apiKey: "API_KEY_NAME",
      model: "model_id",
      region: "region_name",
    };
  }

  model = "anthropic.claude-haiku-4-5-20251001-v1:0";

  applicationInferenceProfile?: string;

  streaming = false;

  region: string;

  temperature?: number | undefined = undefined;

  maxTokens?: number | undefined = undefined;

  endpointHost?: string;

  topP?: number;

  additionalModelRequestFields?: __DocumentType;

  additionalModelResponseFieldPaths?: string[];

  streamUsage = true;

  streamIdleTimeout = DEFAULT_STREAM_IDLE_TIMEOUT;

  guardrailConfig?: GuardrailConfiguration;

  performanceConfig?: PerformanceConfiguration;

  serviceTier?: ServiceTierType | undefined = undefined;

  bedrockApiKey?: string;

  bedrockApiSecret?: string;

  bedrockApiSessionToken?: string;

  bedrockBearerToken?: string;

  client: BedrockRuntimeClient;

  clientOptions?: BedrockRuntimeClientConfig;

  /**
   * Which types of `tool_choice` values the model supports.
   *
   * Inferred if not specified. Inferred as ['auto', 'any', 'tool'] if a 'claude-3'
   * model is used, ['auto'] if a 'claude-opus-5-5' or 'claude-sonnet-5-5' model is
   * used, ['auto', 'any'] if a 'mistral-large' model is used, empty otherwise.
   */
  supportsToolChoiceValues?: Array<"auto" | "any" | "tool">;

  defaultHeaders?: Record<string, string>;

  constructor(model: string, params?: Omit<ChatBedrockConverseInput, "model">);
  constructor(fields?: ChatBedrockConverseInput);
  constructor(
    modelOrFields?: string | ChatBedrockConverseInput,
    params?: Omit<ChatBedrockConverseInput, "model">
  ) {
    const fields =
      typeof modelOrFields === "string"
        ? { ...(params ?? {}), model: modelOrFields }
        : (modelOrFields ?? {});
    super(fields);
    this._addVersion("@langchain/aws", __PKG_VERSION__);
    const {
      profile,
      filepath,
      configFilepath,
      ignoreCache,
      mfaCodeProvider,
      roleAssumer,
      roleArn,
      webIdentityTokenFile,
      roleAssumerWithWebIdentity,
      ...rest
    } = fields;

    const bedrockApiKey =
      rest?.bedrockApiKey ??
      getEnvironmentVariable("BEDROCK_AWS_ACCESS_KEY_ID");
    const bedrockApiSecret =
      rest?.bedrockApiSecret ??
      getEnvironmentVariable("BEDROCK_AWS_SECRET_ACCESS_KEY");
    const bedrockApiSessionToken =
      rest?.bedrockApiSessionToken ??
      getEnvironmentVariable("BEDROCK_AWS_SESSION_TOKEN");
    const gatewayConfig = resolveBedrockGatewayConfig(rest?.endpointHost);
    const bedrockBearerToken = resolveBedrockBearerToken(
      rest?.bedrockBearerToken ?? gatewayConfig.bearerToken
    );

    let credentials: CredentialType | undefined;
    if (bedrockBearerToken) {
      credentials = undefined;
    } else if (rest?.credentials) {
      credentials = rest.credentials;
    } else if (bedrockApiKey && bedrockApiSecret) {
      credentials = {
        accessKeyId: bedrockApiKey,
        secretAccessKey: bedrockApiSecret,
        ...(bedrockApiSessionToken
          ? { sessionToken: bedrockApiSessionToken }
          : {}),
      };
    } else {
      credentials = defaultProvider({
        profile,
        filepath,
        configFilepath,
        ignoreCache,
        mfaCodeProvider,
        roleAssumer,
        roleArn,
        webIdentityTokenFile,
        roleAssumerWithWebIdentity,
      });
    }

    const region = rest?.region ?? getEnvironmentVariable("AWS_DEFAULT_REGION");
    if (!region) {
      throw new Error(
        "Please set the AWS_DEFAULT_REGION environment variable or pass it to the constructor as the region field."
      );
    }

    this.client =
      fields.client ??
      new BedrockRuntimeClient({
        ...fields.clientOptions,
        maxAttempts: fields.clientOptions?.maxAttempts ?? 1,
        ...createBedrockBearerTokenClientConfig(bedrockBearerToken),
        region,
        credentials,
        endpoint: gatewayConfig.endpoint,
      });

    if (rest?.defaultHeaders && Object.keys(rest.defaultHeaders).length > 0) {
      const headers = rest.defaultHeaders;
      this.client.middlewareStack.add(
        (next) => async (args) => {
          for (const [key, value] of Object.entries(headers)) {
            // oxlint-disable-next-line @typescript-eslint/no-explicit-any
            (args.request as any).headers[key] = value;
          }
          return next(args);
        },
        { step: "build", name: "langchain_aws_default_headers" }
      );
    }

    this.region = region;
    this.model = rest?.model ?? this.model;
    this.applicationInferenceProfile = rest?.applicationInferenceProfile;
    this.streaming = rest?.streaming ?? this.streaming;
    this.temperature = rest?.temperature;
    this.maxTokens = rest?.maxTokens;
    this.endpointHost = rest?.endpointHost;
    this.bedrockApiKey = bedrockApiKey;
    this.bedrockApiSecret = bedrockApiSecret;
    this.bedrockApiSessionToken = bedrockApiSessionToken;
    this.bedrockBearerToken = bedrockBearerToken;
    this.topP = rest?.topP;
    this.additionalModelRequestFields = rest?.additionalModelRequestFields;
    this.additionalModelResponseFieldPaths =
      rest?.additionalModelResponseFieldPaths;
    this.streamUsage = rest?.streamUsage ?? this.streamUsage;
    this.streamIdleTimeout = rest?.streamIdleTimeout ?? this.streamIdleTimeout;
    this.guardrailConfig = rest?.guardrailConfig;
    this.performanceConfig = rest?.performanceConfig;
    this.serviceTier = rest?.serviceTier;
    this.clientOptions = rest?.clientOptions;
    this.defaultHeaders = rest?.defaultHeaders;

    if (rest?.supportsToolChoiceValues === undefined) {
      this.supportsToolChoiceValues = supportedToolChoiceValuesForModel(
        this.model
      );
    } else {
      this.supportsToolChoiceValues = rest.supportsToolChoiceValues;
    }
  }

  getLsParams(options: this["ParsedCallOptions"]): LangSmithParams {
    const params = this.invocationParams(options);
    return {
      ls_provider: "amazon_bedrock",
      ls_model_name: this.model,
      ls_model_type: "chat",
      ls_temperature: params.inferenceConfig?.temperature ?? this.temperature,
      ls_max_tokens: params.inferenceConfig?.maxTokens ?? undefined,
      ls_stop: options.stop,
    };
  }

  override bindTools(
    tools: ChatBedrockConverseToolType[],
    kwargs?: Partial<this["ParsedCallOptions"]>
  ): Runnable<
    BaseLanguageModelInput,
    AIMessageChunk,
    this["ParsedCallOptions"]
  > {
    return this.withConfig({
      tools: convertToConverseTools(tools),
      ...kwargs,
    });
  }

  // Replace
  _llmType() {
    return "chat_bedrock_converse";
  }

  invocationParams(
    options?: this["ParsedCallOptions"]
  ): Partial<ConverseCommandParams> {
    let toolConfig: ToolConfiguration | undefined;
    if (options?.tools && options.tools.length) {
      const tools = convertToConverseTools(options.tools);
      toolConfig = {
        tools,
        toolChoice: options.tool_choice
          ? convertToBedrockToolChoice(options.tool_choice, tools, {
              model: this.model,
              supportsToolChoiceValues: this.supportsToolChoiceValues,
            })
          : undefined,
      };
    }
    const candidateInferenceConfig: NonNullable<
      ConverseCommandParams["inferenceConfig"]
    > = {
      maxTokens: this.maxTokens,
      temperature: this.temperature,
      topP: this.topP,
      stopSequences: options?.stop,
    };

    const hasInferenceValues =
      candidateInferenceConfig.maxTokens !== undefined ||
      candidateInferenceConfig.temperature !== undefined ||
      candidateInferenceConfig.topP !== undefined ||
      (Array.isArray(candidateInferenceConfig.stopSequences) &&
        candidateInferenceConfig.stopSequences.length > 0);

    const serviceTierType = options?.serviceTier ?? this.serviceTier;

    return {
      inferenceConfig: hasInferenceValues
        ? candidateInferenceConfig
        : undefined,
      toolConfig,
      outputConfig: options?.outputConfig,
      additionalModelRequestFields:
        this.additionalModelRequestFields ??
        options?.additionalModelRequestFields,
      additionalModelResponseFieldPaths:
        options?.additionalModelResponseFieldPaths ??
        this.additionalModelResponseFieldPaths,
      guardrailConfig: this.guardrailConfig ?? options?.guardrailConfig,
      performanceConfig: options?.performanceConfig,
      serviceTier: serviceTierType
        ? {
            type: serviceTierType,
          }
        : undefined,
    };
  }

  private converseParams(
    messages: BaseMessage[],
    options: Partial<this["ParsedCallOptions"]>
  ): Partial<ConverseCommandParams> {
    const hasBoundTools = options.tools && options.tools.length > 0;
    if (!options.outputConfig || hasBoundTools) {
      return this.invocationParams(options);
    }
    const tools = toolsFromMessageHistory(messages);
    return this.invocationParams({ ...options, tools });
  }

  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun
  ): Promise<ChatResult> {
    options.signal?.throwIfAborted();
    if (this.streaming) {
      const stream = this._streamResponseChunks(messages, options, runManager);
      let finalResult: ChatGenerationChunk | undefined;
      for await (const chunk of stream) {
        if (finalResult === undefined) {
          finalResult = chunk;
        } else {
          finalResult = finalResult.concat(chunk);
        }
      }
      if (finalResult === undefined) {
        throw new Error(
          "Could not parse final output from Bedrock streaming call."
        );
      }
      return {
        generations: [finalResult],
        llmOutput: finalResult.generationInfo,
      };
    }
    return this._generateNonStreaming(messages, options, runManager);
  }

  async _generateNonStreaming(
    messages: BaseMessage[],
    options: Partial<this["ParsedCallOptions"]>,
    _runManager?: CallbackManagerForLLMRun
  ): Promise<ChatResult> {
    try {
      const { converseMessages, converseSystem } =
        convertToConverseMessages(messages);
      const params = this.converseParams(messages, options);
      applyCachePointsToConversePayload({
        cacheControl: options.cache_control,
        system: converseSystem,
        messages: converseMessages,
        params,
        modelId: this.applicationInferenceProfile ?? this.model,
      });

      const command = new ConverseCommand({
        modelId: this.applicationInferenceProfile ?? this.model,
        messages: converseMessages,
        ...(Array.isArray(converseSystem) && converseSystem.length > 0
          ? { system: converseSystem }
          : {}),
        requestMetadata: options.requestMetadata,
        ...params,
      });
      const response = await this.caller.callWithOptions(
        { signal: options.signal, maxRetries: options.maxRetries },
        async () => {
          try {
            return await this.client.send(command, {
              abortSignal: options.signal,
            });
          } catch (error) {
            throw normalizeBedrockError(error);
          }
        }
      );
      const { output, ...responseMetadata } = response;
      if (!output?.message) {
        throw new Error("No message found in Bedrock response.");
      }

      const message = convertConverseMessageToLangChainMessage(
        output.message,
        responseMetadata
      );
      return {
        generations: [
          {
            text: typeof message.content === "string" ? message.content : "",
            message,
          },
        ],
      };
    } catch (error) {
      throw normalizeBedrockError(error);
    }
  }

  async *_streamChatModelEvents(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    _runManager?: CallbackManagerForLLMRun
  ): AsyncGenerator<ChatModelStreamEvent> {
    try {
      const { converseMessages, converseSystem } =
        convertToConverseMessages(messages);
      const params = this.converseParams(messages, options);
      applyCachePointsToConversePayload({
        cacheControl: options.cache_control,
        system: converseSystem,
        messages: converseMessages,
        params,
        modelId: this.applicationInferenceProfile ?? this.model,
      });
      let { streamUsage } = this;
      if (options.streamUsage !== undefined) {
        streamUsage = options.streamUsage;
      }
      const command = new ConverseStreamCommand({
        modelId: this.applicationInferenceProfile ?? this.model,
        messages: converseMessages,
        ...(Array.isArray(converseSystem) && converseSystem.length > 0
          ? { system: converseSystem }
          : {}),
        requestMetadata: options.requestMetadata,
        ...params,
      });
      const { abortController, cleanup } = createLinkedAbortController(
        options.signal
      );
      try {
        const streamIdleTimeout = resolveStreamIdleTimeout(
          options.streamIdleTimeout ?? this.streamIdleTimeout
        );
        const response = await this.caller.callWithOptions(
          { signal: abortController.signal, maxRetries: options.maxRetries },
          async () => {
            try {
              return await withRequestIdleTimeout(
                this.client.send(command, {
                  abortSignal: abortController.signal,
                }),
                streamIdleTimeout,
                abortController
              );
            } catch (error) {
              throw normalizeBedrockError(error);
            }
          }
        );
        if (!response.stream) {
          return;
        }
        const abortableStream = async function* <T>(
          source: AsyncIterable<T>,
          signal?: AbortSignal
        ) {
          for await (const chunk of source) {
            if (signal?.aborted) {
              return;
            }
            yield chunk;
          }
        };
        yield* convertBedrockConverseStream(
          abortableStream(
            withStreamIdleTimeout(
              response.stream,
              streamIdleTimeout,
              abortController
            ),
            abortController.signal
          ),
          { streamUsage: streamUsage ?? true }
        );
      } finally {
        cleanup();
      }
    } catch (error) {
      throw normalizeBedrockError(error);
    }
  }

  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun
  ): AsyncGenerator<ChatGenerationChunk> {
    try {
      const { converseMessages, converseSystem } =
        convertToConverseMessages(messages);
      const params = this.converseParams(messages, options);
      applyCachePointsToConversePayload({
        cacheControl: options.cache_control,
        system: converseSystem,
        messages: converseMessages,
        params,
        modelId: this.applicationInferenceProfile ?? this.model,
      });
      let { streamUsage } = this;
      if (options.streamUsage !== undefined) {
        streamUsage = options.streamUsage;
      }
      const command = new ConverseStreamCommand({
        modelId: this.applicationInferenceProfile ?? this.model,
        messages: converseMessages,
        ...(Array.isArray(converseSystem) && converseSystem.length > 0
          ? { system: converseSystem }
          : {}),
        requestMetadata: options.requestMetadata,
        ...params,
      });
      const { abortController, cleanup } = createLinkedAbortController(
        options.signal
      );
      try {
        const streamIdleTimeout = resolveStreamIdleTimeout(
          options.streamIdleTimeout ?? this.streamIdleTimeout
        );
        const response = await this.caller.callWithOptions(
          { signal: abortController.signal, maxRetries: options.maxRetries },
          async () => {
            try {
              return await withRequestIdleTimeout(
                this.client.send(command, {
                  abortSignal: abortController.signal,
                }),
                streamIdleTimeout,
                abortController
              );
            } catch (error) {
              throw normalizeBedrockError(error);
            }
          }
        );
        if (response.stream) {
          let reasoningTokens: number | undefined;
          for await (const chunk of withStreamIdleTimeout(
            response.stream,
            streamIdleTimeout,
            abortController
          )) {
            if (abortController.signal.aborted) {
              return;
            }
            if (chunk.contentBlockStart) {
              const toolCallStartChunk = handleConverseStreamContentBlockStart(
                chunk.contentBlockStart
              );
              yield toolCallStartChunk;
              await runManager?.handleLLMNewToken(
                toolCallStartChunk.text,
                undefined,
                undefined,
                undefined,
                undefined,
                {
                  chunk: toolCallStartChunk,
                }
              );
            } else if (chunk.contentBlockDelta) {
              const textChatGeneration = handleConverseStreamContentBlockDelta(
                chunk.contentBlockDelta
              );
              yield textChatGeneration;
              await runManager?.handleLLMNewToken(
                textChatGeneration.text,
                undefined,
                undefined,
                undefined,
                undefined,
                {
                  chunk: textChatGeneration,
                }
              );
            } else if (chunk.metadata) {
              yield handleConverseStreamMetadata(chunk.metadata, {
                streamUsage,
                reasoningTokens,
              });
            } else {
              if (chunk.messageStop) {
                reasoningTokens = getReasoningTokensFromAdditionalFields(
                  chunk.messageStop.additionalModelResponseFields
                );
              }
              yield new ChatGenerationChunk({
                text: "",
                message: new AIMessageChunk({
                  content: "",
                  response_metadata: {
                    ...chunk,
                    ...getFinishReasonMetadata(chunk.messageStop?.stopReason),
                  },
                }),
              });
            }
          }
        }
      } finally {
        cleanup();
      }
    } catch (error) {
      throw normalizeBedrockError(error);
    }
  }

  withStructuredOutput<
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    RunOutput extends Record<string, any> = Record<string, any>,
  >(
    outputSchema:
      | InteropZodType<RunOutput>
      | SerializableSchema<RunOutput>
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      | Record<string, any>,
    config?: StructuredOutputMethodOptions<false>
  ): Runnable<BaseLanguageModelInput, RunOutput>;

  withStructuredOutput<
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    RunOutput extends Record<string, any> = Record<string, any>,
  >(
    outputSchema:
      | InteropZodType<RunOutput>
      | SerializableSchema<RunOutput>
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      | Record<string, any>,
    config?: StructuredOutputMethodOptions<true>
  ): Runnable<BaseLanguageModelInput, { raw: BaseMessage; parsed: RunOutput }>;

  withStructuredOutput<
    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    RunOutput extends Record<string, any> = Record<string, any>,
  >(
    outputSchema:
      | InteropZodType<RunOutput>
      | SerializableSchema<RunOutput>
      // oxlint-disable-next-line @typescript-eslint/no-explicit-any
      | Record<string, any>,
    config?: StructuredOutputMethodOptions<boolean>
  ):
    | Runnable<BaseLanguageModelInput, RunOutput>
    | Runnable<
        BaseLanguageModelInput,
        {
          raw: BaseMessage;
          parsed: RunOutput;
        }
      > {
    const schema = outputSchema;
    const name = config?.name;
    const schemaDescription = getSchemaDescription(schema);
    const description = schemaDescription ?? "A function available to call.";
    const defaultMethod = rejectsForcedToolChoice(this.model)
      ? "jsonSchema"
      : "functionCalling";
    const method = config?.method ?? defaultMethod;
    const includeRaw = config?.includeRaw;

    if (method === "jsonMode") {
      throw new Error(`ChatBedrockConverse does not support 'jsonMode'.`);
    }

    let functionName = name ?? "extract";
    if (
      !isInteropZodSchema(schema) &&
      !isSerializableSchema(schema) &&
      "name" in schema
    ) {
      functionName = schema.name;
    }

    const asJsonSchema =
      isInteropZodSchema(schema) || isSerializableSchema(schema)
        ? toJsonSchema(schema)
        : schema;

    if (method === "jsonSchema") {
      const contentParser = createContentParser(schema);
      const jsonOutputParser = RunnableLambda.from<AIMessageChunk, RunOutput>(
        (input: AIMessageChunk): Promise<RunOutput> => {
          throwIfOutputIncomplete(input);
          return contentParser.parse(input.text);
        }
      );
      const llm = this.withConfig({
        outputConfig: convertToConverseOutputConfig(
          functionName,
          asJsonSchema,
          schemaDescription
        ),
        ls_structured_output_format: {
          kwargs: { method: "json_schema" },
          schema: asJsonSchema,
        },
      });
      return assembleStructuredOutputPipeline(
        llm,
        jsonOutputParser,
        includeRaw,
        includeRaw ? "StructuredOutputRunnable" : "StructuredOutput"
      );
    }

    const tools: ToolDefinition[] = [
      {
        type: "function",
        function: {
          name: functionName,
          description,
          parameters: asJsonSchema,
        },
      },
    ];

    const supportsToolChoiceValues = this.supportsToolChoiceValues ?? [];
    let toolChoiceObj: { tool_choice: string } | undefined;
    if (supportsToolChoiceValues.includes("tool")) {
      toolChoiceObj = {
        tool_choice: tools[0].function.name,
      };
    } else if (supportsToolChoiceValues.includes("any")) {
      toolChoiceObj = {
        tool_choice: "any",
      };
    }

    const llm = this.bindTools(tools, toolChoiceObj);
    const outputParser = RunnableLambda.from<AIMessageChunk, RunOutput>(
      (input: AIMessageChunk): RunOutput => {
        if (!input.tool_calls || input.tool_calls.length === 0) {
          throw new Error("No tool calls found in the response.");
        }
        const toolCall = input.tool_calls.find(
          (tc) => tc.name === functionName
        );
        if (!toolCall) {
          throw new Error(`No tool call found with name ${functionName}.`);
        }
        return toolCall.args as RunOutput;
      }
    );

    return assembleStructuredOutputPipeline(
      llm,
      outputParser,
      includeRaw,
      includeRaw ? "StructuredOutputRunnable" : "StructuredOutput"
    );
  }
}
