import * as uuid from "@langchain/core/utils/uuid";

import type {
  VectorizeIndex,
  VectorizeVectorMetadata,
  VectorizeVectorMetadataFilter,
} from "@cloudflare/workers-types";
import type { EmbeddingsInterface } from "@langchain/core/embeddings";
import { VectorStore } from "@langchain/core/vectorstores";
import { Document } from "@langchain/core/documents";
import {
  AsyncCaller,
  type AsyncCallerParams,
} from "@langchain/core/utils/async_caller";
import { chunkArray } from "@langchain/core/utils/chunk_array";

/**
 * Vectorize requires a metadata filter's compact JSON to be strictly smaller
 * than this many bytes.
 *
 * @see https://developers.cloudflare.com/vectorize/reference/metadata-filtering/
 */
const VECTORIZE_FILTER_MAX_BYTES = 2048;

const VECTORIZE_FILTER_LIST_MAX_LENGTH = 100;

const VECTORIZE_FILTER_LIST_OPERATORS = ["$in", "$nin"] as const;

type VectorizeFilterListOperator =
  (typeof VECTORIZE_FILTER_LIST_OPERATORS)[number];

function vectorizeFilterList(
  value: unknown,
  operator: VectorizeFilterListOperator
): readonly unknown[] | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const list = (value as Record<string, unknown>)[operator];
  return Array.isArray(list) ? list : undefined;
}

/**
 * Throws before `index.query()` when `filter` exceeds a known Vectorize limit.
 * Does not rewrite or split the filter.
 */
function assertVectorizeMetadataFilter(
  filter: VectorizeVectorMetadataFilter | null | undefined
): void {
  // A missing filter is forwarded as-is. `null` used to be passed through to
  // `index.query()`; rejecting it here would be a new failure.
  if (filter === undefined || filter === null) {
    return;
  }

  for (const [field, value] of Object.entries(filter)) {
    for (const operator of VECTORIZE_FILTER_LIST_OPERATORS) {
      const list = vectorizeFilterList(value, operator);
      if (
        list === undefined ||
        list.length <= VECTORIZE_FILTER_LIST_MAX_LENGTH
      ) {
        continue;
      }

      const remedy =
        operator === "$in"
          ? `Split the "${field}" $in list into batches of at most ${VECTORIZE_FILTER_LIST_MAX_LENGTH} values, repeat the filter's other fields on each query, and rank the combined results before applying k. Each batch only returns its own topK. This store does not split filters.`
          : `Shorten the "${field}" $nin list to at most ${VECTORIZE_FILTER_LIST_MAX_LENGTH} values. Merging separate $nin queries keeps vectors that another batch was meant to exclude. This store does not split filters.`;
      throw new Error(
        `Cloudflare Vectorize metadata filter field "${field}" ${operator} list has ${list.length} values, which exceeds the limit of ${VECTORIZE_FILTER_LIST_MAX_LENGTH}. ${remedy}`
      );
    }
  }

  const bytes = new TextEncoder().encode(JSON.stringify(filter)).length;
  if (bytes >= VECTORIZE_FILTER_MAX_BYTES) {
    throw new Error(
      `Cloudflare Vectorize metadata filter is ${bytes} bytes of compact JSON, which is not under the limit of ${VECTORIZE_FILTER_MAX_BYTES} bytes. Shorten the filter. This store does not split filters.`
    );
  }
}

export interface VectorizeLibArgs extends AsyncCallerParams {
  index: VectorizeIndex;
  textKey?: string;
}

/**
 * Type that defines the parameters for the delete operation in the
 * CloudflareVectorizeStore class. It includes ids, deleteAll flag, and namespace.
 */
export type VectorizeDeleteParams = {
  ids: string[];
};

/**
 * Class that extends the VectorStore class and provides methods to
 * interact with the Cloudflare Vectorize vector database.
 */
export class CloudflareVectorizeStore extends VectorStore {
  declare FilterType: VectorizeVectorMetadataFilter;

  textKey: string;

  namespace?: string;

  index: VectorizeIndex;

  caller: AsyncCaller;

  _vectorstoreType(): string {
    return "cloudflare_vectorize";
  }

  constructor(embeddings: EmbeddingsInterface, args: VectorizeLibArgs) {
    super(embeddings, args);

    this.embeddings = embeddings;
    const { index, textKey, ...asyncCallerArgs } = args;
    if (!index) {
      throw new Error(
        "Must supply a Vectorize index binding, eg { index: env.VECTORIZE }"
      );
    }
    this.index = index;
    this.textKey = textKey ?? "text";
    this.caller = new AsyncCaller({
      maxConcurrency: 6,
      maxRetries: 0,
      ...asyncCallerArgs,
    });
  }

  /**
   * Method that adds documents to the Vectorize database.
   * @param documents Array of documents to add.
   * @param options Optional ids for the documents.
   * @returns Promise that resolves with the ids of the added documents.
   */
  async addDocuments(
    documents: Document[],
    options?: { ids?: string[] } | string[]
  ) {
    const texts = documents.map(({ pageContent }) => pageContent);
    return this.addVectors(
      await this.embeddings.embedDocuments(texts),
      documents,
      options
    );
  }

  /**
   * Method that adds vectors to the Vectorize database.
   * @param vectors Array of vectors to add.
   * @param documents Array of documents associated with the vectors.
   * @param options Optional ids for the vectors.
   * @returns Promise that resolves with the ids of the added vectors.
   */
  async addVectors(
    vectors: number[][],
    documents: Document[],
    options?: { ids?: string[] } | string[]
  ) {
    const ids = Array.isArray(options) ? options : options?.ids;
    const documentIds = ids == null ? documents.map(() => uuid.v4()) : ids;
    const vectorizeVectors = vectors.map((values, idx) => {
      const metadata: Record<string, VectorizeVectorMetadata> = {
        ...documents[idx].metadata,
        [this.textKey]: documents[idx].pageContent,
      };
      return {
        id: documentIds[idx],
        metadata,
        values,
      };
    });

    // Stick to a limit of 500 vectors per upsert request
    const chunkSize = 500;
    const chunkedVectors = chunkArray(vectorizeVectors, chunkSize);
    const batchRequests = chunkedVectors.map((chunk) =>
      this.caller.call(async () => this.index.upsert(chunk))
    );

    await Promise.all(batchRequests);

    return documentIds;
  }

  /**
   * Method that deletes vectors from the Vectorize database.
   * @param params Parameters for the delete operation.
   * @returns Promise that resolves when the delete operation is complete.
   */
  async delete(params: VectorizeDeleteParams): Promise<void> {
    const batchSize = 1000;
    const batchedIds = chunkArray(params.ids, batchSize);
    const batchRequests = batchedIds.map((batchIds) =>
      this.caller.call(async () => this.index.deleteByIds(batchIds))
    );
    await Promise.all(batchRequests);
  }

  /**
   * Searches the Vectorize index by vector and returns each match with its score.
   *
   * `filter` is sent on one `index.query()` call. This store does not split
   * `$in` or `$nin` lists. Splitting changes which hits can appear, because
   * Vectorize applies the filter first and then `topK` on that subset. A
   * caller can batch a positive `$in`, repeat the filter's other fields on
   * every query, and rank the combined results before applying `k`. A `$nin`
   * list does not mean the same thing when those results are merged.
   *
   * Two constraints are checked before the query. The filter's compact JSON
   * must be under 2048 bytes
   * (https://developers.cloudflare.com/vectorize/reference/metadata-filtering/).
   * Each `$in` or `$nin` list must contain at most 100 values. Vectorize
   * returns error 40029 above that. The cap was reproduced on Vectorize V2 on
   * 2026-11-25 and is not on Cloudflare's published limits table. An oversized
   * filter throws with the field or byte size, the limit, and what to change.
   * Other errors from `index.query()` are unchanged.
   *
   * @param query Query vector for the similarity search.
   * @param k Number of top results to return.
   * @param filter Optional Vectorize metadata filter, forwarded as one query.
   * @returns Documents and their similarity scores.
   */
  async similaritySearchVectorWithScore(
    query: number[],
    k: number,
    filter?: this["FilterType"]
  ): Promise<[Document, number][]> {
    assertVectorizeMetadataFilter(filter);
    const results = await this.index.query(query, {
      returnMetadata: true,
      returnValues: true,
      topK: k,
      filter,
    });

    const result: [Document, number][] = [];

    if (results.matches) {
      for (const res of results.matches) {
        const { [this.textKey]: pageContent, ...metadata } = res.metadata ?? {};
        result.push([
          new Document({ metadata, pageContent: pageContent as string }),
          res.score,
        ]);
      }
    }

    return result;
  }

  /**
   * Static method that creates a new instance of the CloudflareVectorizeStore class
   * from texts.
   * @param texts Array of texts to add to the Vectorize database.
   * @param metadatas Metadata associated with the texts.
   * @param embeddings Embeddings to use for the texts.
   * @param dbConfig Configuration for the Vectorize database.
   * @param options Optional ids for the vectors.
   * @returns Promise that resolves with a new instance of the CloudflareVectorizeStore class.
   */
  static async fromTexts(
    texts: string[],
    metadatas:
      | Record<string, VectorizeVectorMetadata>[]
      | Record<string, VectorizeVectorMetadata>,
    embeddings: EmbeddingsInterface,
    dbConfig: VectorizeLibArgs
  ): Promise<CloudflareVectorizeStore> {
    const docs: Document[] = [];
    for (let i = 0; i < texts.length; i += 1) {
      const metadata = Array.isArray(metadatas) ? metadatas[i] : metadatas;
      const newDoc = new Document({
        pageContent: texts[i],
        metadata,
      });
      docs.push(newDoc);
    }
    return CloudflareVectorizeStore.fromDocuments(docs, embeddings, dbConfig);
  }

  /**
   * Static method that creates a new instance of the CloudflareVectorizeStore class
   * from documents.
   * @param docs Array of documents to add to the Vectorize database.
   * @param embeddings Embeddings to use for the documents.
   * @param dbConfig Configuration for the Vectorize database.
   * @param options Optional ids for the vectors.
   * @returns Promise that resolves with a new instance of the CloudflareVectorizeStore class.
   */
  static async fromDocuments(
    docs: Document[],
    embeddings: EmbeddingsInterface,
    dbConfig: VectorizeLibArgs
  ): Promise<CloudflareVectorizeStore> {
    const instance = new this(embeddings, dbConfig);
    await instance.addDocuments(docs);
    return instance;
  }

  /**
   * Static method that creates a new instance of the CloudflareVectorizeStore class
   * from an existing index.
   * @param embeddings Embeddings to use for the documents.
   * @param dbConfig Configuration for the Vectorize database.
   * @returns Promise that resolves with a new instance of the CloudflareVectorizeStore class.
   */
  static async fromExistingIndex(
    embeddings: EmbeddingsInterface,
    dbConfig: VectorizeLibArgs
  ): Promise<CloudflareVectorizeStore> {
    const instance = new this(embeddings, dbConfig);
    return instance;
  }
}
