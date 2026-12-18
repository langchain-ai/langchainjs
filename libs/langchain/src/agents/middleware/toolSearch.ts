import { AIMessage, ToolMessage } from "@langchain/core/messages";
import type { ToolCall } from "@langchain/core/messages/tool";
import { tool, type ClientTool } from "@langchain/core/tools";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import { z } from "zod/v3";
import { createMiddleware } from "../middleware.js";

export interface ToolSearchMiddlewareConfig {
  /** A fixed catalog of client tools. Register them here, not again in `createAgent({ tools })`. */
  searchableTools: readonly ClientTool[];
  /** Maximum number of matches per search. Defaults to 5. */
  limit?: number;
}

const searchName = "tool_search";
const dispatchName = "call_tool";
const dispatchedIdsKey = "langchain_tool_search_dispatch_ids";
const dispatchSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.unknown()).optional(),
});

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function createSearchIndex(tools: readonly ClientTool[]) {
  const documentFrequency = new Map<string, number>();
  const documents = tools.map((target) => {
    const parameters = toJsonSchema(target.schema);
    const properties = "properties" in parameters ? parameters.properties : {};
    const terms = tokenize(
      [target.name, target.description, ...Object.keys(properties ?? {})].join(
        " "
      )
    );
    const frequencies = new Map<string, number>();
    for (const term of terms) {
      frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    }
    for (const term of frequencies.keys()) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
    return {
      name: target.name,
      description: target.description,
      parameters,
      length: terms.length,
      frequencies,
    };
  });
  const averageLength =
    documents.reduce((total, doc) => total + doc.length, 0) /
      documents.length || 1;
  return (query: string, limit: number) => {
    const terms = [...new Set(tokenize(query))];
    return documents
      .map(({ frequencies, length, ...result }) => {
        const norm = 1.2 * (0.25 + (0.75 * length) / averageLength);
        const score = terms.reduce((sum, term) => {
          const frequency = frequencies.get(term) ?? 0;
          if (!frequency) return sum;
          const count = documentFrequency.get(term) ?? 0;
          const idf = Math.log1p(
            (documents.length - count + 0.5) / (count + 0.5)
          );
          return sum + (idf * frequency * 2.2) / (frequency + norm);
        }, 0);
        return { result, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ result }) => result);
  };
}

function replaceCalls(
  message: AIMessage,
  replacements: Map<string, ToolCall>,
  responseMetadata = message.response_metadata
): AIMessage {
  const { content, additional_kwargs: kwargs } = message;
  return new AIMessage({
    id: message.id,
    name: message.name,
    content: Array.isArray(content)
      ? content.map((block) => {
          const call =
            typeof block.id === "string"
              ? replacements.get(block.id)
              : undefined;
          if (call && block.type === "tool_use") {
            return { ...block, name: call.name, input: call.args };
          }
          if (call && block.type === "tool_call") {
            return { ...block, name: call.name, args: call.args };
          }
          return block;
        })
      : content,
    additional_kwargs: {
      ...kwargs,
      tool_calls: kwargs.tool_calls?.map((raw) => {
        const call = raw.id ? replacements.get(raw.id) : undefined;
        return call
          ? {
              ...raw,
              function: {
                name: call.name,
                arguments: JSON.stringify(call.args),
              },
            }
          : raw;
      }),
    },
    response_metadata: responseMetadata,
    usage_metadata: message.usage_metadata,
    invalid_tool_calls: message.invalid_tool_calls,
    tool_calls: message.tool_calls?.map((call) =>
      call.id ? (replacements.get(call.id) ?? call) : call
    ),
  });
}

/**
 * Defer a fixed catalog behind provider-independent BM25 search. The model
 * gets `tool_search` and `call_tool` instead of the deferred tool schemas.
 * Deferral is not authorization: use normal tool guards to enforce access.
 *
 * @example
 * ```ts
 * import { createAgent, toolSearchMiddleware } from "langchain";
 * const agent = createAgent({
 *   model,
 *   tools: [alwaysVisibleTool],
 *   middleware: [toolSearchMiddleware({ searchableTools: [lookupOrder] })],
 * });
 * ```
 */
export function toolSearchMiddleware(config: ToolSearchMiddlewareConfig) {
  const limit = config.limit ?? 5;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("toolSearchMiddleware: limit must be a positive integer.");
  }
  const catalog = new Map<string, ClientTool>();
  for (const target of config.searchableTools) {
    if (
      catalog.has(target.name) ||
      target.name === searchName ||
      target.name === dispatchName
    ) {
      throw new Error(
        `toolSearchMiddleware: duplicate or reserved tool name "${target.name}".`
      );
    }
    catalog.set(target.name, target);
  }
  const search = createSearchIndex([...catalog.values()]);
  const searchTool = tool(({ query }) => JSON.stringify(search(query, limit)), {
    name: searchName,
    description:
      "Search deferred tools by purpose or name. Results include argument schemas. Run a result with call_tool.",
    schema: z.object({ query: z.string().min(1) }),
  });
  const dispatchTool = tool(
    () =>
      "That tool could not be dispatched. Use tool_search to find a deferred tool and its argument schema.",
    {
      name: dispatchName,
      description:
        "Run a deferred tool by its exact name, passing its inputs as an arguments object.",
      schema: dispatchSchema,
    }
  );

  return createMiddleware({
    name: "ToolSearch",
    tools: [...catalog.values(), searchTool, dispatchTool],
    async wrapModelCall(request, handler) {
      const replayIds = new Set<string>();
      const messages = request.messages.map((message) => {
        if (
          ToolMessage.isInstance(message) &&
          replayIds.has(message.tool_call_id)
        ) {
          return new ToolMessage({ ...message, name: dispatchName });
        }
        if (!AIMessage.isInstance(message)) return message;
        const ids = message.response_metadata[dispatchedIdsKey];
        if (!Array.isArray(ids)) return message;
        const replacements = new Map<string, ToolCall>();
        for (const call of message.tool_calls ?? []) {
          if (!call.id || !ids.includes(call.id)) continue;
          replayIds.add(call.id);
          replacements.set(call.id, {
            ...call,
            name: dispatchName,
            args: { name: call.name, arguments: call.args },
          });
        }
        return replacements.size
          ? replaceCalls(message, replacements)
          : message;
      });
      const response = await handler({
        ...request,
        messages,
        tools: request.tools.filter(
          (target) => !catalog.has(String(target.name))
        ),
      });
      if (!AIMessage.isInstance(response)) return response;
      const replacements = new Map<string, ToolCall>();
      for (const call of response.tool_calls ?? []) {
        if (!call.id || call.name !== dispatchName) continue;
        const args = dispatchSchema.safeParse(call.args);
        if (!args.success || !catalog.has(args.data.name)) continue;
        replacements.set(call.id, {
          ...call,
          name: args.data.name,
          args: args.data.arguments ?? {},
        });
      }
      return replacements.size
        ? replaceCalls(response, replacements, {
            ...response.response_metadata,
            [dispatchedIdsKey]: [...replacements.keys()],
          })
        : response;
    },
  });
}
