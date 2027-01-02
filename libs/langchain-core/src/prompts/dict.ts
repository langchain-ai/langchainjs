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
    if (typeof v === "string") {
      parseTemplate(v, templateFormat).forEach((t) => {
        if (t.type === "variable") {
          inputVariables.push(t.name);
        }
      });
    } else if (Array.isArray(v)) {
      inputVariables.push(
        ..._getInputVariablesFromArray(v, templateFormat, depth + 1)
      );
    } else if (typeof v === "object" && v !== null) {
      inputVariables.push(
        ..._getInputVariables(
          v as Record<string, unknown>,
          templateFormat,
          depth + 1
        )
      );
    }
  }
  return Array.from(new Set(inputVariables));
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
    if (typeof v === "string") {
      formatted[k] = renderTemplate(v, templateFormat, inputs);
    } else if (Array.isArray(v)) {
      formatted[k] = _insertInputVariablesFromArray(
        v,
        inputs,
        templateFormat,
        depth + 1
      );
    } else if (typeof v === "object" && v !== null) {
      formatted[k] = _insertInputVariables(
        v as Record<string, unknown>,
        inputs,
        templateFormat,
        depth + 1
      );
    } else {
      formatted[k] = v;
    }
  }
  return formatted;
}

function _getInputVariablesFromArray(
  arr: unknown[],
  templateFormat: TemplateFormat,
  depth: number
): Array<Extract<keyof InputValues, string>> {
  if (depth >= MAX_PROMPT_TEMPLATE_DEPTH) {
    throw createPromptTemplateDepthError();
  }

  const inputVariables: Array<Extract<keyof InputValues, string>> = [];
  for (const x of arr) {
    if (typeof x === "string") {
      parseTemplate(x, templateFormat).forEach((t) => {
        if (t.type === "variable") {
          inputVariables.push(t.name);
        }
      });
    } else if (Array.isArray(x)) {
      inputVariables.push(
        ..._getInputVariablesFromArray(x, templateFormat, depth + 1)
      );
    } else if (typeof x === "object" && x !== null) {
      inputVariables.push(
        ..._getInputVariables(
          x as Record<string, unknown>,
          templateFormat,
          depth + 1
        )
      );
    }
  }
  return inputVariables;
}

function _insertInputVariablesFromArray(
  arr: unknown[],
  inputs: TypedPromptInputValues<InputValues>,
  templateFormat: TemplateFormat,
  depth: number
): Array<unknown> {
  if (depth >= MAX_PROMPT_TEMPLATE_DEPTH) {
    throw createPromptTemplateDepthError();
  }

  const formatted: Array<unknown> = [];
  for (const x of arr) {
    if (typeof x === "string") {
      formatted.push(renderTemplate(x, templateFormat, inputs));
    } else if (Array.isArray(x)) {
      formatted.push(
        _insertInputVariablesFromArray(x, inputs, templateFormat, depth + 1)
      );
    } else if (typeof x === "object" && x !== null) {
      formatted.push(
        _insertInputVariables(
          x as Record<string, unknown>,
          inputs,
          templateFormat,
          depth + 1
        )
      );
    } else {
      formatted.push(x);
    }
  }
  return formatted;
}
