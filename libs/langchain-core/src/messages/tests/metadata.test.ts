import { expect, it } from "vitest";
import { mergeUsageMetadata } from "../metadata.js";

it("returns a zero accumulator when both usage arguments are absent", () => {
  expect(mergeUsageMetadata()).toStrictEqual({
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    input_token_details: {},
    output_token_details: {},
  });
});
