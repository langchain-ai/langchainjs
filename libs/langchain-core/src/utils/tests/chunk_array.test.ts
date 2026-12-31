import { test, expect } from "vitest";
import { chunkArray } from "../chunk_array.js";

test("chunkArray splits into chunks of the given size", () => {
  expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  expect(chunkArray([], 3)).toEqual([]);
  expect(chunkArray([1, 2], 5)).toEqual([[1, 2]]);
});

test("chunkArray rejects a non-positive or non-integer chunk size", () => {
  // Without the guard these silently drop elements instead of throwing:
  // chunkSize 0/NaN stores every element under a non-index property so the
  // result has length 0, and a negative size keeps only the first element
  // reachable. Callers such as embedDocuments would return [] for a full
  // input list with no error.
  for (const size of [0, -1, -10, NaN, Infinity, 2.5]) {
    expect(() => chunkArray([1, 2, 3], size)).toThrow(
      "chunkSize must be a positive integer"
    );
  }
});
