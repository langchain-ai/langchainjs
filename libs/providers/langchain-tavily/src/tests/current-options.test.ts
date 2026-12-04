import { afterEach, expect, test, vi } from "vitest";
import {
  TavilySearch,
  TavilyExtract,
  TavilyCrawl,
  TavilyMap,
} from "../index.js";
const fields = { tavilyApiKey: "fixture-key" };
const success = {
  results: [
    {
      url: "https://example.com",
      content: "fixture",
      raw_content: "full",
      published_date: "2026-10-01",
    },
  ],
  failed_results: [],
  request_id: "fixture",
  usage: { credits: 0 },
};
function capture() {
  const fetch = vi
    .fn()
    .mockImplementation(async () => new Response(JSON.stringify(success)));
  vi.stubGlobal("fetch", fetch);
  return () => JSON.parse(fetch.mock.calls[0][1].body as string);
}
afterEach(() => vi.unstubAllGlobals());
test.each(["fast", "ultra-fast"] as const)(
  "Search accepts %s through a real ToolCall",
  async (searchDepth) => {
    const body = capture();
    const result = await new TavilySearch(fields).invoke({
      type: "tool_call",
      id: "call",
      name: "tavily_search",
      args: { query: "fixture", searchDepth },
    });
    expect(body().search_depth).toBe(searchDepth);
    expect(result).toHaveProperty("tool_call_id", "call");
    expect(result.content).toContain("published_date");
  }
);
test("Search preserves optional filters, constructor precedence, false and metadata", async () => {
  const body = capture();
  const result = await new TavilySearch({
    ...fields,
    safeSearch: false,
    filterByLanguage: false,
    includeAnswer: "advanced",
  }).invoke({
    query: "fixture",
    startDate: "2026-10-01",
    endDate: "2026-10-02",
    language: "english",
    filterByLanguage: true,
    safeSearch: true,
    includeDomains: ["example.com"],
    includeDomainsMode: "prefer",
    includePublishedDate: false,
    filterByPublishedDate: false,
  });
  expect(body()).toMatchObject({
    start_date: "2026-10-01",
    end_date: "2026-10-02",
    language: "english",
    filter_by_language: false,
    safe_search: false,
    include_answer: "advanced",
    include_domains_mode: "prefer",
    include_published_date: false,
    filter_by_published_date: false,
  });
  expect(result).toEqual(success);
});
test("Search omitted options remain omitted", async () => {
  const body = capture();
  await new TavilySearch(fields).invoke({ query: "fixture" });
  expect(body()).toEqual({ query: "fixture" });
});
test.each<{
  name: string;
  options: Record<string, unknown>;
  expected: Record<string, unknown>;
}>([
  {
    name: "all three",
    options: { maxAgeHours: 24, fetchTimeout: 7.5, cacheFallback: true },
    expected: { max_age_hours: 24, fetch_timeout: 7.5, cache_fallback: true },
  },
  {
    name: "always-live 0 and explicit false",
    options: { maxAgeHours: 0, cacheFallback: false },
    expected: { max_age_hours: 0, cache_fallback: false },
  },
  {
    name: "never-live -1",
    options: { maxAgeHours: -1 },
    expected: { max_age_hours: -1 },
  },
  {
    name: "the 720-hour maximum",
    options: { maxAgeHours: 720 },
    expected: { max_age_hours: 720 },
  },
  {
    name: "null as not configured",
    options: { maxAgeHours: null, fetchTimeout: null, cacheFallback: null },
    expected: {},
  },
])(
  "Search sends constructor freshness controls: $name",
  async ({ options, expected }) => {
    const body = capture();
    await new TavilySearch({ ...fields, ...options }).invoke({
      query: "fixture",
    });
    expect(body()).toEqual({ query: "fixture", ...expected });
  }
);
test("Search freshness controls are constructor-only", async () => {
  const body = capture();
  const tool = new TavilySearch(fields);
  for (const key of ["maxAgeHours", "fetchTimeout", "cacheFallback"]) {
    expect(tool.schema.shape).not.toHaveProperty(key);
  }
  await tool.invoke({
    type: "tool_call",
    id: "call",
    name: "tavily_search",
    args: {
      query: "fixture",
      maxAgeHours: 0,
      fetchTimeout: 30,
      cacheFallback: true,
      max_age_hours: 0,
    },
  });
  expect(body()).toEqual({ query: "fixture" });
});
test.each<{ name: string; options: Record<string, unknown> }>([
  { name: "maxAgeHours below -1", options: { maxAgeHours: -2 } },
  { name: "maxAgeHours above 720", options: { maxAgeHours: 721 } },
  { name: "maxAgeHours fraction", options: { maxAgeHours: 1.5 } },
  { name: "maxAgeHours NaN", options: { maxAgeHours: Number.NaN } },
  { name: "maxAgeHours string", options: { maxAgeHours: "24" } },
  { name: "fetchTimeout zero", options: { fetchTimeout: 0 } },
  { name: "fetchTimeout negative", options: { fetchTimeout: -1 } },
  { name: "fetchTimeout NaN", options: { fetchTimeout: Number.NaN } },
  {
    name: "fetchTimeout Infinity",
    options: { fetchTimeout: Number.POSITIVE_INFINITY },
  },
  { name: "fetchTimeout string", options: { fetchTimeout: "10" } },
  { name: "cacheFallback string", options: { cacheFallback: "true" } },
  { name: "cacheFallback number", options: { cacheFallback: 1 } },
])(
  "Search rejects an invalid freshness control at construction: $name",
  ({ options }) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(() => new TavilySearch({ ...fields, ...options })).toThrow(
      `TavilySearch ${Object.keys(options)[0]} must be`
    );
    expect(fetch).not.toHaveBeenCalled();
  }
);
test.each<{
  name: string;
  exactMatch: boolean | null;
  expected: Record<string, unknown>;
}>([
  { name: "true", exactMatch: true, expected: { exact_match: true } },
  { name: "false", exactMatch: false, expected: { exact_match: false } },
  { name: "null as not configured", exactMatch: null, expected: {} },
])(
  "Search passes constructor exactMatch through: $name",
  async ({ exactMatch, expected }) => {
    const body = capture();
    await new TavilySearch({
      ...fields,
      exactMatch: exactMatch as boolean | undefined,
    }).invoke({ query: '"fixture phrase" extra' });
    expect(body()).toEqual({ query: '"fixture phrase" extra', ...expected });
  }
);
test("Search exactMatch is constructor-only", async () => {
  const body = capture();
  const tool = new TavilySearch(fields);
  expect(tool.schema.shape).not.toHaveProperty("exactMatch");
  await tool.invoke({
    type: "tool_call",
    id: "call",
    name: "tavily_search",
    args: { query: "fixture", exactMatch: true, exact_match: true },
  });
  expect(body()).toEqual({ query: "fixture" });
});
test.each([
  ["string", "true"],
  ["number", 1],
])("Search rejects a %s exactMatch at construction", (_name, exactMatch) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(
    () => new TavilySearch({ ...fields, exactMatch: exactMatch as boolean })
  ).toThrow("TavilySearch exactMatch must be a boolean");
  expect(fetch).not.toHaveBeenCalled();
});
test("Search permits zero results with answer metadata", async () => {
  const result = {
    results: [],
    answer: "fixture answer",
    usage: { credits: 0 },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify(result)))
  );
  expect(
    await new TavilySearch({
      ...fields,
      maxResults: 0,
      includeAnswer: true,
    }).invoke({ query: "fixture" })
  ).toEqual(result);
});
test.each([
  {
    name: "Extract",
    invoke: () =>
      new TavilyExtract({ ...fields, timeout: 30 }).invoke({
        urls: ["https://example.com"],
        query: "fixture",
        chunksPerSource: 5,
        timeout: 10,
      }),
    expected: { chunks_per_source: 5, timeout: 30 },
  },
  {
    name: "Crawl",
    invoke: () =>
      new TavilyCrawl({ ...fields, timeout: 150 }).invoke({
        url: "https://example.com",
        instructions: "fixture",
        chunksPerSource: 5,
        timeout: 10,
      }),
    expected: { chunks_per_source: 5, timeout: 150 },
  },
  {
    name: "Map",
    invoke: () =>
      new TavilyMap({ ...fields, timeout: 150 }).invoke({
        url: "https://example.com",
        timeout: 10,
      }),
    expected: { timeout: 150 },
  },
])(
  "$name options survive public invocation with constructor precedence",
  async ({ invoke, expected }) => {
    const body = capture();
    expect(await invoke()).toEqual(success);
    expect(body()).toMatchObject(expected);
  }
);
test.each([
  {
    invoke: () =>
      new TavilyExtract(fields).invoke({
        urls: ["https://example.com"],
        chunksPerSource: 6,
      }),
  },
  {
    invoke: () =>
      new TavilyExtract(fields).invoke({
        urls: ["https://example.com"],
        timeout: 61,
      }),
  },
  {
    invoke: () =>
      new TavilyCrawl(fields).invoke({
        url: "https://example.com",
        timeout: 9,
      }),
  },
  {
    invoke: () =>
      new TavilyMap(fields).invoke({
        url: "https://example.com",
        timeout: 151,
      }),
  },
])("invalid new tool options fail before HTTP", async ({ invoke }) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(invoke()).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
