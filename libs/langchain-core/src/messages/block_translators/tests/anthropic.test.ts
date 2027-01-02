import { describe, expect, it } from "vitest";
import { AIMessage, AIMessageChunk } from "../../ai.js";
import { ContentBlock } from "../../content/index.js";
import { HumanMessage } from "../../human.js";

describe("anthropicTranslator", () => {
  it("should translate anthropic message to standard content blocks", () => {
    const message = new AIMessage({
      content: [
        {
          type: "thinking",
          thinking: "foo",
          signature: "foo_signature",
        },
        {
          type: "text",
          text: "Let's call a tool.",
        },
        {
          type: "tool_use",
          id: "abc_123",
          name: "get_weather",
          input: {
            location: "San Francisco",
          },
        },
        {
          type: "text",
          text: "It's sunny.",
          citations: [
            {
              type: "search_result_location",
              cited_text: "The weather is sunny.",
              source: "source_123",
              title: "Document Title",
              search_result_index: 1,
              start_block_index: 0,
              end_block_index: 2,
            },
            {
              bar: "baz",
            },
          ],
        },
        {
          type: "server_tool_use",
          name: "web_search",
          input: {
            query: "web search query",
          },
          id: "srvtoolu_abc123",
        },
        {
          type: "web_search_tool_result",
          tool_use_id: "srvtoolu_abc123",
          content: [
            {
              type: "web_search_result",
              title: "Page Title 1",
              url: "<page url 1>",
              page_age: "January 1, 2025",
              encrypted_content: "<encrypted content 1>",
            },
            {
              type: "web_search_result",
              title: "Page Title 2",
              url: "<page url 2>",
              page_age: "January 2, 2025",
              encrypted_content: "<encrypted content 2>",
            },
          ],
        },
        {
          type: "server_tool_use",
          id: "srvtoolu_def456",
          name: "code_execution",
          input: {
            code: "import numpy as np...",
          },
        },
        {
          type: "code_execution_tool_result",
          tool_use_id: "srvtoolu_def456",
          content: {
            type: "code_execution_result",
            stdout: "Mean: 5.5\nStandard deviation...",
            stderr: "",
          },
        },
        // {
        //   type: "something_else",
        //   foo: "bar",
        // },
      ],
      response_metadata: {
        model_provider: "anthropic",
      },
    });

    const expectedContent: Array<ContentBlock.Standard> = [
      {
        type: "reasoning",
        reasoning: "foo",
        signature: "foo_signature",
      },
      {
        type: "text",
        text: "Let's call a tool.",
      },
      {
        type: "tool_call",
        id: "abc_123",
        name: "get_weather",
        args: {
          location: "San Francisco",
        },
      },
      {
        type: "text",
        text: "It's sunny.",
        annotations: [
          {
            type: "citation",
            title: "Document Title",
            citedText: "The weather is sunny.",
            source: "search",
            search_result_index: 1,
            startIndex: 0,
            endIndex: 2,
            url: "source_123",
          },
        ],
      },
      {
        type: "server_tool_call",
        name: "web_search",
        id: "srvtoolu_abc123",
        args: { query: "web search query" },
      },
      {
        type: "server_tool_call_result",
        name: "web_search",
        toolCallId: "srvtoolu_abc123",
        status: "success",
        output: {
          urls: ["<page url 1>", "<page url 2>"],
        },
      },
      {
        type: "server_tool_call",
        name: "code_execution",
        id: "srvtoolu_def456",
        args: { code: "import numpy as np..." },
      },
      {
        type: "server_tool_call_result",
        name: "code_execution",
        toolCallId: "srvtoolu_def456",
        status: "success",
        output: {
          type: "code_execution_result",
          stdout: "Mean: 5.5\nStandard deviation...",
          stderr: "",
        },
      },
      // {
      //   type: "something_else",
      //   foo: "bar",
      // },
    ];

    expect(message.contentBlocks).toEqual(expectedContent);
    // no mutation should be made to the original message
    expect(message.content).not.toEqual(expectedContent);

    // when output_version is v1, content should equal standard output
    const message2 = new AIMessage({
      content: message.contentBlocks,
      response_metadata: {
        output_version: "v1",
      },
    });
    expect(message2.contentBlocks).toEqual(expectedContent);
    expect(message2.content).toEqual(expectedContent);
  });

  it.skip("should translate anthropic message chunk to standard content blocks", () => {
    const chunks = [
      new AIMessageChunk({
        content: [
          {
            type: "text",
            text: "Looking ",
            index: 0,
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "text",
            text: "now.",
            index: 0,
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "tool_use",
            name: "get_weather",
            input: {},
            id: "toolu_abc123",
            index: 1,
          },
        ],
        tool_call_chunks: [
          {
            type: "tool_call_chunk",
            name: "get_weather",
            args: "",
            id: "toolu_abc123",
            index: 1,
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "input_json_delta",
            partial_json: "",
            index: 1,
          },
        ],
        tool_call_chunks: [
          {
            args: "",
            index: 1,
            type: "tool_call_chunk",
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "input_json_delta",
            partial_json: '{"loca',
            index: 1,
          },
        ],
        tool_call_chunks: [
          {
            args: '{"loca',
            index: 1,
            type: "tool_call_chunk",
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "input_json_delta",
            partial_json: 'tion": "San ',
            index: 1,
          },
        ],
        tool_call_chunks: [
          {
            args: 'tion": "San ',
            index: 1,
            type: "tool_call_chunk",
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
      new AIMessageChunk({
        content: [
          {
            type: "input_json_delta",
            partial_json: 'Francisco"}',
            index: 1,
          },
        ],
        tool_call_chunks: [
          {
            type: "tool_call_chunk",
            args: 'Francisco"}',
            index: 1,
          },
        ],
        response_metadata: { model_provider: "anthropic" },
      }),
    ];
    const expectedChunkContents: Array<ContentBlock.Standard> = [
      {
        type: "text",
        text: "Looking ",
        index: 0,
      },
      {
        type: "text",
        text: "now.",
        index: 0,
      },
      {
        type: "tool_call_chunk",
        id: "toolu_abc123",
        name: "get_weather",
        args: "",
        index: 1,
      },
      {
        type: "tool_call_chunk",
        args: "",
        index: 1,
      },
      {
        type: "tool_call_chunk",
        args: '{"loca',
        index: 1,
      },
      {
        type: "tool_call_chunk",
        args: 'tion": "San ',
        index: 1,
      },
      {
        type: "tool_call_chunk",
        args: 'Francisco"}',
        index: 1,
      },
    ];
    const chunkPairs = chunks.map((chunk, i) => [
      chunk,
      expectedChunkContents[i],
    ]);
    for (const [chunk, expectedChunk] of chunkPairs) {
      expect(chunk.contentBlocks).toEqual([expectedChunk]);
    }

    let full: AIMessageChunk | undefined;
    for (const chunk of chunks) {
      if (!full) full = chunk;
      else full = full.concat(chunk);
    }

    const expectedContent = [
      {
        type: "text",
        text: "Looking now.",
        index: 0,
      },
      {
        type: "tool_use",
        name: "get_weather",
        partial_json: '{"location": "San Francisco"}',
        input: {},
        id: "toolu_abc123",
        index: 1,
      },
    ];
    expect(full?.contentBlocks).toEqual(expectedContent);

    const expectedContentBlocks = [
      {
        type: "text",
        text: "Looking now.",
        index: 0,
      },
      {
        type: "tool_call_chunk",
        name: "get_weather",
        args: '{"location": "San Francisco"}',
        id: "toolu_abc123",
        index: 1,
      },
    ];
    expect(full?.contentBlocks).toEqual(expectedContentBlocks);
  });

  it("should keep anthropic document citations when document_title is null", () => {
    const citations = [
      {
        type: "char_location",
        document_title: null,
        document_index: 0,
        start_char_index: 0,
        end_char_index: 7,
        cited_text: "excerpt",
      },
      {
        type: "page_location",
        document_title: null,
        document_index: 1,
        start_page_number: 2,
        end_page_number: 3,
        cited_text: "page excerpt",
      },
      {
        type: "content_block_location",
        document_title: null,
        document_index: 2,
        start_block_index: 0,
        end_block_index: 1,
        cited_text: "block excerpt",
      },
      {
        type: "char_location",
        document_title: "Document",
        document_index: 3,
        start_char_index: 8,
        end_char_index: 16,
        cited_text: "titled",
      },
    ];
    const expectedAnnotations = [
      {
        type: "citation",
        source: "char",
        document_index: 0,
        startIndex: 0,
        endIndex: 7,
        citedText: "excerpt",
      },
      {
        type: "citation",
        source: "page",
        document_index: 1,
        startIndex: 2,
        endIndex: 3,
        citedText: "page excerpt",
      },
      {
        type: "citation",
        source: "block",
        document_index: 2,
        startIndex: 0,
        endIndex: 1,
        citedText: "block excerpt",
      },
      {
        type: "citation",
        source: "char",
        document_index: 3,
        title: "Document",
        startIndex: 8,
        endIndex: 16,
        citedText: "titled",
      },
    ];
    const response_metadata = { model_provider: "anthropic" };
    const message = new AIMessage({
      content: [{ type: "text", text: "Answer", citations }],
      response_metadata,
    });
    const chunk = new AIMessageChunk({
      content: [{ type: "text", text: "Answer", index: 0 }],
      response_metadata,
    }).concat(
      new AIMessageChunk({
        content: [{ type: "text", index: 0, citations }],
        response_metadata,
      })
    );

    expect(message.contentBlocks).toEqual([
      {
        type: "text",
        text: "Answer",
        annotations: expectedAnnotations,
      },
    ]);
    expect(chunk.contentBlocks).toEqual([
      {
        type: "text",
        text: "Answer",
        index: 0,
        annotations: expectedAnnotations,
      },
    ]);
  });

  it("should translate anthropic input to standard content blocks", () => {
    const message = new HumanMessage({
      content: [
        { type: "text", text: "foo" },
        {
          type: "document",
          source: {
            type: "base64",
            data: "<base64 data>",
            media_type: "application/pdf",
          },
        },
        {
          type: "document",
          source: {
            type: "url",
            url: "https://example.com",
          },
        },
        // {
        //   type: "document",
        //   source: {
        //     type: "content",
        //     content: [
        //       { type: "text", text: "The grass is green" },
        //       { type: "text", text: "The sky is blue" },
        //     ],
        //   },
        //   citations: { enabled: true },
        // },
        // {
        //   type: "document",
        //   source: {
        //     type: "text",
        //     data: "<plain text data>",
        //     media_type: "text/plain",
        //   },
        // },
        {
          type: "image",
          source: {
            type: "base64",
            data: "<base64 image data>",
            media_type: "image/jpeg",
          },
        },
        {
          type: "image",
          source: {
            type: "url",
            url: "<image url>",
          },
        },
        {
          type: "image",
          source: {
            type: "file",
            file_id: "<image file id>",
          },
        },
        {
          type: "document",
          source: {
            type: "file",
            file_id: "<pdf file id>",
          },
        },
      ],
    });

    const expectedContent: Array<ContentBlock.Standard> = [
      {
        type: "text",
        text: "foo",
      },
      {
        type: "file",
        data: "<base64 data>",
        mimeType: "application/pdf",
      },
      {
        type: "file",
        url: "https://example.com",
      },
      // {
      //   type: "file",
      //   mimeType: "application/octet-stream",
      //   data: JSON.stringify({
      //     type: "content",
      //     content: [
      //       { type: "text", text: "The grass is green" },
      //       { type: "text", text: "The sky is blue" },
      //     ],
      //   }),
      // },
      // {
      //   type: "file",
      //   mimeType: "text/plain",
      //   data: "<plain text data>",
      // },
      {
        type: "image",
        data: "<base64 image data>",
        mimeType: "image/jpeg",
      },
      {
        type: "image",
        url: "<image url>",
      },
      {
        type: "image",
        fileId: "<image file id>",
      },
      {
        type: "file",
        fileId: "<pdf file id>",
      },
    ];

    expect(message.contentBlocks).toEqual(expectedContent);
    expect(message.content).not.toEqual(expectedContent);

    const message2 = new HumanMessage({
      content: message.contentBlocks,
      response_metadata: {
        output_version: "v1",
      },
    });
    expect(message2.contentBlocks).toEqual(expectedContent);
    expect(message2.content).toEqual(expectedContent);
  });

  it("should translate failed server tool results to error results", () => {
    const message = new AIMessage({
      content: [
        {
          type: "server_tool_use",
          id: "srvtoolu_search",
          name: "web_search",
          input: { query: "latest news" },
        },
        {
          type: "web_search_tool_result",
          tool_use_id: "srvtoolu_search",
          content: {
            type: "web_search_tool_result_error",
            error_code: "max_uses_exceeded",
          },
        },
        {
          type: "server_tool_use",
          id: "srvtoolu_code",
          name: "code_execution",
          input: { code: "print(1)" },
        },
        {
          type: "code_execution_tool_result",
          tool_use_id: "srvtoolu_code",
          content: {
            type: "code_execution_tool_result_error",
            error_code: "unavailable",
          },
        },
        {
          type: "mcp_tool_use",
          id: "mcptoolu_1",
          name: "echo",
          server_name: "example",
          input: { text: "hi" },
        },
        {
          type: "mcp_tool_result",
          tool_use_id: "mcptoolu_1",
          is_error: true,
          content: [{ type: "text", text: "Tool failed" }],
        },
      ],
      response_metadata: { model_provider: "anthropic" },
    });

    expect(
      message.contentBlocks.filter((b) => b.type === "server_tool_call_result")
    ).toEqual([
      {
        type: "server_tool_call_result",
        name: "web_search",
        toolCallId: "srvtoolu_search",
        status: "error",
        output: {
          type: "web_search_tool_result_error",
          error_code: "max_uses_exceeded",
        },
      },
      {
        type: "server_tool_call_result",
        name: "code_execution",
        toolCallId: "srvtoolu_code",
        status: "error",
        output: {
          type: "code_execution_tool_result_error",
          error_code: "unavailable",
        },
      },
      {
        type: "server_tool_call_result",
        name: "mcp_tool_use",
        toolCallId: "mcptoolu_1",
        status: "error",
        output: [{ type: "text", text: "Tool failed" }],
      },
    ]);
  });

  it("should translate a streamed failed web search result chunk", () => {
    const chunk = new AIMessageChunk({
      content: [
        {
          index: 1,
          type: "web_search_tool_result",
          tool_use_id: "srvtoolu_search",
          content: {
            type: "web_search_tool_result_error",
            error_code: "too_many_requests",
          },
        },
      ],
      response_metadata: { model_provider: "anthropic" },
    });

    expect(chunk.contentBlocks).toEqual([
      {
        type: "server_tool_call_result",
        name: "web_search",
        toolCallId: "srvtoolu_search",
        status: "error",
        output: {
          type: "web_search_tool_result_error",
          error_code: "too_many_requests",
        },
      },
    ]);
  });

  it("should translate web fetch calls and results", () => {
    const fetchResult = {
      type: "web_fetch_tool_result",
      tool_use_id: "srvtoolu_fetch",
      content: {
        type: "web_fetch_result",
        url: "https://example.com/article",
        retrieved_at: "2025-08-25T10:30:00Z",
        content: {
          type: "document",
          source: {
            type: "text",
            media_type: "text/plain",
            data: "Full text content of the article...",
          },
          title: "Article Title",
          citations: { enabled: true },
        },
      },
    };
    const message = new AIMessage({
      content: [
        {
          type: "server_tool_use",
          id: "srvtoolu_fetch",
          name: "web_fetch",
          input: { url: "https://example.com/article" },
        },
        fetchResult,
        {
          type: "server_tool_use",
          id: "srvtoolu_fetch_2",
          name: "web_fetch",
          input: { url: "https://example.com/private" },
        },
        {
          type: "web_fetch_tool_result",
          tool_use_id: "srvtoolu_fetch_2",
          content: {
            type: "web_fetch_tool_result_error",
            error_code: "url_not_accessible",
          },
        },
      ],
      response_metadata: { model_provider: "anthropic" },
    });

    expect(message.contentBlocks).toEqual([
      {
        type: "server_tool_call",
        id: "srvtoolu_fetch",
        name: "web_fetch",
        args: { url: "https://example.com/article" },
      },
      {
        type: "server_tool_call_result",
        name: "web_fetch",
        toolCallId: "srvtoolu_fetch",
        status: "success",
        output: fetchResult.content,
      },
      {
        type: "server_tool_call",
        id: "srvtoolu_fetch_2",
        name: "web_fetch",
        args: { url: "https://example.com/private" },
      },
      {
        type: "server_tool_call_result",
        name: "web_fetch",
        toolCallId: "srvtoolu_fetch_2",
        status: "error",
        output: {
          type: "web_fetch_tool_result_error",
          error_code: "url_not_accessible",
        },
      },
    ]);
  });

  it("should read the web fetch url from streamed input json deltas", () => {
    const start = new AIMessageChunk({
      content: [
        {
          index: 0,
          type: "server_tool_use",
          id: "srvtoolu_fetch",
          name: "web_fetch",
          input: "",
        },
      ],
      response_metadata: { model_provider: "anthropic" },
    });
    const delta = (partialJson: string) =>
      new AIMessageChunk({
        content: [{ index: 0, type: "input_json_delta", input: partialJson }],
        response_metadata: { model_provider: "anthropic" },
      });
    const chunk = start
      .concat(delta('{"url": "https://exa'))
      .concat(delta('mple.com/article"}'));

    expect(chunk.contentBlocks).toEqual([
      {
        type: "server_tool_call",
        id: "srvtoolu_fetch",
        name: "web_fetch",
        args: { url: "https://example.com/article" },
      },
    ]);
  });
});
