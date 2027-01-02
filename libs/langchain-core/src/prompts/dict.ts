import { Runnable } from "../runnables/base.js";
import type { InputValues } from "../utils/types/index.js";
import { TypedPromptInputValues } from "./base.js";
import { parseTemplate, renderTemplate, TemplateFormat } from "./template.js";
import {
  MAX_PROMPT_TEMPLATE_DEPTH,
  createPromptTemplateDepthError,
} from "./utils.js";

export class DictPromptTemplate<
  RunInput extends InputValues = InputValues,
  RunOutput extends Record<string, unknown> = Record<string, unknown>,
> extends Runnable<TypedPromptInputValues<RunInput>, RunOutput> {
  lc_namespace = ["langchain_core", "prompts", "dict"];

  lc_serializable = true;

  template: Record<string, unknown>;

  templateFormat: TemplateFormat;

  inputVariables: Array<Extract<keyof RunInput, string>>;

  static lc_name() {
    return "DictPromptTemplate";
  }

  constructor(fields: {
    template: Record<string, unknown>;
    templateFormat?: TemplateFormat;
  }) {
    const templateFormat = fields.templateFormat ?? "f-string";
    const inputVariables = _getInputVariables(
      fields.template,
      templateFormat
    ) as Array<Extract<keyof RunInput, string>>;
    super({ inputVariables, ...fields });
    this.template = fields.template;
    this.templateFormat = templateFormat;
    this.inputVariables = inputVariables;
  }

  async format(values: TypedPromptInputValues<RunInput>): Promise<RunOutput> {
    return _insertInputVariables(
      this.template,
      values,
      this.templateFormat
    ) as RunOutput;
  }

  async invoke(
    values: TypedPromptInputValues<InputValues>
  ): Promise<RunOutput> {
    return await this._callWithConfig(this.format.bind(this), values, {
      runType: "prompt",
    });
  }
}

function _getInputVariables(
  template: Record<string, unknown>,
  templateFormat: TemplateFormat,
  depth = 0
): Array<Extract<keyof InputValues, string>> {
  if (depth >= MAX_PROMPT_TEMPLATE_DEPTH) {
    throw createPromptTemplateDepthError();
  }

  const inputVariables: Array<Extract<keyof InputValues, string>> = [];
  for (const v of Object.values(template)) {
    _collectInputVariables(v, templateFormat, depth, inputVariables);
  }
  return Array.from(new Set(inputVariables));
}

/**
 * Walks one template value the same way whether it sits in an object or in a
 * list: strings are parsed for variables, lists and objects are recursed into,
 * and every other value (null, numbers, booleans) carries no variables.
 */
function _collectInputVariables(
  value: unknown,
  templateFormat: TemplateFormat,
  depth: number,
  inputVariables: Array<Extract<keyof InputValues, string>>
): void {
  if (typeof value === "string") {
    parseTemplate(value, templateFormat).forEach((t) => {
      if (t.type === "variable") {
        inputVariables.push(t.name);
      }
    });
  } else if (Array.isArray(value)) {
    if (depth + 1 >= MAX_PROMPT_TEMPLATE_DEPTH) {
      throw createPromptTemplateDepthError();
    }
    for (const item of value) {
      _collectInputVariables(item, templateFormat, depth + 1, inputVariables);
    }
  } else if (typeof value === "object" && value !== null) {
    if (depth + 1 >= MAX_PROMPT_TEMPLATE_DEPTH) {
      throw createPromptTemplateDepthError();
    }
    for (const item of Object.values(value)) {
      _collectInputVariables(item, templateFormat, depth + 1, inputVariables);
    }
  }
}

function _insertInputVariables(
  template: Record<string, unknown>,
  inputs: TypedPromptInputValues<InputValues>,
  templateFormat: TemplateFormat,
  depth = 0
): Record<string, unknown> {
  if (depth >= MAX_PROMPT_TEMPLATE_DEPTH) {
    throw createPromptTemplateDepthError();
  }

  const formatted: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(template)) {
    formatted[k] = _insertValue(v, inputs, templateFormat, depth);
  }
  return formatted;
}

/**
 * Mirrors {@link _collectInputVariables} for formatting: lists stay lists,
 * objects are formatted by key, and any other value is carried over as is.
 */
function _insertValue(
  value: unknown,
  inputs: TypedPromptInputValues<InputValues>,
  templateFormat: TemplateFormat,
  depth: number
): unknown {
  if (typeof value === "string") {
    return renderTemplate(value, templateFormat, inputs);
  }
  if (Array.isArray(value)) {
    if (depth + 1 >= MAX_PROMPT_TEMPLATE_DEPTH) {
      throw createPromptTemplateDepthError();
    }
    return value.map((item) =>
      _insertValue(item, inputs, templateFormat, depth + 1)
    );
  }
  if (typeof value === "object" && value !== null) {
    return _insertInputVariables(
      value as Record<string, unknown>,
      inputs,
      templateFormat,
      depth + 1
    );
  }
  return value;
}
