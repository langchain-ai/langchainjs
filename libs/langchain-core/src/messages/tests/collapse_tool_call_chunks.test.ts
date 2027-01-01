import { describe, expect, test } from "vitest";
import type { ToolCallChunk } from "../tool.js";
import { collapseToolCallChunks } from "../utils.js";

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

// The grouping `collapseToolCallChunks` did with a scan over the groups.
function scanGroups(chunks: ToolCallChunk[]): ToolCallChunk[][] {
  return chunks.reduce((acc, chunk) => {
    const matched = acc.findIndex(([match]) => {
      if (
        "id" in chunk &&
        chunk.id &&
        "index" in chunk &&
        chunk.index !== undefined
      ) {
        return chunk.id === match.id && chunk.index === match.index;
      }
      if ("id" in chunk && chunk.id) return chunk.id === match.id;
      if ("index" in chunk && chunk.index !== undefined) {
        return chunk.index === match.index;
      }
      return false;
    });
    if (matched !== -1) acc[matched].push(chunk);
    else acc.push([chunk]);
    return acc;
  }, [] as ToolCallChunk[][]);
}

// What collapsing gives for chunks already grouped as `groups`: each group on
// its own is one group, so this checks the grouping and nothing else.
function collapseGroups(groups: ToolCallChunk[][]) {
  const collapsed = groups.map((group) => collapseToolCallChunks(group));
  return {
    tool_calls: collapsed.flatMap((c) => c.tool_calls),
    invalid_tool_calls: collapsed.flatMap((c) => c.invalid_tool_calls),
  };
}

function randomChunk(next: () => number, calls: number): ToolCallChunk {
  const chunk: Record<string, unknown> = { type: "tool_call_chunk" };
  const id = pick(next, [undefined, undefined, "", "call_a", "call_b"]);
  if (id !== undefined || next() < 0.5) chunk.id = id;
  const index = Math.floor(next() * calls);
  const indexKind = next();
  if (indexKind < 0.6) chunk.index = index;
  else if (indexKind < 0.7) chunk.index = String(index);
  else if (indexKind < 0.75) chunk.index = null;
  else if (indexKind < 0.8) chunk.index = Number.NaN;
  else if (indexKind < 0.85) chunk.index = undefined;
  if (next() < 0.5) chunk.name = pick(next, ["lookup", "search"]);
  chunk.args = pick(next, ["", "{", '"q": 1', "}", "{}"]);
  return chunk as unknown as ToolCallChunk;
}

describe("collapseToolCallChunks", () => {
  test.each(Array.from({ length: 200 }, (_, seed) => seed))(
    "groups random chunks as a scan of the groups does (seed %i)",
    (seed) => {
      const next = random(seed);
      const calls = 1 + Math.floor(next() * 60);
      const chunks = Array.from({ length: Math.floor(next() * 200) }, () =>
        randomChunk(next, calls)
      );
      const collapsed = collapseToolCallChunks(chunks);
      expect({
        tool_calls: collapsed.tool_calls,
        invalid_tool_calls: collapsed.invalid_tool_calls,
      }).toEqual(collapseGroups(scanGroups(chunks)));
    }
  );

  test("keeps calls that share an index apart by id", () => {
    const chunks: ToolCallChunk[] = [
      { type: "tool_call_chunk", id: "call_a", index: 0, name: "a", args: "" },
      { type: "tool_call_chunk", id: "call_b", index: 0, name: "b", args: "" },
      { type: "tool_call_chunk", index: 0, args: "{}" },
      { type: "tool_call_chunk", id: "call_b", index: 0, args: "{}" },
    ];
    expect(collapseToolCallChunks(chunks).tool_calls).toEqual([
      { type: "tool_call", id: "call_a", name: "a", args: {} },
      { type: "tool_call", id: "call_b", name: "b", args: {} },
    ]);
  });

  test("never groups chunks by a NaN index", () => {
    const chunks = [
      { type: "tool_call_chunk", index: Number.NaN, name: "a", args: "{}" },
      { type: "tool_call_chunk", index: Number.NaN, name: "b", args: "{}" },
    ] as unknown as ToolCallChunk[];
    const collapsed = collapseToolCallChunks(chunks);
    expect(
      [...collapsed.tool_calls, ...collapsed.invalid_tool_calls].map(
        (call) => call.name
      )
    ).toEqual(["a", "b"]);
  });
});
