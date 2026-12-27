import { describe, expect, test } from "vitest";

import type { ContentBlock } from "../../messages/content/index.js";
import { finalizeContentBlock } from "../compat.js";

const chunk = (
  args: string | undefined,
  extra: Record<string, unknown> = {}
): ContentBlock =>
  ({
    type: "tool_call_chunk",
    id: "call_1",
    name: "get_time",
    args,
    index: 0,
    ...extra,
  }) as ContentBlock;

describe("finalizeContentBlock", () => {
  test("finalizes a zero-argument tool call as a tool_call with empty args", () => {
    // The accumulator starts at "" and skips empty deltas, so a tool that takes
    // no arguments reaches this function with `args: ""`. It used to be reported
    // as invalid_tool_call and the model saw a broken call instead of one it
    // could answer.
    const result = finalizeContentBlock(chunk(""));

    expect(result.type).toBe("tool_call");
    expect(result).toMatchObject({ id: "call_1", name: "get_time", args: {} });
  });

  test("treats a whitespace-only argument string as no arguments", () => {
    const result = finalizeContentBlock(chunk(" "));

    expect(result.type).toBe("tool_call");
    expect(result).toMatchObject({ args: {} });
  });

  test("keeps the missing-args fallback", () => {
    const result = finalizeContentBlock(chunk(undefined));

    expect(result.type).toBe("tool_call");
    expect(result).toMatchObject({ args: {} });
  });

  test("still parses real arguments", () => {
    const result = finalizeContentBlock(
      chunk('{"city":"Paris","unit":"c"}', { index: "1" })
    );

    expect(result.type).toBe("tool_call");
    expect(result).toMatchObject({
      id: "call_1",
      name: "get_time",
      args: { city: "Paris", unit: "c" },
    });
  });

  test("still reports arguments that are not complete JSON as invalid", () => {
    const result = finalizeContentBlock(chunk('{"city"'));

    expect(result.type).toBe("invalid_tool_call");
    expect(result).toMatchObject({
      id: "call_1",
      name: "get_time",
      args: '{"city"',
      error: "Failed to parse tool call arguments as JSON",
    });
  });

  test("leaves non-tool blocks untouched", () => {
    const text = { type: "text", text: "hello" } as ContentBlock;

    expect(finalizeContentBlock(text)).toBe(text);
  });
});
