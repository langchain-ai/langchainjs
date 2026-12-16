import { describe, expect, test } from "vitest";
import type { ContentBlock } from "../content/index.js";
import { _cloneForMerge, _mergeLists, _mergeListsInPlace } from "../base.js";

type Item = ContentBlock & Record<string, unknown>;

// Deterministic PRNG (mulberry32), so a failing seed can be replayed.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(next: () => number, values: readonly T[]): T {
  return values[Math.floor(next() * values.length)];
}

// Small pools, so indices, ids and types collide often. Ids are all strings
// or all numbers: `_mergeDicts` throws on a string and a number for one key,
// and adds numeric ids, so a merge can change the id an item matches by.
function randomItem(
  next: () => number,
  indices: number,
  numericIds: boolean
): Item {
  const item: Record<string, unknown> = {
    type: pick(next, [
      "tool_call_chunk",
      "tool_call_chunk",
      "text",
      "text_delta",
      "tool_use",
      "input_json_delta",
    ]),
  };
  const index = Math.floor(next() * indices);
  const indexKind = next();
  if (indexKind < 0.6) item.index = index;
  else if (indexKind < 0.7) item.index = String(index);
  else if (indexKind < 0.75) item.index = null;
  const id = numericIds
    ? pick(next, [undefined, undefined, 0, 1, 2, 3, 4])
    : pick(next, [undefined, undefined, "", "a", "b", "c", "d"]);
  if (id !== undefined) item.id = id;
  if (next() < 0.5) item.args = pick(next, ["", "{", "}", "x"]);
  if (next() < 0.3) item.text = pick(next, ["", "t"]);
  return item as Item;
}

function randomList(
  next: () => number,
  length: number,
  indices: number,
  numericIds: boolean
) {
  return Array.from({ length }, () => randomItem(next, indices, numericIds));
}

describe("_mergeListsInPlace", () => {
  test.each(Array.from({ length: 200 }, (_, seed) => seed))(
    "merges as _mergeLists does over random lists (seed %i)",
    (seed) => {
      const next = random(seed);
      const indices = 8 + Math.floor(next() * 120);
      const numericIds = seed % 2 === 1;
      const left = randomList(
        next,
        Math.floor(next() * 100),
        indices,
        numericIds
      );
      let expected: Item[] | undefined = left;
      let actual: Item[] | undefined = _cloneForMerge(left);
      for (let step = 0; step < 40; step += 1) {
        const right = randomList(
          next,
          1 + Math.floor(next() * 6),
          indices,
          numericIds
        );
        expected = _mergeLists(expected, right);
        actual = _mergeListsInPlace(actual, _cloneForMerge(right));
        expect(actual).toEqual(expected);
      }
    }
  );

  test("matches an item whose id arrived in an earlier merge", () => {
    const left: Item[] = Array.from(
      { length: 40 },
      (_, index) => ({ type: "tool_call_chunk", index, args: "" }) as Item
    );
    const steps: Item[][] = [
      // Gives the item at index 5 the id "a".
      [{ type: "tool_call_chunk", index: 5, id: "a", args: "1" } as Item],
      // Same index, another id: a new item, not a merge into "a".
      [{ type: "tool_call_chunk", index: 5, id: "b", args: "2" } as Item],
      // Merges into "b", the second item at index 5.
      [{ type: "tool_call_chunk", index: 5, id: "b", args: "3" } as Item],
      // No id: merges into the first item at index 5.
      [{ type: "tool_call_chunk", index: 5, args: "4" } as Item],
    ];
    let expected: Item[] | undefined = left;
    let actual: Item[] | undefined = _cloneForMerge(left);
    for (const right of steps) {
      expected = _mergeLists(expected, right);
      actual = _mergeListsInPlace(actual, _cloneForMerge(right));
    }
    expect(actual).toEqual(expected);
    expect(actual).toHaveLength(41);
    expect(actual?.[5]).toMatchObject({ id: "a", args: "14" });
    expect(actual?.[40]).toMatchObject({ index: 5, id: "b", args: "23" });
  });

  test("matches by id when items have no index", () => {
    const left: Item[] = Array.from(
      { length: 40 },
      (_, call) =>
        ({ type: "tool_call_chunk", id: `call_${call}`, args: "" }) as Item
    );
    const merged = _mergeListsInPlace(_cloneForMerge(left), [
      { type: "tool_call_chunk", id: "call_39", args: "{}" } as Item,
      { type: "tool_call_chunk", id: "call_40", args: "{}" } as Item,
      { type: "tool_call_chunk", id: "call_40", args: "[]" } as Item,
    ]);
    expect(merged).toHaveLength(41);
    expect(merged?.[39]).toMatchObject({ id: "call_39", args: "{}" });
    expect(merged?.[40]).toMatchObject({ id: "call_40", args: "{}[]" });
  });

  test("reindexes a list whose length changed outside a merge", () => {
    const list: Item[] = Array.from(
      { length: 40 },
      (_, index) => ({ type: "tool_call_chunk", index, args: "" }) as Item
    );
    _mergeListsInPlace(list, [
      { type: "tool_call_chunk", index: 0, args: "a" } as Item,
    ]);
    list.push({ type: "tool_call_chunk", index: 40, args: "" } as Item);
    const merged = _mergeListsInPlace(list, [
      { type: "tool_call_chunk", index: 40, args: "b" } as Item,
    ]);
    expect(merged).toHaveLength(41);
    expect(merged?.[40]).toMatchObject({ index: 40, args: "b" });
  });
});
