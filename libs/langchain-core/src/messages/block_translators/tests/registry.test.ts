import { describe, expect, it } from "vitest";
import { AIMessage } from "../../ai.js";
import { getTranslator } from "../index.js";

describe("getTranslator", () => {
  it.each([
    ["google_genai", "google-genai"],
    ["google_vertexai", "google-vertexai"],
    ["bedrock_converse", "bedrock-converse"],
  ])("resolves the Python name %s to %s", (pythonName, jsName) => {
    expect(getTranslator(jsName)).toBeDefined();
    expect(getTranslator(pythonName)).toBe(getTranslator(jsName));
  });

  it("returns undefined for unknown providers", () => {
    expect(getTranslator("not_a_provider")).toBeUndefined();
  });

  it("translates content from messages labeled with Python provider names", () => {
    const message = new AIMessage({
      content: [
        { type: "thinking", thinking: "Let me think", signature: "abc" },
        { type: "text", text: "42" },
      ],
      response_metadata: { model_provider: "google_genai" },
    });

    expect(message.contentBlocks.map((block) => block.type)).toEqual([
      "reasoning",
      "text",
    ]);
  });
});
