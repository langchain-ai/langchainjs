import { describe, expect, test } from "vitest";
import type {
  VectorizeIndex,
  VectorizeVectorMetadataFilter,
} from "@cloudflare/workers-types";
import { FakeEmbeddings } from "@langchain/core/utils/testing";

import { CloudflareVectorizeStore } from "../vectorstores.js";

const vector = [0.1, 0.2, 0.3, 0.4];

type QueryOptions = {
  returnMetadata?: boolean;
  returnValues?: boolean;
  topK?: number;
  filter?: VectorizeVectorMetadataFilter;
};

type QueryCall = {
  vector: number[];
  options?: QueryOptions;
};

function values(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

function compactJsonBytes(filter: object): number {
  return new TextEncoder().encode(JSON.stringify(filter)).length;
}

function filterOfByteLength(bytes: number): { field: string } {
  const envelope = JSON.stringify({ field: "" }).length;
  return { field: "a".repeat(bytes - envelope) };
}

function createStore(
  query: (
    queryVector: number[],
    options?: QueryOptions
  ) => Promise<{
    matches?: Array<{
      score: number;
      metadata?: Record<string, string | number>;
    }>;
    count?: number;
  }>
) {
  const calls: QueryCall[] = [];
  const index = {
    async query(queryVector: number[], options?: QueryOptions) {
      calls.push({ vector: queryVector, options });
      return query(queryVector, options);
    },
  } as unknown as VectorizeIndex;
  const store = new CloudflareVectorizeStore(new FakeEmbeddings(), { index });
  return { store, calls };
}

describe("CloudflareVectorizeStore metadata filters", () => {
  test("forwards a 100-value $in list on one query", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const filter = { owner: "acct", video_id: { $in: values(100) } };

    await store.similaritySearchVectorWithScore(vector, 5, filter);

    expect(calls).toEqual([
      {
        vector,
        options: {
          returnMetadata: true,
          returnValues: true,
          topK: 5,
          filter,
        },
      },
    ]);
  });

  test("forwards null, range filters, and a 100-value $nin list", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const ranged = {
      owner: "acct",
      timestamp: { $gte: 1, $lt: 2 },
      video_id: { $nin: values(100) },
    };

    await store.similaritySearchVectorWithScore(
      vector,
      1,
      null as unknown as VectorizeVectorMetadataFilter
    );
    await store.similaritySearchVectorWithScore(vector, 3, ranged);

    expect(calls[0]?.options?.filter).toBeNull();
    expect(calls[1]?.options).toEqual({
      returnMetadata: true,
      returnValues: true,
      topK: 3,
      filter: ranged,
    });
  });

  test("similaritySearch applies the same filter check", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const filter = { owner: "acct", video_id: { $in: values(100) } };

    await store.similaritySearch("hello", 2, filter);
    await expect(
      store.similaritySearch("hello", 2, { video_id: { $in: values(125) } })
    ).rejects.toThrow(
      'field "video_id" $in list has 125 values, which exceeds the limit of 100.'
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.vector).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(calls[0]?.options?.topK).toBe(2);
    expect(calls[0]?.options?.filter).toBe(filter);
  });

  test("forwards an omitted filter unchanged", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));

    await store.similaritySearchVectorWithScore(vector, 4);

    expect(calls[0]?.options).toEqual({
      returnMetadata: true,
      returnValues: true,
      topK: 4,
      filter: undefined,
    });
  });

  test("rejects a 101-value $in list before querying", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const filter = { video_id: { $in: values(101) } };

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, filter)
    ).rejects.toThrow(
      'Cloudflare Vectorize metadata filter field "video_id" $in list has 101 values, which exceeds the limit of 100.'
    );
    expect(calls).toHaveLength(0);
  });

  test("rejects a 125-value $in list and names that field", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, {
        owner: "acct",
        video_id: { $in: values(125) },
      })
    ).rejects.toThrow(
      'field "video_id" $in list has 125 values, which exceeds the limit of 100.'
    );
    expect(calls).toHaveLength(0);
  });

  test("reports the first oversized list when several fields exceed the limit", async () => {
    const { store } = createStore(async () => ({ matches: [], count: 0 }));

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, {
        video_id: { $in: values(101) },
        tag: { $in: values(150) },
      })
    ).rejects.toThrow('field "video_id" $in list has 101 values');
  });

  test("rejects an oversized $nin list without telling the caller to merge batches", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, {
        video_id: { $nin: values(101) },
      })
    ).rejects.toThrow(
      'Shorten the "video_id" $nin list to at most 100 values.'
    );
    expect(calls).toHaveLength(0);
  });

  test("forwards a non-array $in value so the provider can reject it", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const filter = {
      video_id: { $in: "nope" },
    } as unknown as VectorizeVectorMetadataFilter;

    await store.similaritySearchVectorWithScore(vector, 1, filter);

    expect(calls[0]?.options?.filter).toBe(filter);
  });

  test("rejects compact JSON of 2048 bytes and allows 2047", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const allowed = filterOfByteLength(2047);
    const rejected = filterOfByteLength(2048);
    expect(compactJsonBytes(allowed)).toBe(2047);
    expect(compactJsonBytes(rejected)).toBe(2048);

    await store.similaritySearchVectorWithScore(vector, 1, allowed);
    await expect(
      store.similaritySearchVectorWithScore(vector, 1, rejected)
    ).rejects.toThrow(
      "is 2048 bytes of compact JSON, which is not under the limit of 2048 bytes."
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.options?.filter).toBe(allowed);
  });

  test("counts compact JSON in UTF-8 bytes", async () => {
    const { store, calls } = createStore(async () => ({
      matches: [],
      count: 0,
    }));
    const filter = { field: "é".repeat(1018) };
    const bytes = compactJsonBytes(filter);
    expect(bytes).toBeGreaterThanOrEqual(2048);
    expect(JSON.stringify(filter).length).toBeLessThan(2048);

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, filter)
    ).rejects.toThrow(
      `${bytes} bytes of compact JSON, which is not under the limit of 2048 bytes.`
    );
    expect(calls).toHaveLength(0);
  });

  test("preserves a provider error for a filter within both limits", async () => {
    const providerError = new Error(
      '[{"code":40029,"message":"When using $in and $nin filter clauses, the length of the filter list must not exceed 100"}]'
    );
    const { store } = createStore(async () => {
      throw providerError;
    });

    await expect(
      store.similaritySearchVectorWithScore(vector, 1, {
        video_id: { $in: values(100) },
      })
    ).rejects.toBe(providerError);
  });

  test("still maps match metadata into documents", async () => {
    const { store } = createStore(async () => ({
      count: 1,
      matches: [
        {
          score: 0.42,
          metadata: { text: "hello", video_id: 7 },
        },
      ],
    }));

    const results = await store.similaritySearchVectorWithScore(vector, 1, {
      video_id: 7,
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.[0].pageContent).toBe("hello");
    expect(results[0]?.[0].metadata).toEqual({ video_id: 7 });
    expect(results[0]?.[1]).toBe(0.42);
  });
});
