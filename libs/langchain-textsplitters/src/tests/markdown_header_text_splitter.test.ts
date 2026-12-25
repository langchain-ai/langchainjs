import { describe, expect, test } from "vitest";
import { Document } from "@langchain/core/documents";
import { MarkdownHeaderTextSplitter } from "../markdown_header_text_splitter.js";

const headers = [
  ["#", "Header 1"],
  ["##", "Header 2"],
] as const;

describe("MarkdownHeaderTextSplitter", () => {
  test("splits a document on headers and attaches the hierarchy", async () => {
    const markdownDocument =
      "# Foo\n\n" +
      "    ## Bar\n\n" +
      "Hi this is Jim\n\n" +
      "Hi this is Joe\n\n" +
      " ## Baz\n\n" +
      " Hi this is Molly";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "Hi this is Jim  \nHi this is Joe",
        metadata: { "Header 1": "Foo", "Header 2": "Bar" },
      }),
      new Document({
        pageContent: "Hi this is Molly",
        metadata: { "Header 1": "Foo", "Header 2": "Baz" },
      }),
    ]);
  });

  test("tracks three levels of headers and resets popped levels", async () => {
    const markdownDocument =
      "# Foo\n\n" +
      "    ## Bar\n\n" +
      "Hi this is Jim\n\n" +
      "Hi this is Joe\n\n" +
      " ### Boo \n\n" +
      " Hi this is Lance \n\n" +
      " ## Baz\n\n" +
      " Hi this is Molly";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: [
        ["#", "Header 1"],
        ["##", "Header 2"],
        ["###", "Header 3"],
      ],
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "Hi this is Jim  \nHi this is Joe",
        metadata: { "Header 1": "Foo", "Header 2": "Bar" },
      }),
      new Document({
        pageContent: "Hi this is Lance",
        metadata: { "Header 1": "Foo", "Header 2": "Bar", "Header 3": "Boo" },
      }),
      new Document({
        pageContent: "Hi this is Molly",
        metadata: { "Header 1": "Foo", "Header 2": "Baz" },
      }),
    ]);
  });

  test("preserves headers when stripHeaders is false", async () => {
    const markdownDocument =
      "# Foo\n\n" +
      "    ## Bat\n\n" +
      "Hi this is Jim\n\n" +
      "Hi Joe\n\n" +
      "## Baz\n\n" +
      "# Bar\n\n" +
      "This is Alice\n\n" +
      "This is Bob";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: [["#", "Header 1"]],
      stripHeaders: false,
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "# Foo  \n## Bat  \nHi this is Jim  \nHi Joe  \n## Baz",
        metadata: { "Header 1": "Foo" },
      }),
      new Document({
        pageContent: "# Bar  \nThis is Alice  \nThis is Bob",
        metadata: { "Header 1": "Bar" },
      }),
    ]);
  });

  test("ignores headers inside fenced code blocks", async () => {
    for (const fence of ["```", "~~~"]) {
      const markdownDocument = `# This is a Header\n\n${fence}\nfoo()\n# Not a header\nbar()\n${fence}`;
      const splitter = new MarkdownHeaderTextSplitter({
        headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
      });
      expect(await splitter.splitText(markdownDocument)).toEqual([
        new Document({
          pageContent: `${fence}\nfoo()\n# Not a header\nbar()\n${fence}`,
          metadata: { "Header 1": "This is a Header" },
        }),
      ]);
    }
  });

  test("keeps a mismatched inner fence as code inside the outer fence", async () => {
    const markdownDocument =
      "# This is a Header\n\n```\nfoo\n# Not a header\n~~~\n# Not a header\n```";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "```\nfoo\n# Not a header\n~~~\n# Not a header\n```",
        metadata: { "Header 1": "This is a Header" },
      }),
    ]);
  });

  test("strips invisible characters before matching headers", async () => {
    const markdownDocument = "\ufeff# Foo\n\nfoo()\n\ufeff## Bar\n\nbar()";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "foo()",
        metadata: { "Header 1": "Foo" },
      }),
      new Document({
        pageContent: "bar()",
        metadata: { "Header 1": "Foo", "Header 2": "Bar" },
      }),
    ]);
  });

  test("returns one document per line when returnEachLine is true", async () => {
    const markdownDocument = "# Foo\n\nfirst line\nsecond line\n## Bar\n\nbaz";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
      returnEachLine: true,
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "first line\nsecond line",
        metadata: { "Header 1": "Foo" },
      }),
      new Document({
        pageContent: "baz",
        metadata: { "Header 1": "Foo", "Header 2": "Bar" },
      }),
    ]);
  });

  test("supports custom header patterns with configured levels", async () => {
    const markdownDocument =
      "**Chapter 1**\n\n" +
      "This is the content for chapter 1.\n\n" +
      "***Section 1.1***\n\n" +
      "This is the content for section 1.1.\n\n" +
      "**Chapter 2**\n\n" +
      "This is the content for chapter 2.\n\n" +
      "***Section 2.1***\n\n" +
      "This is the content for section 2.1.\n";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: [
        ["**", "Bold Header"],
        ["***", "Bold Italic Header"],
      ],
      customHeaderPatterns: {
        "**": 1,
        "***": 2,
      },
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "This is the content for chapter 1.",
        metadata: { "Bold Header": "Chapter 1" },
      }),
      new Document({
        pageContent: "This is the content for section 1.1.",
        metadata: {
          "Bold Header": "Chapter 1",
          "Bold Italic Header": "Section 1.1",
        },
      }),
      new Document({
        pageContent: "This is the content for chapter 2.",
        metadata: { "Bold Header": "Chapter 2" },
      }),
      new Document({
        pageContent: "This is the content for section 2.1.",
        metadata: {
          "Bold Header": "Chapter 2",
          "Bold Italic Header": "Section 2.1",
        },
      }),
    ]);
  });

  test("mixes standard and custom headers on one level stack", async () => {
    const markdownDocument =
      "# Standard Header 1\n\n" +
      "Content under standard header.\n\n" +
      "**Custom Header 1**\n\n" +
      "Content under custom header.\n\n" +
      "## Standard Header 2\n\n" +
      "Content under standard header 2.\n\n" +
      "***Custom Header 2***\n\n" +
      "Content under custom header 2.\n";
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: [
        ["#", "Header 1"],
        ["##", "Header 2"],
        ["**", "Bold Header"],
        ["***", "Bold Italic Header"],
      ],
      customHeaderPatterns: {
        "**": 1,
        "***": 2,
      },
    });
    expect(await splitter.splitText(markdownDocument)).toEqual([
      new Document({
        pageContent: "Content under standard header.",
        metadata: { "Header 1": "Standard Header 1" },
      }),
      new Document({
        pageContent: "Content under custom header.",
        metadata: { "Bold Header": "Custom Header 1" },
      }),
      new Document({
        pageContent: "Content under standard header 2.",
        metadata: {
          "Bold Header": "Custom Header 1",
          "Header 2": "Standard Header 2",
        },
      }),
      new Document({
        pageContent: "Content under custom header 2.",
        metadata: {
          "Bold Header": "Custom Header 1",
          "Bold Italic Header": "Custom Header 2",
        },
      }),
    ]);
  });

  test("transformDocuments splits each input document and keeps its metadata", async () => {
    const splitter = new MarkdownHeaderTextSplitter({
      headersToSplitOn: headers.map(([separator, key]) => [separator, key]),
    });
    const result = await splitter.transformDocuments([
      new Document({
        pageContent: "# One\n\nfirst\n## Two\n\nsecond",
        metadata: { source: "doc.md" },
      }),
    ]);
    expect(result).toEqual([
      new Document({
        pageContent: "first",
        metadata: { source: "doc.md", "Header 1": "One" },
      }),
      new Document({
        pageContent: "second",
        metadata: {
          source: "doc.md",
          "Header 1": "One",
          "Header 2": "Two",
        },
      }),
    ]);
  });
});
