/* oxlint-disable @typescript-eslint/no-explicit-any */
/* oxlint-disable no-instanceof/no-instanceof */
import { BaseMessage, ToolMessage, AIMessage } from "@langchain/core/messages";
import {
  mergeConfigs,
  RunnableConfig,
  RunnableToolLike,
} from "@langchain/core/runnables";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import {
  DynamicTool,
  StructuredToolInterface,
  ToolInputParsingException,
} from "@langchain/core/tools";
import type { ToolCall } from "@langchain/core/messages/tool";
import type { InteropZodObject } from "@langchain/core/utils/types";
import {
  isCommand,
  Command,
  Send,
  isGraphDrained,
  isGraphInterrupt,
  type LangGraphRunnableConfig,
  StateDefinitionInit,
} from "@langchain/langgraph";

import { RunnableCallable } from "../RunnableCallable.js";
import { mergeAbortSignals } from "./utils.js";
import { isFatalToolError, unmarkFatalToolError } from "../middleware/utils.js";
import { MiddlewareError, ToolInvocationError } from "../errors.js";
import type {
  WrapToolCallHook,
  ToolCallRequest,
  ToAnnotationRoot,
} from "../middleware/types.js";
import type { AgentBuiltInState } from "../runtime.js";

/**
 * Error message template for when middleware adds tools that can't be executed.
 * This happens when middleware modifies tools in wrapModelCall but doesn't provide
 * a wrapToolCall handler to execute them.
 */
const getInvalidToolError = (
  toolName: string,
  availableTools: string[]
): string =>
  `Error: ${toolName} is not a valid tool, try one of [${availableTools.join(", ")}].`;

/**
 * The name of the tool node in the state graph.
 */
export const TOOLS_NODE_NAME = "tools";

export interface ToolNodeOptions {
  /**
   * The name of the tool node.
   */
  name?: string;
  /**
   * The tags to add to the tool call.
   */
  tags?: string[];
  /**
   * The abort signal to cancel the tool call.
   */
  signal?: AbortSignal;
  /**
   * Whether to throw the error immediately if the tool fails or handle it by the `onToolError` function or via ToolMessage.
   *
   * **Default behavior** (matches Python):
   *   - Catches only `ToolInvocationError` (invalid arguments from model) and converts to ToolMessage
   *   - Re-raises all other errors including errors from `wrapToolCall` middleware
   *
   * If `true`:
   *   - Catches all errors and returns a ToolMessage with the error
   *
   * If `false`:
   *   - All errors are thrown immediately
   *
   * If a function is provided:
   *   - If function returns a `ToolMessage`, use it as the result
   *   - If function returns `undefined`, re-raise the error
   *
   * @default A function that only catches ToolInvocationError
   */
  handleToolErrors?:
    | boolean
    | ((error: unknown, toolCall: ToolCall) => ToolMessage | undefined);
  /**
   * Optional wrapper function for tool execution.
   * Allows middleware to intercept and modify tool calls before execution.
   * The wrapper receives the tool call request and a handler function to execute the tool.
   */
  wrapToolCall?: WrapToolCallHook;
  /** Graph channels to read for tool-call-only Send inputs. */
  stateKeys?: string[];
}

const isBaseMessageArray = (input: unknown): input is BaseMessage[] =>
  Array.isArray(input) && input.every(BaseMessage.isInstance);

const isMessagesState = (
  input: unknown
): input is { messages: BaseMessage[] } =>
  typeof input === "object" &&
  input != null &&
  "messages" in input &&
  isBaseMessageArray(input.messages);

const isSendInput = (
  input: unknown
): input is { lg_tool_call: ToolCall; jumpTo?: string } =>
  typeof input === "object" && input != null && "lg_tool_call" in input;

/**
 * Default error handler for tool errors.
 *
 * This is applied to errors from baseHandler (tool execution).
 * For errors from wrapToolCall middleware, those are handled separately
 * and will bubble up by default.
 *
 * Catches all tool execution errors and converts them to ToolMessage.
 * This allows the LLM to see the error and potentially retry with different arguments.
 */
function defaultHandleToolErrors(
  error: unknown,
  toolCall: ToolCall
): ToolMessage | undefined {
  if (ToolInvocationError.isInstance(error)) {
    return new ToolMessage({
      content: error.message,
      tool_call_id: toolCall.id!,
      name: toolCall.name,
      status: "error",
    });
  }
  /**
   * Catch all other tool errors and convert to ToolMessage
   */
  return new ToolMessage({
    content: `${error}\n Please fix your mistakes.`,
    tool_call_id: toolCall.id!,
    name: toolCall.name,
    status: "error",
  });
}

/**
 * `ToolNode` is a built-in LangGraph component that handles tool calls within an agent's workflow.
 * It works seamlessly with `createAgent`, offering advanced tool execution control, built
 * in parallelism, and error handling.
 *
 * @example
 * ```ts
 * import { ToolNode, tool, AIMessage } from "langchain";
 * import { z } from "zod/v3";
 *
 * const getWeather = tool((input) => {
 *   if (["sf", "san francisco"].includes(input.location.toLowerCase())) {
 *     return "It's 60 degrees and foggy.";
 *   } else {
 *     return "It's 90 degrees and sunny.";
 *   }
 * }, {
 *   name: "get_weather",
 *   description: "Call to get the current weather.",
 *   schema: z.object({
 *     location: z.string().describe("Location to get the weather for."),
 *   }),
 * });
 *
 * const tools = [getWeather];
 * const toolNode = new ToolNode(tools);
 *
 * const messageWithSingleToolCall = new AIMessage({
 *   content: "",
 *   tool_calls: [
 *     {
 *       name: "get_weather",
 *       args: { location: "sf" },
 *       id: "tool_call_id",
 *       type: "tool_call",
 *     }
 *   ]
 * })
 *
 * await toolNode.invoke({ messages: [messageWithSingleToolCall] });
 * // Returns tool invocation responses as:
 * // { messages: ToolMessage[] }
 * ```
 */
export class ToolNode<
  StateSchema extends StateDefinitionInit = any,
  ContextSchema extends InteropZodObject = any,
> extends RunnableCallable<StateSchema, ContextSchema> {
  tools: (StructuredToolInterface | DynamicTool | RunnableToolLike)[];

  trace = false;

  signal?: AbortSignal;

  handleToolErrors:
    | boolean
    | ((error: unknown, toolCall: ToolCall) => ToolMessage | undefined) =
    defaultHandleToolErrors;

  wrapToolCall: WrapToolCallHook | undefined;

  constructor(
    tools: (StructuredToolInterface | DynamicTool | RunnableToolLike)[],
    public options?: ToolNodeOptions
  ) {
    const { name, tags, handleToolErrors, signal, wrapToolCall } =
      options ?? {};
    super({
      name,
      tags,
      func: (state, config) =>
        this.run(
          state as ToAnnotationRoot<StateDefinitionInit>["State"] &
            AgentBuiltInState,
          config as RunnableConfig
        ),
    });
    this.tools = tools;
    this.handleToolErrors = handleToolErrors ?? this.handleToolErrors;
    this.signal = signal;
    this.wrapToolCall = wrapToolCall;
  }

  /**
   * Handle errors from tool execution or middleware.
   * @param error - The error to handle
   * @param call - The tool call that caused the error
   * @param isMiddlewareError - Whether the error came from wrapToolCall middleware
   * @returns ToolMessage if error is handled, otherwise re-throws
   */
  #handleError(
    error: unknown,
    call: ToolCall,
    isMiddlewareError: boolean
  ): ToolMessage {
    /**
     * {@link NodeInterrupt} errors are a breakpoint to bring a human into the loop,
     * and a drain stops the run to resume it later. Neither is recoverable
     * by the agent, so neither is fed back: re-throw them even when
     * `handleToolErrors = true`.
     */
    if (isGraphInterrupt(error) || isGraphDrained(error)) {
      throw error;
    }

    /**
     * If the signal is aborted, we want to bubble up the error to the invoke caller.
     */
    if (this.signal?.aborted) {
      throw error;
    }

    /**
     * A recoverable tool error (e.g. tool-input schema validation) can be
     * rewrapped as a {@link MiddlewareError} with the original error on `.cause`
     * — once per `wrapToolCall` middleware, so it may be nested several layers
     * deep. Walk the cause chain to the root; if it's a {@link ToolInvocationError},
     * unwrap it so the intended `handleToolErrors` self-correction path still
     * applies. Genuine middleware errors stay fatal by default.
     */
    let effectiveError = error;
    let errorFromMiddleware = isMiddlewareError;
    if (isMiddlewareError) {
      let unwrapped: unknown = error;
      while (MiddlewareError.isInstance(unwrapped)) {
        unwrapped = unwrapped.cause;
      }
      if (ToolInvocationError.isInstance(unwrapped)) {
        effectiveError = unwrapped;
        errorFromMiddleware = false;
      }
    }

    /**
     * If error is from middleware and handleToolErrors is not true, bubble up
     * (default handler and false both re-raise middleware errors)
     */
    if (errorFromMiddleware && this.handleToolErrors !== true) {
      throw effectiveError;
    }

    /**
     * If handleToolErrors is false, throw all errors
     */
    if (!this.handleToolErrors) {
      throw effectiveError;
    }

    /**
     * Apply handleToolErrors to the error
     */
    if (typeof this.handleToolErrors === "function") {
      const result = this.handleToolErrors(effectiveError, call);
      if (result && ToolMessage.isInstance(result)) {
        result.status ??= "error";
        return result;
      }

      /**
       * `handleToolErrors` returned undefined - re-raise
       */
      throw effectiveError;
    } else if (this.handleToolErrors) {
      return new ToolMessage({
        name: call.name,
        content: `${effectiveError}\n Please fix your mistakes.`,
        tool_call_id: call.id!,
        status: "error",
      });
    }

    /**
     * Shouldn't reach here, but throw as fallback
     */
    throw effectiveError;
  }

  protected async runTool(
    call: ToolCall,
    nodeConfig: RunnableConfig,
    state: AgentBuiltInState
  ): Promise<ToolMessage | Command> {
    /**
     * The tool runs with its call's id in its metadata, as `lc_tool_call_id`,
     * so the runs it traces and the graphs it runs carry the id, and
     * checkpointers that copy config metadata store it. A call without an id
     * sets it to `undefined`, so they don't name an outer call. The tool runs
     * in this config's async context too, so a graph it runs without passing
     * its config on still gets the id.
     */
    const config = mergeConfigs<RunnableConfig>(nodeConfig, {
      metadata: { lc_tool_call_id: call.id },
    });

    /**
     * Build runtime from LangGraph config
     */
    const lgConfig = config as LangGraphRunnableConfig;
    const runtime = {
      context: lgConfig?.context,
      store: lgConfig?.store,
      configurable: lgConfig?.configurable,
      writer: lgConfig?.writer,
      interrupt: lgConfig?.interrupt,
      signal: lgConfig?.signal,
    };

    /**
     * Find the tool instance to include in the request.
     * For dynamically registered tools, this may be undefined.
     */
    const registeredTool = this.tools.find((t) => t.name === call.name);

    /**
     * Errors thrown by the tool itself, so `#handleError` can tell them apart
     * from errors raised by `wrapToolCall` middleware.
     */
    const toolErrors = new Set<unknown>();

    /**
     * Define the base handler that executes the tool.
     * When wrapToolCall middleware is present, this handler does NOT catch errors
     * so the middleware can handle them.
     * When no middleware, errors are caught and handled here.
     *
     * The handler now accepts an overridden tool from the request, allowing
     * middleware to provide tool implementations for dynamically registered tools.
     */
    const baseHandler = async (
      request: ToolCallRequest
    ): Promise<ToolMessage | Command> => {
      const { toolCall, tool: requestTool } = request;

      /**
       * Use the tool from the request (which may be overridden via spread syntax)
       * or fall back to finding it in registered tools.
       * This allows middleware to provide dynamic tool implementations.
       */
      const tool =
        requestTool ?? this.tools.find((t) => t.name === toolCall.name);

      if (tool === undefined) {
        /**
         * Tool not found - return a graceful error message rather than throwing.
         * This allows the LLM to see the error and potentially retry.
         */
        const availableTools = this.tools.map((t) => t.name);
        return new ToolMessage({
          content: getInvalidToolError(toolCall.name, availableTools),
          tool_call_id: toolCall.id!,
          name: toolCall.name,
          status: "error",
        });
      }

      /**
       * Cast tool to a common invokable type.
       * The tool can be from registered tools (StructuredToolInterface | DynamicTool | RunnableToolLike)
       * or from middleware override (ClientTool | ServerTool).
       */
      const invokableTool = tool as
        | StructuredToolInterface
        | DynamicTool
        | RunnableToolLike;

      try {
        const output = await AsyncLocalStorageProviderSingleton.runWithConfig(
          config,
          () =>
            invokableTool.invoke(
              { ...toolCall, type: "tool_call" },
              {
                ...config,
                /**
                 * extend to match ToolRuntime
                 */
                config,
                toolCallId: toolCall.id!,
                state,
                signal: mergeAbortSignals(this.signal, config.signal),
              }
            )
        );

        if (ToolMessage.isInstance(output) || isCommand(output)) {
          return output as ToolMessage | Command;
        }

        return new ToolMessage({
          name: invokableTool.name,
          content: typeof output === "string" ? output : JSON.stringify(output),
          tool_call_id: toolCall.id!,
        });
      } catch (e: unknown) {
        /**
         * Handle errors from tool execution (not from wrapToolCall)
         * If tool invocation fails due to input parsing error, throw a {@link ToolInvocationError}
         */
        const error =
          e instanceof ToolInputParsingException
            ? new ToolInvocationError(e, toolCall)
            : e;
        unmarkFatalToolError(error);
        toolErrors.add(error);
        /**
         * Re-throw to be handled by caller
         */
        throw error;
      }
    };

    /**
     * Create request object for middleware
     * Cast to ToolCallRequest<AgentBuiltInState> to satisfy type constraints
     * of wrapToolCall which expects AgentBuiltInState
     */
    const request: ToolCallRequest<AgentBuiltInState> = {
      toolCall: call,
      tool: registeredTool,
      state,
      runtime,
    };

    /**
     * If wrapToolCall is provided, use it to wrap the tool execution
     */
    if (this.wrapToolCall) {
      try {
        return await this.wrapToolCall(request, baseHandler);
      } catch (e: unknown) {
        /**
         * An error the tool threw that only passed through the middleware is
         * a tool error. Anything else, or a tool error a built-in middleware
         * re-threw to stop the run, is a middleware error.
         */
        return this.#handleError(
          e,
          call,
          !toolErrors.has(e) || isFatalToolError(e)
        );
      }
    }

    /**
     * No wrapToolCall - if tool wasn't found, return graceful error
     */
    if (!registeredTool) {
      const availableTools = this.tools.map((t) => t.name);
      return new ToolMessage({
        content: getInvalidToolError(call.name, availableTools),
        tool_call_id: call.id!,
        name: call.name,
        status: "error",
      });
    }

    /**
     * No wrapToolCall - execute tool directly and handle errors here
     */
    try {
      return await baseHandler(request);
    } catch (e: unknown) {
      /**
       * Handle tool errors when no middleware provided
       */
      return this.#handleError(e, call, false);
    }
  }

  protected async run(
    state: ToAnnotationRoot<StateSchema>["State"] & AgentBuiltInState,
    config: RunnableConfig
  ): Promise<ContextSchema> {
    let outputs: (ToolMessage | Command)[];

    if (isSendInput(state)) {
      const { lg_tool_call: _, jumpTo: __, ...newState } = state;
      let toolState = newState;
      if (Object.keys(newState).length === 0 && this.options?.stateKeys) {
        const read = config.configurable?.__pregel_read;
        if (typeof read !== "function") {
          throw new Error(
            "ToolNode requires a graph state reader for compact Send inputs."
          );
        }
        toolState = read(this.options.stateKeys, true);
        if (!isMessagesState(toolState)) {
          throw new Error("ToolNode could not read messages from graph state.");
        }
        const scratchpad = config.configurable?.__pregel_scratchpad;
        if (scratchpad) {
          scratchpad.currentTaskInput = { ...toolState, ...state };
        }
      }
      outputs = [await this.runTool(state.lg_tool_call, config, toolState)];
    } else {
      let messages: BaseMessage[];
      if (isBaseMessageArray(state)) {
        messages = state;
      } else if (isMessagesState(state)) {
        messages = state.messages;
      } else {
        throw new Error(
          "ToolNode only accepts BaseMessage[] or { messages: BaseMessage[] } as input."
        );
      }

      const toolMessageIds: Set<string> = new Set(
        messages
          .filter((msg) => msg.getType() === "tool")
          .map((msg) => (msg as ToolMessage).tool_call_id)
      );

      let aiMessage: AIMessage | undefined;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (AIMessage.isInstance(message)) {
          aiMessage = message;
          break;
        }
      }

      if (!AIMessage.isInstance(aiMessage)) {
        throw new Error("ToolNode only accepts AIMessages as input.");
      }

      outputs = await Promise.all(
        aiMessage.tool_calls
          ?.filter((call) => call.id == null || !toolMessageIds.has(call.id))
          .map((call) => this.runTool(call, config, state)) ?? []
      );
    }

    // Preserve existing behavior for non-command tool outputs for backwards compatibility
    if (!outputs.some(isCommand)) {
      return (Array.isArray(state)
        ? outputs
        : { messages: outputs }) as unknown as ContextSchema;
    }

    // Handle mixed Command and non-Command outputs
    const combinedOutputs: (
      | { messages: BaseMessage[] }
      | BaseMessage[]
      | Command
    )[] = [];
    let parentCommand: Command | null = null;

    for (const output of outputs) {
      if (isCommand(output)) {
        if (
          output.graph === Command.PARENT &&
          Array.isArray(output.goto) &&
          output.goto.every((send) => isSend(send))
        ) {
          if (parentCommand) {
            (parentCommand.goto as Send[]).push(...(output.goto as Send[]));
          } else {
            parentCommand = new Command({
              graph: Command.PARENT,
              goto: output.goto,
            });
          }
        } else {
          combinedOutputs.push(output);
        }
      } else {
        combinedOutputs.push(
          Array.isArray(state) ? [output] : { messages: [output] }
        );
      }
    }

    if (parentCommand) {
      combinedOutputs.push(parentCommand);
    }

    return combinedOutputs as unknown as ContextSchema;
  }
}

export function isSend(x: unknown): x is Send {
  return x instanceof Send;
}
