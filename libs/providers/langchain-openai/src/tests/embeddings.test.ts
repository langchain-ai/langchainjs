import { expect, test } from "vitest";
import { OpenAIEmbeddings } from "../embeddings.js";

test("embedDocuments uses response indices within each batch", async () => {
  const embeddings = new OpenAIEmbeddings({
    apiKey: "test",
    batchSize: 2,
    encodingFormat: "float",
    configuration: {
      fetch: async (_, init) => {
        const { input } = JSON.parse(String(init?.body)) as { input: string[] };
        const data = input.map((text, index) => ({
          object: "embedding",
          index,
          embedding: [Number(text)],
        }));
        return Response.json({ object: "list", data: data.reverse() });
      },
    },
  });

  await expect(
    embeddings.embedDocuments(["1", "2", "3", "4", "5"])
  ).resolves.toEqual([[1], [2], [3], [4], [5]]);
});

test("embedDocuments keeps unindexed responses in wire order", async () => {
  const embeddings = new OpenAIEmbeddings({
    apiKey: "test",
    encodingFormat: "float",
    configuration: {
      fetch: async () =>
        Response.json({ data: [{ embedding: [3] }, { embedding: [1] }] }),
    },
  });
  await expect(embeddings.embedDocuments(["a", "b"])).resolves.toEqual([
    [3],
    [1],
  ]);
});

test.each([
  { indices: [0] },
  { indices: [0, 0] },
  { indices: [0, 2] },
  { indices: [0, undefined] },
])("rejects ambiguous embedding positions: $indices", async ({ indices }) => {
  const embeddings = new OpenAIEmbeddings({
    apiKey: "test",
    encodingFormat: "float",
    configuration: {
      fetch: async () =>
        Response.json({
          data: indices.map((index) => ({ index, embedding: [1] })),
        }),
    },
  });
  await expect(embeddings.embedDocuments(["a", "b"])).rejects.toThrow(
    /embedding batch/i
  );
});
