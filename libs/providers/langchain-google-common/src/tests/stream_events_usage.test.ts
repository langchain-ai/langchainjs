import { describe, expect, test } from "vitest";
import { convertGoogleGeminiStream } from "../utils/stream_events.js";

async function* mockStream() {
  yield {
    candidates: [{ content: { parts: [{ text: "Hi" }] } }],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 5,
      thoughtsTokenCount: 20,
      totalTokenCount: 35,
    },
  };
}

describe("convertGoogleGeminiStream usage", () => {
  test("includes thoughts tokens in output_tokens and reasoning details", async () => {
    const usages = [];
    for await (const event of convertGoogleGeminiStream(mockStream())) {
      if (event.event === "usage") usages.push(event.usage);
    }
    expect(usages).toEqual([
      {
        input_tokens: 10,
        output_tokens: 25,
        total_tokens: 35,
        output_token_details: { reasoning: 20 },
      },
    ]);
  });
});
