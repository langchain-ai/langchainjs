import { AnthropicBeta } from "@anthropic-ai/sdk/resources";

import {
  AnthropicInvocationParams,
  AnthropicOutputConfig,
  AnthropicThinkingConfigParam,
} from "../types.js";

type InvocationCompatibilityFields = {
  model?: string;
  thinking: AnthropicThinkingConfigParam;
  thinkingExplicitlySet?: boolean;
  outputConfig?: AnthropicOutputConfig;
  topK?: number;
  topP?: number;
  temperature?: number;
};

const ADAPTIVE_ONLY_MODEL_PREFIXES = [
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-opus-5",
  "claude-sonnet-5",
  "claude-fable-5",
  "claude-mythos-5",
  "claude-mythos-preview",
] as const;

const ALWAYS_ON_THINKING_MODEL_PREFIXES = [
  "claude-fable-5",
  "claude-mythos-5-2",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
] as const;

export function hasAlwaysOnThinking(model?: string): boolean {
  return modelStartsWithAnyPrefix(model, ALWAYS_ON_THINKING_MODEL_PREFIXES);
}

function modelStartsWithAnyPrefix(
  model: string | undefined,
  prefixes: readonly string[]
): boolean {
  return model ? prefixes.some((prefix) => model.startsWith(prefix)) : false;
}

function isThinkingEnabled(thinking: AnthropicThinkingConfigParam): boolean {
  return thinking.type === "enabled" || thinking.type === "adaptive";
}

export function isOpus47Model(model?: string): boolean {
  return modelStartsWithAnyPrefix(model, ["claude-opus-4-7"]);
}

export function isAdaptiveOnlyModel(model?: string): boolean {
  return modelStartsWithAnyPrefix(model, ADAPTIVE_ONLY_MODEL_PREFIXES);
}

export function getTaskBudgetBetas(
  model?: string,
  outputConfig?: AnthropicOutputConfig
): AnthropicBeta[] {
  const hasTaskBudget =
    outputConfig &&
    typeof outputConfig === "object" &&
    "task_budget" in outputConfig &&
    outputConfig.task_budget != null;

  return isOpus47Model(model) && hasTaskBudget
    ? (["task-budgets-2026-03-13"] as AnthropicBeta[])
    : [];
}

export function validateInvocationParamCompatibility(
  fields: InvocationCompatibilityFields
): void {
  const {
    model,
    thinking,
    thinkingExplicitlySet,
    outputConfig,
    topK,
    topP,
    temperature,
  } = fields;
  const adaptiveOnlyModel = isAdaptiveOnlyModel(model);
  const alwaysOnThinkingModel = hasAlwaysOnThinking(model);
  const modelName = model ?? "this model";
  const sonnet55Model = modelStartsWithAnyPrefix(model, ["claude-sonnet-5-5"]);

  if (sonnet55Model && thinkingExplicitlySet && thinking.type === "disabled") {
    throw new Error(
      `thinking.type="disabled" is not supported for ${modelName}; use thinking.type="between_tools" or "adaptive" instead`
    );
  }
  if (sonnet55Model && thinking.type === "between_tools") {
    if (Object.keys(thinking).some((key) => key !== "type")) {
      throw new Error(
        'thinking.type="between_tools" accepts no additional fields'
      );
    }
    if (outputConfig?.effort === "xhigh" || outputConfig?.effort === "max") {
      throw new Error(
        'thinking.type="between_tools" requires outputConfig.effort="high" or below; use adaptive thinking for "xhigh" or "max"'
      );
    }
  }

  if (
    alwaysOnThinkingModel &&
    thinkingExplicitlySet &&
    thinking.type === "disabled"
  ) {
    throw new Error(
      `thinking.type="disabled" is not supported for ${modelName}; omit thinking to use adaptive thinking instead`
    );
  }
  if (adaptiveOnlyModel && thinking.type === "enabled") {
    throw new Error(
      `thinking.type="enabled" is not supported for ${modelName}; use thinking.type="adaptive" instead`
    );
  }
  if (
    adaptiveOnlyModel &&
    typeof thinking === "object" &&
    thinking != null &&
    "budget_tokens" in thinking
  ) {
    throw new Error(
      `thinking.budget_tokens is not supported for ${modelName}; use outputConfig.effort instead`
    );
  }
  if (
    modelStartsWithAnyPrefix(model, ["claude-opus-5"]) &&
    thinking.type === "disabled" &&
    (outputConfig?.effort === "xhigh" || outputConfig?.effort === "max")
  ) {
    throw new Error(
      `thinking.type="disabled" is not supported for ${modelName} with outputConfig.effort="${outputConfig.effort}"; use thinking.type="adaptive" or omit thinking instead`
    );
  }
  if (adaptiveOnlyModel) {
    if (topK !== undefined) {
      throw new Error(
        `topK is not supported for ${modelName}; omit topK/topP/temperature or use model prompting instead`
      );
    }
    if (topP !== undefined && topP !== 1) {
      throw new Error(
        `topP is not supported for ${modelName} when set to non-default values`
      );
    }
    if (temperature !== undefined && temperature !== 1) {
      throw new Error(
        `temperature is not supported for ${modelName} when set to non-default values`
      );
    }
  }

  if (!alwaysOnThinkingModel && isThinkingEnabled(thinking)) {
    if (topK !== undefined) {
      throw new Error("topK is not supported when thinking is enabled");
    }
    if (topP !== undefined) {
      throw new Error("topP is not supported when thinking is enabled");
    }
    if (temperature !== undefined && temperature !== 1) {
      throw new Error("temperature is not supported when thinking is enabled");
    }
  }
}

export function getSamplingParams(
  fields: InvocationCompatibilityFields
): Pick<AnthropicInvocationParams, "temperature" | "top_k" | "top_p"> {
  const { model, thinking, topK, topP, temperature } = fields;
  const output: Pick<
    AnthropicInvocationParams,
    "temperature" | "top_k" | "top_p"
  > = {};

  if (isThinkingEnabled(thinking) || isAdaptiveOnlyModel(model)) {
    return output;
  }

  if (temperature !== undefined) {
    output.temperature = temperature;
  }
  if (topK !== undefined) {
    output.top_k = topK;
  }
  if (topP !== undefined) {
    output.top_p = topP;
  }

  return output;
}
