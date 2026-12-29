import { AIMessageChunk, type AIMessageChunkFields } from "../messages/ai.js";
import {
  _cloneForMerge,
  _mergeContentInPlace,
  _mergeDictsInPlace,
  _mergeListsInPlace,
  type MessageContent,
} from "../messages/base.js";
import { mergeUsageMetadata } from "../messages/metadata.js";
import type { ContentBlock } from "../messages/content/index.js";
import type { ToolCall, ToolCallChunk } from "../messages/tool.js";
import { ChatGenerationChunk } from "../outputs.js";

/** The fields `AIMessageChunk.concat` carries from one aggregate to the next. */
interface MessageState {
  content: MessageContent;
  additional_kwargs: Record<string, unknown>;
  response_metadata: Record<string, unknown>;
  tool_call_chunks: ToolCallChunk[] | undefined;
  tool_calls: ToolCall[] | undefined;
  id: string | undefined;
  usage_metadata: AIMessageChunk["usage_metadata"];
  timestamp: string | undefined;
}

// Exactly the base classes: a subclass may override `concat` or its constructor.
function canMergeInPlace(chunk: ChatGenerationChunk): boolean {
  return (
    Object.getPrototypeOf(chunk) === ChatGenerationChunk.prototype &&
    Object.getPrototypeOf(chunk.message) === AIMessageChunk.prototype
  );
}

/**
 * Aggregates the chunks of one streamed generation into the result that
 * folding them with `concat` gives, in time linear in the size of the stream.
 *
 * Folding copies the whole aggregate on every chunk, so a response with many
 * tool calls took time that grows with the square of their number. This keeps
 * one private copy of the aggregate's fields and merges each chunk into it in
 * place, as Python's n-ary `add_ai_message_chunks` does. Chunks are merged as
 * they arrive, so they are not retained. Anything that cannot be merged this
 * way (subclasses overriding `concat`, values nested too deeply to copy) falls
 * back to folding with `concat`.
 *
 * Use it in a `_generate` that consumes `_streamResponseChunks`:
 *
 * ```typescript
 * const aggregator = new ChatGenerationChunkAggregator();
 * for await (const chunk of this._streamResponseChunks(messages, options)) {
 *   aggregator.add(chunk);
 * }
 * const finalChunk = aggregator.result();
 * ```
 *
 * Chunks passed to `add` are not mutated.
 */
export class ChatGenerationChunkAggregator {
  #first: ChatGenerationChunk | undefined;

  #folded: ChatGenerationChunk | undefined;

  #state: MessageState | undefined;

  #text = "";

  #generationInfo: Record<string, unknown> = {};

  // Set once `result()` handed out the state: the next merge copies it first.
  #stateShared = false;

  // A merge that threw left the state half-merged: keep failing with its error.
  #failure: { error: unknown } | undefined;

  add(chunk: ChatGenerationChunk): void {
    if (this.#failure !== undefined) throw this.#failure.error;
    if (this.#first === undefined) {
      this.#first = chunk;
      return;
    }
    if (this.#folded !== undefined) {
      this.#folded = this.#folded.concat(chunk);
      return;
    }
    if (this.#state === undefined && !canMergeInPlace(this.#first)) {
      this.#folded = this.#first.concat(chunk);
      return;
    }
    let incoming: MessageState;
    try {
      if (this.#state === undefined) {
        this.#state = cloneState(
          stateOf(this.#first.message as AIMessageChunk)
        );
        this.#text = this.#first.text;
        this.#generationInfo = { ...this.#first.generationInfo };
      } else if (this.#stateShared) {
        this.#state = cloneState(this.#state);
        this.#generationInfo = { ...this.#generationInfo };
      }
      this.#stateShared = false;
      incoming = cloneIncoming(chunk.message as AIMessageChunk, this.#state);
    } catch {
      // Too deep (or cyclic) to copy: continue as the fold would.
      this.#folded = (
        this.#state === undefined ? this.#first : this.#materialize()!
      ).concat(chunk);
      this.#state = undefined;
      return;
    }
    try {
      mergeState(this.#state, incoming);
    } catch (error) {
      this.#failure = { error };
      throw error;
    }
    this.#text += chunk.text;
    Object.assign(this.#generationInfo, chunk.generationInfo);
  }

  /**
   * The concatenation of the chunks added so far.
   *
   * The returned chunk shares its content and lists with the aggregator, so
   * do not modify it if you call `add` again: later results would include
   * the change. Copy it first if you need to modify it mid-stream.
   */
  result(): ChatGenerationChunk | undefined {
    if (this.#failure !== undefined) throw this.#failure.error;
    if (this.#folded !== undefined) return this.#folded;
    if (this.#state === undefined) return this.#first;
    this.#stateShared = true;
    return this.#materialize();
  }

  #materialize(): ChatGenerationChunk | undefined {
    if (this.#state === undefined) return undefined;
    return new ChatGenerationChunk({
      text: this.#text,
      generationInfo: this.#generationInfo,
      message: new AIMessageChunk(fieldsOf(this.#state)),
    });
  }
}

/** Concatenates `chunks` in order, as folding them with `concat` does. */
export function mergeChatGenerationChunks(
  chunks: ChatGenerationChunk[]
): ChatGenerationChunk | undefined {
  const aggregator = new ChatGenerationChunkAggregator();
  for (const chunk of chunks) aggregator.add(chunk);
  return aggregator.result();
}

function stateOf(message: AIMessageChunk): MessageState {
  const toolCallChunks = message.tool_call_chunks;
  return {
    content: message.content,
    additional_kwargs: message.additional_kwargs,
    response_metadata: message.response_metadata,
    tool_call_chunks: toolCallChunks,
    // With tool call chunks, `concat` never reads `tool_calls` (a lazy collapse).
    tool_calls:
      toolCallChunks !== undefined && toolCallChunks.length > 0
        ? []
        : message.tool_calls,
    id: message.id,
    usage_metadata: message.usage_metadata,
    timestamp: message.timestamp,
  };
}

function cloneState(state: MessageState): MessageState {
  return {
    ...state,
    content: _cloneForMerge(state.content),
    additional_kwargs: _cloneForMerge(state.additional_kwargs),
    response_metadata: _cloneForMerge(state.response_metadata),
    tool_call_chunks: _cloneForMerge(state.tool_call_chunks),
    tool_calls: _cloneForMerge(state.tool_calls),
  };
}

// Copies what `mergeState` will read from `message`, before anything changes.
function cloneIncoming(
  message: AIMessageChunk,
  state: MessageState
): MessageState {
  const toolCallChunks = _cloneForMerge(message.tool_call_chunks);
  // `concat` reads `tool_calls` only when the merged tool call chunks are empty.
  const keepsToolCalls =
    (state.tool_call_chunks === undefined ||
      state.tool_call_chunks.length === 0) &&
    (toolCallChunks === undefined || toolCallChunks.every(isSkippedListItem));
  return {
    content: _cloneForMerge(message.content),
    additional_kwargs: _cloneForMerge(message.additional_kwargs),
    response_metadata: _cloneForMerge(message.response_metadata),
    tool_call_chunks: toolCallChunks,
    tool_calls: keepsToolCalls ? _cloneForMerge(message.tool_calls) : [],
    id: message.id,
    usage_metadata: message.usage_metadata,
    timestamp: message.timestamp,
  };
}

// `_mergeLists` drops an unmatched item whose `text` is empty.
function isSkippedListItem(item: unknown): boolean {
  return (
    typeof item === "object" &&
    item !== null &&
    "text" in item &&
    item.text === ""
  );
}

// One step of `AIMessageChunk.concat`, followed by the normalization its
// constructor applies to the result, in the same order.
function mergeState(state: MessageState, incoming: MessageState): void {
  state.content = _mergeContentInPlace(state.content, incoming.content) ?? [];
  state.additional_kwargs =
    _mergeDictsInPlace(state.additional_kwargs, incoming.additional_kwargs) ||
    {};
  state.response_metadata =
    _mergeDictsInPlace(state.response_metadata, incoming.response_metadata) ||
    {};
  let toolCallChunks: ToolCallChunk[] = [];
  if (
    state.tool_call_chunks !== undefined ||
    incoming.tool_call_chunks !== undefined
  ) {
    const merged = _mergeListsInPlace(
      state.tool_call_chunks as ContentBlock.Tools.ToolCallChunk[],
      incoming.tool_call_chunks as ContentBlock.Tools.ToolCallChunk[]
    );
    if (merged !== undefined && merged.length > 0) {
      toolCallChunks = merged as ToolCallChunk[];
    }
  }
  let toolCalls: ToolCall[] = [];
  if (
    toolCallChunks.length === 0 &&
    (state.tool_calls !== undefined || incoming.tool_calls !== undefined)
  ) {
    const merged = _mergeListsInPlace(
      state.tool_calls as ContentBlock.Tools.ToolCall[],
      incoming.tool_calls as ContentBlock.Tools.ToolCall[]
    );
    if (merged !== undefined && merged.length > 0) {
      toolCalls = merged as ToolCall[];
    }
  }
  state.tool_call_chunks = toolCallChunks;
  state.tool_calls = toolCalls;
  state.id = state.id ?? incoming.id;
  state.timestamp = state.timestamp ?? incoming.timestamp;
  if (
    state.usage_metadata !== undefined ||
    incoming.usage_metadata !== undefined
  ) {
    state.usage_metadata = mergeUsageMetadata(
      state.usage_metadata,
      incoming.usage_metadata
    );
  }
}

function fieldsOf(state: MessageState): AIMessageChunkFields {
  const fields: AIMessageChunkFields = {
    content: state.content,
    additional_kwargs: state.additional_kwargs,
    response_metadata: state.response_metadata,
    tool_call_chunks: state.tool_call_chunks ?? [],
    tool_calls: state.tool_calls ?? [],
    id: state.id,
  };
  if (state.usage_metadata !== undefined) {
    fields.usage_metadata = state.usage_metadata;
  }
  if (state.timestamp !== undefined) {
    fields.timestamp = state.timestamp;
  }
  return fields;
}
