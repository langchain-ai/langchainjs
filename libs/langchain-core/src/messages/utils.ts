import { addLangChainErrorFields } from "../errors/index.js";
import { SerializedConstructor } from "../load/serializable.js";
import { _isToolCall } from "../tools/utils.js";
import { parsePartialJson } from "../utils/json.js";
import { AIMessage, AIMessageChunk, AIMessageChunkFields } from "./ai.js";
import {
  BaseMessageLike,
  BaseMessage,
  isBaseMessage,
  StoredMessage,
  StoredMessageV1,
  BaseMessageFields,
  _isMessageFieldWithRole,
} from "./base.js";
import { ChatMessage, ChatMessageFields, ChatMessageChunk } from "./chat.js";
import {
  FunctionMessage,
  FunctionMessageChunk,
  FunctionMessageFields,
} from "./function.js";
import { HumanMessage, HumanMessageChunk } from "./human.js";
import { RemoveMessage } from "./modifier.js";
import { SystemMessage, SystemMessageChunk } from "./system.js";
import {
  InvalidToolCall,
  ToolCall,
  ToolCallChunk,
  ToolMessage,
  ToolMessageFields,
} from "./tool.js";

export type $Expand<T> = T extends infer U ? { [K in keyof U]: U[K] } : never;

/**
 * Provider streaming marker for raw (non-JSON) tool input.
 * Not part of the public {@link ToolCallChunk} type; integrations may attach
 * `isCustomTool` at runtime and pass chunks typed as this alias.
 */
export type RawInputToolCallChunk = ToolCallChunk & { isCustomTool?: boolean };

function chunkUsesRawInputArgs(chunk: ToolCallChunk): boolean {
  return (chunk as RawInputToolCallChunk).isCustomTool === true;
}

/**
 * Extracts the explicitly declared keys from a type T.
 *
 * @template T - The type to extract keys from
 * @returns A union of keys that are not string, number, or symbol
 */
type $KnownKeys<T> = {
  [K in keyof T]: string extends K
    ? never
    : number extends K
      ? never
      : symbol extends K
        ? never
        : K;
}[keyof T];

/**
 * Detects if T has an index signature.
 *
 * @template T - The type to check for index signatures
 * @returns True if T has an index signature, false otherwise
 */
type $HasIndexSignature<T> = string extends keyof T
  ? true
  : number extends keyof T
    ? true
    : symbol extends keyof T
      ? true
      : false;

/**
 * Detects if T has an index signature and no known keys.
 *
 * @template T - The type to check for index signatures and no known keys
 * @returns True if T has an index signature and no known keys, false otherwise
 */
type $OnlyIndexSignatures<T> =
  $HasIndexSignature<T> extends true
    ? [$KnownKeys<T>] extends [never]
      ? true
      : false
    : false;

/**
 * Recursively merges two object types T and U, with U taking precedence over T.
 *
 * This utility type performs a deep merge of two object types:
 * - For keys that exist in both T and U:
 *   - If both values are objects (Record<string, unknown>), recursively merge them
 *   - Otherwise, U's value takes precedence
 * - For keys that exist only in T, use T's value
 * - For keys that exist only in U, use U's value
 *
 * @template T - The first object type to merge
 * @template U - The second object type to merge (takes precedence over T)
 *
 * @example
 * ```ts
 * type ObjectA = {
 *   shared: { a: string; b: number };
 *   onlyInA: boolean;
 * };
 *
 * type ObjectB = {
 *   shared: { b: string; c: Date };
 *   onlyInB: symbol;
 * };
 *
 * type Merged = $MergeObjects<ObjectA, ObjectB>;
 * // Result: {
 * //   shared: { a: string; b: string; c: Date };
 * //   onlyInA: boolean;
 * //   onlyInB: symbol;
 * // }
 * ```
 */
export type $MergeObjects<T, U> =
  // If U is purely index-signature based, prefer U as a whole
  $OnlyIndexSignatures<U> extends true
    ? U
    : // If T is purely index-signature based, prefer U as a whole (prevents leaking broad index signatures)
      $OnlyIndexSignatures<T> extends true
      ? U
      : {
          [K in keyof T | keyof U]: K extends keyof T
            ? K extends keyof U
              ? T[K] extends Record<string, unknown>
                ? U[K] extends Record<string, unknown>
                  ? $MergeObjects<T[K], U[K]>
                  : U[K]
                : U[K]
              : T[K]
            : K extends keyof U
              ? U[K]
              : never;
        };

/**
 * Merges two discriminated unions A and B based on a discriminator key (defaults to "type").
 * For each possible value of the discriminator across both unions:
 * - If B has a member with that discriminator value, use B's member
 * - Otherwise use A's member with that discriminator value
 * This effectively merges the unions while giving B's members precedence over A's members.
 *
 * @template A - First discriminated union type that extends Record<Key, PropertyKey>
 * @template B - Second discriminated union type that extends Record<Key, PropertyKey>
 * @template Key - The discriminator key property, defaults to "type"
 */
export type $MergeDiscriminatedUnion<
  A extends Record<Key, PropertyKey>,
  B extends Record<Key, PropertyKey>,
  Key extends PropertyKey = "type",
> = {
  // Create a mapped type over all possible discriminator values from both A and B
  [T in A[Key] | B[Key]]: [Extract<B, Record<Key, T>>] extends [never] // Check if B has a member with this discriminator value
    ? // If B doesn't have this discriminator value, use A's member
      Extract<A, Record<Key, T>>
    : // If B does have this discriminator value, merge A's and B's members (B takes precedence)
      [Extract<A, Record<Key, T>>] extends [never]
      ? Extract<B, Record<Key, T>>
      : $MergeObjects<Extract<A, Record<Key, T>>, Extract<B, Record<Key, T>>>;
  // Index into the mapped type with all possible discriminator values
  // This converts the mapped type back into a union
}[A[Key] | B[Key]];

export type Constructor<T> = new (...args: unknown[]) => T;

/**
 * Immediately-invoked function expression.
 *
 * @param fn - The function to execute
 * @returns The result of the function
 */
export const iife = <T>(fn: () => T) => fn();

function _coerceToolCall(
  toolCall: ToolCall | Record<string, unknown>
): ToolCall {
  if (_isToolCall(toolCall)) {
    return toolCall;
  } else if (
    typeof toolCall.id === "string" &&
    toolCall.type === "function" &&
    typeof toolCall.function === "object" &&
    toolCall.function !== null &&
    "arguments" in toolCall.function &&
    typeof toolCall.function.arguments === "string" &&
    "name" in toolCall.function &&
    typeof toolCall.function.name === "string"
  ) {
    // Handle OpenAI tool call format
    return {
      id: toolCall.id,
      args: JSON.parse(toolCall.function.arguments),
      name: toolCall.function.name,
      type: "tool_call",
    };
  } else {
    // TODO: Throw an error?
    return toolCall as unknown as ToolCall;
  }
}

function isSerializedConstructor(x: unknown): x is SerializedConstructor {
  return (
    typeof x === "object" &&
    x != null &&
    (x as SerializedConstructor).lc === 1 &&
    Array.isArray((x as SerializedConstructor).id) &&
    (x as SerializedConstructor).kwargs != null &&
    typeof (x as SerializedConstructor).kwargs === "object"
  );
}

function _constructMessageFromParams(
  params:
    | (BaseMessageFields & { type: string } & Record<string, unknown>)
    | SerializedConstructor
) {
  let type: string;
  let rest: BaseMessageFields & Record<string, unknown>;
  // Support serialized messages
  if (isSerializedConstructor(params)) {
    const className = params.id.at(-1);
    if (className === "HumanMessage" || className === "HumanMessageChunk") {
      type = "user";
    } else if (className === "AIMessage" || className === "AIMessageChunk") {
      type = "assistant";
    } else if (
      className === "SystemMessage" ||
      className === "SystemMessageChunk"
    ) {
      type = "system";
    } else if (
      className === "FunctionMessage" ||
      className === "FunctionMessageChunk"
    ) {
      type = "function";
    } else if (
      className === "ToolMessage" ||
      className === "ToolMessageChunk"
    ) {
      type = "tool";
    } else {
      type = "unknown";
    }
    rest = params.kwargs as BaseMessageFields;
  } else {
    const { type: extractedType, ...otherParams } = params;
    type = extractedType;
    rest = otherParams;
  }
  if (type === "human" || type === "user") {
    return new HumanMessage(rest);
  } else if (type === "ai" || type === "assistant") {
    const { tool_calls: rawToolCalls, ...other } = rest;
    if (!Array.isArray(rawToolCalls)) {
      return new AIMessage(rest);
    }
    const tool_calls = rawToolCalls.map(_coerceToolCall);
    return new AIMessage({ ...other, tool_calls });
  } else if (type === "system") {
    return new SystemMessage(rest);
  } else if (type === "developer") {
    return new SystemMessage({
      ...rest,
      additional_kwargs: {
        ...rest.additional_kwargs,
        __openai_role__: "developer",
      },
    });
  } else if (type === "tool" && "tool_call_id" in rest) {
    return new ToolMessage({
      ...rest,
      content: rest.content,
      tool_call_id: rest.tool_call_id as string,
      name: rest.name,
    });
  } else if (type === "remove" && "id" in rest && typeof rest.id === "string") {
    return new RemoveMessage({ ...rest, id: rest.id });
  } else {
    const error = addLangChainErrorFields(
      new Error(
        `Unable to coerce message from array: only human, AI, system, developer, or tool message coercion is currently supported.\n\nReceived: ${JSON.stringify(
          params,
          null,
          2
        )}`
      ),
      "MESSAGE_COERCION_FAILURE"
    );
    throw error;
  }
}

export function coerceMessageLikeToMessage(
  messageLike: BaseMessageLike
): BaseMessage {
  if (typeof messageLike === "string") {
    return new HumanMessage(messageLike);
  } else if (isBaseMessage(messageLike)) {
    return messageLike;
  }
  if (Array.isArray(messageLike)) {
    const [type, content] = messageLike;
    return _constructMessageFromParams({ type, content });
  } else if (_isMessageFieldWithRole(messageLike)) {
    const { role: type, ...rest } = messageLike;
    return _constructMessageFromParams({ ...rest, type });
  } else {
    return _constructMessageFromParams(messageLike);
  }
}

/**
 * Renders a single content block to a compact string representation.
 * Text blocks are returned as-is; multimodal blocks (image, audio, video, file)
 * become short placeholders like `[image]` so their existence is preserved
 * without inflating token counts with base64 data or metadata.
 */
function _contentBlockToString(
  block: string | { type?: string; [key: string]: unknown }
): string {
  if (typeof block === "string") return block;
  switch (block.type) {
    case "text":
      return (block as { text: string }).text ?? "";
    case "text-plain":
      return (block as { text?: string }).text ?? "[text-plain file]";
    case "image":
    case "image_url":
      return "[image]";
    case "audio":
    case "input_audio":
      return "[audio]";
    case "video":
      return "[video]";
    case "file":
      return "[file]";
    case "reasoning":
    case "tool_call":
    case "tool_call_chunk":
    case "invalid_tool_call":
    case "server_tool_call":
    case "server_tool_call_chunk":
    case "server_tool_call_result":
    case "non_standard":
      return "";
    default:
      return block.type ? `[${block.type}]` : "";
  }
}

const TOOL_CALL_ID_DISPLAY_LIMIT = 64;

/**
 * This function is used by memory classes to get a string representation
 * of the chat message history, based on the message content and role.
 *
 * Produces compact output like:
 * ```
 * Human: What's the weather?
 * AI: Let me check...[tool_calls]
 * Tool: 72°F and sunny
 * ```
 *
 * This avoids token inflation from metadata when stringifying message objects directly.
 * Tool-call IDs longer than 64 characters are shortened only in the rendered string.
 */
export function getBufferString(
  messages: BaseMessage[],
  humanPrefix = "Human",
  aiPrefix = "AI"
): string {
  const string_messages: string[] = [];
  for (const m of messages) {
    let role: string;
    if (m.type === "human") {
      role = humanPrefix;
    } else if (m.type === "ai") {
      role = aiPrefix;
    } else if (m.type === "system") {
      role = "System";
    } else if (m.type === "tool") {
      role = "Tool";
    } else if (m.type === "generic") {
      role = (m as ChatMessage).role;
    } else {
      throw new Error(`Got unsupported message type: ${m.type}`);
    }
    const nameStr = m.name ? `${m.name}, ` : "";

    // Render content compactly: text as-is, multimodal blocks as placeholders
    const readableContent =
      typeof m.content === "string"
        ? m.content
        : Array.isArray(m.content)
          ? m.content.map(_contentBlockToString).filter(Boolean).join("")
          : "";

    let message = `${role}: ${nameStr}${readableContent}`;

    // Include tool calls for AI messages (matching Python's get_buffer_string behavior)
    if (m.type === "ai") {
      const aiMessage = m as AIMessage;
      if (aiMessage.tool_calls && aiMessage.tool_calls.length > 0) {
        const toolCalls = aiMessage.tool_calls;
        message += JSON.stringify(
          toolCalls.some(
            (call) => (call.id?.length ?? 0) > TOOL_CALL_ID_DISPLAY_LIMIT
          )
            ? toolCalls.map((call) =>
                call.id && call.id.length > TOOL_CALL_ID_DISPLAY_LIMIT
                  ? {
                      ...call,
                      id: `${call.id.slice(0, TOOL_CALL_ID_DISPLAY_LIMIT)}...`,
                    }
                  : call
              )
            : toolCalls
        );
      } else if (
        aiMessage.additional_kwargs &&
        "function_call" in aiMessage.additional_kwargs
      ) {
        // Legacy behavior assumes only one function call per message
        message += JSON.stringify(aiMessage.additional_kwargs.function_call);
      }
    }

    string_messages.push(message);
  }
  return string_messages.join("\n");
}

/**
 * Maps messages from an older format (V1) to the current `StoredMessage`
 * format. If the message is already in the `StoredMessage` format, it is
 * returned as is. Otherwise, it transforms the V1 message into a
 * `StoredMessage`. This function is important for maintaining
 * compatibility with older message formats.
 */
function mapV1MessageToStoredMessage(
  message: StoredMessage | StoredMessageV1
): StoredMessage {
  // TODO: Remove this mapper when we deprecate the old message format.
  if ((message as StoredMessage).data !== undefined) {
    return message as StoredMessage;
  } else {
    const v1Message = message as StoredMessageV1;
    return {
      type: v1Message.type,
      data: {
        content: v1Message.text,
        role: v1Message.role,
        name: undefined,
        tool_call_id: undefined,
      },
    };
  }
}

/**
 * A message constructed via the `contentBlocks` input field persists its
 * content under the snake-cased `content_blocks` key, because serialization is
 * driven by the constructor's `lc_kwargs` (see `BaseMessage`). The full
 * `load()` reviver remaps snake_case keys back to camelCase, but this lighter
 * stored-message path passes the data straight to the constructor, which only
 * recognizes `content` and `contentBlocks`. Without this remap, `content_blocks`
 * is ignored and the message round-trips to empty content. Map it back to
 * `contentBlocks` so the content survives.
 */
function restoreContentBlocksField(
  data: StoredMessage["data"]
): StoredMessage["data"] {
  if (!("content_blocks" in data)) {
    return data;
  }
  const { content_blocks, ...rest } = data as StoredMessage["data"] & {
    content_blocks?: BaseMessageFields["contentBlocks"];
  };
  // Prefer an explicit `contentBlocks` if one is already present.
  if ((rest as BaseMessageFields).contentBlocks !== undefined) {
    return rest;
  }
  return { ...rest, contentBlocks: content_blocks } as StoredMessage["data"];
}

export function mapStoredMessageToChatMessage(message: StoredMessage) {
  const storedMessage = mapV1MessageToStoredMessage(message);
  const data = restoreContentBlocksField(storedMessage.data);
  switch (storedMessage.type) {
    case "human":
      return new HumanMessage(data);
    case "ai":
      return new AIMessage(data);
    case "system":
      return new SystemMessage(data);
    case "function":
      if (data.name === undefined) {
        throw new Error("Name must be defined for function messages");
      }
      return new FunctionMessage(data as FunctionMessageFields);
    case "tool":
      if (data.tool_call_id === undefined) {
        throw new Error("Tool call ID must be defined for tool messages");
      }
      return new ToolMessage(data as ToolMessageFields);
    case "generic": {
      if (data.role === undefined) {
        throw new Error("Role must be defined for chat messages");
      }
      return new ChatMessage(data as ChatMessageFields);
    }
    default:
      throw new Error(`Got unexpected type: ${storedMessage.type}`);
  }
}

/**
 * Transforms an array of `StoredMessage` instances into an array of
 * `BaseMessage` instances. It uses the `mapV1MessageToStoredMessage`
 * function to ensure all messages are in the `StoredMessage` format, then
 * creates new instances of the appropriate `BaseMessage` subclass based
 * on the type of each message. This function is used to prepare stored
 * messages for use in a chat context.
 */
export function mapStoredMessagesToChatMessages(
  messages: StoredMessage[]
): BaseMessage[] {
  return messages.map(mapStoredMessageToChatMessage);
}

/**
 * Transforms an array of `BaseMessage` instances into an array of
 * `StoredMessage` instances. It does this by calling the `toDict` method
 * on each `BaseMessage`, which returns a `StoredMessage`. This function
 * is used to prepare chat messages for storage.
 */
export function mapChatMessagesToStoredMessages(
  messages: BaseMessage[]
): StoredMessage[] {
  return messages.map((message) => message.toDict());
}

export function convertToChunk(message: BaseMessage) {
  const type = message._getType();
  if (type === "human") {
    return new HumanMessageChunk({ ...message });
  } else if (type === "ai") {
    let aiChunkFields: AIMessageChunkFields = {
      ...message,
    };
    if ("tool_calls" in aiChunkFields) {
      aiChunkFields = {
        ...aiChunkFields,
        tool_call_chunks: aiChunkFields.tool_calls?.map((tc) => ({
          ...tc,
          type: "tool_call_chunk",
          index: undefined,
          args: JSON.stringify(tc.args),
        })),
      };
    }
    return new AIMessageChunk({ ...aiChunkFields });
  } else if (type === "system") {
    return new SystemMessageChunk({ ...message });
  } else if (type === "function") {
    return new FunctionMessageChunk({ ...message });
  } else if (ChatMessage.isInstance(message)) {
    return new ChatMessageChunk({ ...message });
  } else {
    throw new Error("Unknown message type.");
  }
}

// Whether `chunk` belongs to the group that `first` started.
function matchesToolCallChunkGroup(
  chunk: ToolCallChunk,
  first: ToolCallChunk
): boolean {
  // If chunk has an id and index, match if both are present
  if (
    "id" in chunk &&
    chunk.id &&
    "index" in chunk &&
    chunk.index !== undefined
  ) {
    return chunk.id === first.id && chunk.index === first.index;
  }
  // If chunk has an id, we match on id
  if ("id" in chunk && chunk.id) {
    return chunk.id === first.id;
  }
  // If chunk has an index, we match on index
  if ("index" in chunk && chunk.index !== undefined) {
    return chunk.index === first.index;
  }
  return false;
}

/**
 * Groups `chunks` by the first earlier group they match, in order. A group is
 * matched by its first chunk, which never changes, so the first group with a
 * given id, index, or id and index is the one a scan of the groups finds.
 * Looking it up in a map keeps the grouping linear in the number of chunks.
 */
function groupToolCallChunks(chunks: ToolCallChunk[]): ToolCallChunk[][] {
  const groups: ToolCallChunk[][] = [];
  const byIdAndIndex = new Map<unknown, Map<unknown, number>>();
  const byId = new Map<unknown, number>();
  const byIndex = new Map<unknown, number>();
  for (const chunk of chunks) {
    let group: number | undefined;
    if (
      "id" in chunk &&
      chunk.id &&
      "index" in chunk &&
      chunk.index !== undefined
    ) {
      group = byIdAndIndex.get(chunk.id)?.get(chunk.index);
    } else if ("id" in chunk && chunk.id) {
      group = byId.get(chunk.id);
    } else if ("index" in chunk && chunk.index !== undefined) {
      group = byIndex.get(chunk.index);
    }
    // Map keys match NaN, which `===` never matches: confirm the match.
    if (
      group !== undefined &&
      matchesToolCallChunkGroup(chunk, groups[group][0])
    ) {
      groups[group].push(chunk);
      continue;
    }
    const position = groups.length;
    groups.push([chunk]);
    let byIndexForId = byIdAndIndex.get(chunk.id);
    if (byIndexForId === undefined) {
      byIndexForId = new Map();
      byIdAndIndex.set(chunk.id, byIndexForId);
    }
    if (!byIndexForId.has(chunk.index)) {
      byIndexForId.set(chunk.index, position);
    }
    if (!byId.has(chunk.id)) byId.set(chunk.id, position);
    if (!byIndex.has(chunk.index)) byIndex.set(chunk.index, position);
  }
  return groups;
}

/**
 * Collapses an array of tool call chunks into complete tool calls.
 *
 * This function groups tool call chunks by their id and/or index, then attempts to
 * parse and validate the accumulated arguments for each group. Successfully parsed
 * tool calls are returned as valid `ToolCall` objects, while malformed ones are
 * returned as `InvalidToolCall` objects.
 *
 * @param chunks - An array of `ToolCallChunk` objects to collapse
 * @returns An object containing:
 *   - `tool_call_chunks`: The original input chunks
 *   - `tool_calls`: An array of successfully parsed and validated tool calls
 *   - `invalid_tool_calls`: An array of tool calls that failed parsing or validation
 *
 * @remarks
 * Chunks are grouped using the following matching logic:
 * - If a chunk has both an id and index, it matches chunks with the same id and index
 * - If a chunk has only an id, it matches chunks with the same id
 * - If a chunk has only an index, it matches chunks with the same index
 *
 * For each group, the function:
 * 1. Concatenates all `args` strings from the chunks
 * 2. Attempts to parse the concatenated string as JSON
 * 3. Validates that the result is a non-null object with a valid id
 * 4. Creates either a `ToolCall` (if valid) or `InvalidToolCall` (if invalid)
 */
export function collapseToolCallChunks(chunks: ToolCallChunk[]): {
  tool_call_chunks: ToolCallChunk[];
  tool_calls: ToolCall[];
  invalid_tool_calls: InvalidToolCall[];
} {
  const groupedToolCallChunks = groupToolCallChunks(chunks);

  const toolCalls: ToolCall[] = [];
  const invalidToolCalls: InvalidToolCall[] = [];
  for (const chunks of groupedToolCallChunks) {
    let parsedArgs: Record<string, unknown> | null = null;
    const usesRawInputArgs = chunks.some(chunkUsesRawInputArgs);
    const name = chunks[0]?.name ?? "";
    const joinedArgsRaw = chunks.map((c) => c.args || "").join("");
    const joinedArgs = usesRawInputArgs ? joinedArgsRaw : joinedArgsRaw.trim();
    const argsStr = joinedArgs.length ? joinedArgs : "{}";
    const id = chunks.find((c) => c.id)?.id ?? chunks[0]?.id;
    if (usesRawInputArgs && id) {
      toolCalls.push({
        name,
        args: { input: joinedArgs },
        id,
        type: "tool_call",
      });
      continue;
    }
    try {
      parsedArgs = parsePartialJson(argsStr);
      if (
        !id ||
        parsedArgs === null ||
        typeof parsedArgs !== "object" ||
        Array.isArray(parsedArgs)
      ) {
        throw new Error("Malformed tool call chunk args.");
      }
      toolCalls.push({
        name,
        args: parsedArgs,
        id,
        type: "tool_call",
      });
    } catch {
      invalidToolCalls.push({
        name,
        args: argsStr,
        id,
        error: "Malformed args.",
        type: "invalid_tool_call",
      });
    }
  }
  return {
    tool_call_chunks: chunks,
    tool_calls: toolCalls,
    invalid_tool_calls: invalidToolCalls,
  };
}
