import type { ServerTool } from "@langchain/core/tools";

/**
 * The hosted clock tool. The model calls it to check the time, and OpenAI
 * returns the result itself, so there is no tool result to send back.
 */
export interface ClockTool {
  type: "clock";
}

/**
 * Creates the hosted clock tool required by persistent reasoning.
 *
 * Persistent reasoning (beta) lets a model keep working on one task until a
 * deadline instead of using a fixed reasoning effort. Leave `reasoning.effort`
 * unset, set `reasoning.experimental.persistent.deadline`, and bind this tool.
 *
 * Responses then include `reasoning_deadline`, `current_time_reminder`,
 * `clock_call`, and `clock_call_output` items. Keep them in the message
 * history so they are sent back on later requests.
 *
 * @see {@link https://developers.openai.com/api/docs/guides/persistent-reasoning | OpenAI Persistent Reasoning Documentation}
 * @returns A clock tool definition to be passed to the OpenAI Responses API
 *
 * @example
 * ```typescript
 * import { ChatOpenAI, tools } from "@langchain/openai";
 *
 * const model = new ChatOpenAI({
 *   model: "gpt-6.3-astra",
 *   reasoning: { experimental: { persistent: { deadline: "24h" } } },
 * });
 *
 * const response = await model.invoke("Schedule an 11-week season for 12 teams.", {
 *   tools: [tools.clock()],
 * });
 * ```
 */
export function clock(): ServerTool {
  return { type: "clock" } satisfies ClockTool;
}
