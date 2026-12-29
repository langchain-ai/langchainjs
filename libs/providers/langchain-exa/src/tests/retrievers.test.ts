import { it, expect } from "vitest";
import type Exa from "exa-js";
import { SearchResult, TextContentsOptions } from "exa-js";
import { _getMetadata, ExaRetriever } from "../retrievers.js";

it("should exclude the text field from metadata", () => {
  const dummyResult: SearchResult<{ text: TextContentsOptions }> = {
    title: "title",
    url: "https://example.com",
    publishedDate: "01/01/2024",
    author: "me myself and i",
    score: 100,
    id: "very unique ID",
    text: "string!",
  };

  const metadata = _getMetadata(dummyResult);
  expect("text" in metadata).toBe(false);
});

it("should use the summary as page content for summary-only results", async () => {
  const retriever = new ExaRetriever<{ summary: true }>({
    client: {
      searchAndContents: async () => ({
        results: [
          {
            title: "title",
            url: "https://example.com",
            id: "very unique ID",
            summary: "A concise summary.",
          },
        ],
      }),
    } as unknown as Exa,
    searchArgs: { summary: true },
  });

  const documents = await retriever._getRelevantDocuments("query");

  expect(documents).toHaveLength(1);
  expect(documents[0].pageContent).toBe("A concise summary.");
  expect(documents[0].metadata.url).toBe("https://example.com");
});
