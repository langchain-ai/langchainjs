import { describe, it, expect } from "vitest";
import { DictPromptTemplate } from "../dict.js";
import { MAX_PROMPT_TEMPLATE_DEPTH } from "../utils.js";

describe("DictPromptTemplate array and primitive handling", () => {
  it("accepts null inside arrays without crashing", async () => {
    const prompt = new DictPromptTemplate({
      template: { list: ["{x}", null], nullable: null },
    });
    expect(prompt.inputVariables).toEqual(["x"]);
    await expect(prompt.format({ x: "hi" })).resolves.toEqual({
      list: ["hi", null],
      nullable: null,
    });
  });

  it("keeps non-string primitives inside arrays", async () => {
    const prompt = new DictPromptTemplate({
      template: { n: 1, nums: [1, 2], flags: [true, false], text: "{x}" },
    });
    await expect(prompt.format({ x: "hi" })).resolves.toEqual({
      n: 1,
      nums: [1, 2],
      flags: [true, false],
      text: "hi",
    });
  });

  it("preserves nested arrays as arrays and renders their variables", async () => {
    const prompt = new DictPromptTemplate({
      template: { matrix: [["{x}", "b"], [3, null, { deep: "{y}" }]] },
    });
    expect(prompt.inputVariables).toEqual(["x", "y"]);
    await expect(prompt.format({ x: "a", y: "z" })).resolves.toEqual({
      matrix: [
        ["a", "b"],
        [3, null, { deep: "z" }],
      ],
    });
  });

  it("rejects arrays nested beyond the maximum template depth", () => {
    let nested: unknown = ["{x}"];
    for (let i = 0; i < MAX_PROMPT_TEMPLATE_DEPTH + 1; i += 1) {
      nested = [nested];
    }
    expect(
      () => new DictPromptTemplate({ template: { deep: nested } })
    ).toThrow(/Prompt template nesting exceeds maximum depth/);
  });
});
