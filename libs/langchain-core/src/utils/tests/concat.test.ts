import { describe, expect, test } from "vitest";
import { concat } from "../stream.js";

describe("concat", () => {
  test("keeps a value that arrives after a nullish one", () => {
    // Streamed objects repeat a field that a provider leaves empty in the first chunk
    // and fills in the next one: `{ answer: null }` then `{ answer: "done" }`. The
    // merge went into `concat(null, "done")`, and `"concat" in null` throws, so the
    // whole stream failed instead of taking the value.
    expect(concat({ answer: null }, { answer: "done" })).toEqual({
      answer: "done",
    });
    expect(concat({ answer: undefined }, { answer: 1 })).toEqual({
      answer: 1,
    });
    expect(concat(null, "done")).toBe("done");
    expect(concat("first", null)).toBe("first");
  });
});
