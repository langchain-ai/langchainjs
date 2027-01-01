import { describe, expect, it } from "vitest";
import { AIMessage, AIMessageChunk } from "../../ai.js";
import { ContentBlock } from "../../content/index.js";

describe("openaiTranslator", () => {
  describe("Chat Completions", () => {
    it("should translate string content and tool calls to v1 content blocks", () => {
      const message = new AIMessage({
        content: "Hello from OpenAI",
        tool_calls: [
          {
            id: "call_123",
            name: "get_weather",
            args: { location: "San Francisco" },
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Hello from OpenAI" },
        {
          type: "tool_call",
          id: "call_123",
          name: "get_weather",
          args: { location: "San Francisco" },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
      expect(message.content).not.toEqual(expected);

      const message2 = new AIMessage({
        content: message.contentBlocks,
        response_metadata: { output_version: "v1" },
      });
      expect(message2.contentBlocks).toEqual(expected);
      expect(message2.content).toEqual(expected);
    });

    it("should translate chat completions chunk with parsed tool call chunks", () => {
      const chunks = [
        new AIMessageChunk({
          content: [{ type: "text", text: "Looking ", index: 0 }],
          response_metadata: { model_provider: "openai" },
        }),
        new AIMessageChunk({
          content: [{ type: "text", text: "up.", index: 0 }],
          tool_call_chunks: [
            {
              type: "tool_call_chunk",
              id: "call_abc",
              name: "search",
              args: '{"query":"weather"}',
              index: 0,
            },
          ],
          response_metadata: { model_provider: "openai" },
        }),
      ];

      expect(chunks[0].contentBlocks).toEqual([
        { type: "text", text: "Looking ", index: 0 },
      ]);
      expect(chunks[1].contentBlocks).toEqual([
        { type: "text", text: "up.", index: 0 },
        {
          type: "tool_call",
          id: "call_abc",
          name: "search",
          args: { query: "weather" },
        },
      ]);

      const full = chunks[0].concat(chunks[1]);
      const expectedFull: Array<ContentBlock.Standard> = [
        { type: "text", text: "Looking up.", index: 0 },
        {
          type: "tool_call",
          id: "call_abc",
          name: "search",
          args: { query: "weather" },
        },
      ];
      expect(full.contentBlocks).toEqual(expectedFull);
    });

    it("should not include empty text block when content is empty string with tool calls", () => {
      // When OpenAI returns tool calls without text content, content is often ""
      const message = new AIMessage({
        content: "",
        tool_calls: [
          {
            id: "call_123",
            name: "get_value",
            args: { key: "a" },
          },
          {
            id: "call_456",
            name: "get_value",
            args: { key: "b" },
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      // Should NOT include empty text block, only tool calls
      const expected: Array<ContentBlock.Standard> = [
        {
          type: "tool_call",
          id: "call_123",
          name: "get_value",
          args: { key: "a" },
        },
        {
          type: "tool_call",
          id: "call_456",
          name: "get_value",
          args: { key: "b" },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    it("should not include empty text block in chunk when content is empty string", () => {
      const chunk = new AIMessageChunk({
        content: "",
        tool_call_chunks: [
          {
            type: "tool_call_chunk",
            id: "call_abc",
            name: "search",
            args: '{"query":"test"}',
            index: 0,
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      // Should NOT include empty text block, only tool call
      const expected: Array<ContentBlock.Standard> = [
        {
          type: "tool_call",
          id: "call_abc",
          name: "search",
          args: { query: "test" },
        },
      ];

      expect(chunk.contentBlocks).toEqual(expected);
    });
  });

  describe("Responses", () => {
    it("should translate responses message to v1 content blocks", () => {
      const message = new AIMessage({
        content: [
          {
            type: "text",
            text: "Here is a result.",
            annotations: [
              {
                type: "url_citation",
                url: "https://example.com",
                title: "Example",
                start_index: 0,
                end_index: 4,
              },
              {
                type: "file_citation",
                file_id: "file_123",
                filename: "doc.pdf",
                index: 10,
              },
            ],
          },
        ],
        tool_calls: [
          { id: "call_456", name: "summarize", args: { length: "short" } },
        ],
        additional_kwargs: {
          reasoning: { summary: [{ text: "Thinking..." }, { text: " Done." }] },
          tool_outputs: [
            {
              id: "call_456",
              type: "code_interpreter_call",
              code: "print('hello')",
              status: "completed",
              outputs: [{ type: "logs", logs: "hello" }],
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "reasoning", reasoning: "Thinking... Done." },
        {
          type: "text",
          text: "Here is a result.",
          annotations: [
            {
              type: "citation",
              url: "https://example.com",
              title: "Example",
              startIndex: 0,
              endIndex: 4,
            },
            {
              type: "citation",
              title: "doc.pdf",
              startIndex: 10,
              endIndex: 10,
              fileId: "file_123",
            },
          ],
        },
        {
          type: "tool_call",
          id: "call_456",
          name: "summarize",
          args: { length: "short" },
        },
        {
          type: "server_tool_call",
          name: "code_interpreter",
          id: "call_456",
          args: { code: "print('hello')" },
        },
        {
          type: "server_tool_call_result",
          name: "code_interpreter",
          toolCallId: "call_456",
          status: "success",
          output: {
            type: "code_interpreter_output",
            returnCode: 0,
            stderr: undefined,
            stdout: "hello",
          },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
      expect(message.content).not.toEqual(expected);

      const message2 = new AIMessage({
        content: message.contentBlocks,
        response_metadata: { output_version: "v1" },
      });
      expect(message2.contentBlocks).toEqual(expected);
      expect(message2.content).toEqual(expected);
    });

    it("should translate responses chunk and include tool_call when args parse", () => {
      const chunk1 = new AIMessageChunk({
        content: [{ type: "text", text: "Processing ", index: 0 }],
        tool_call_chunks: [
          {
            type: "tool_call_chunk",
            id: "call_1",
            name: "compute",
            args: '{"x":',
            index: 0,
          },
        ],
        response_metadata: { model_provider: "openai" },
      });
      const chunk2 = new AIMessageChunk({
        content: [{ type: "text", text: "now.", index: 0 }],
        tool_call_chunks: [
          { type: "tool_call_chunk", id: "call_1", args: "1}", index: 0 },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const full = chunk1.concat(chunk2);

      const expectedFull: Array<ContentBlock.Standard> = [
        { type: "text", text: "Processing now.", index: 0 },
        {
          type: "tool_call",
          id: "call_1",
          name: "compute",
          args: { x: 1 },
        },
      ];
      expect(full.contentBlocks).toEqual(expectedFull);
    });

    it("should translate image_generation_call to image content block", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Here is your image:" }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "image_generation_call",
              id: "ig_abc123",
              status: "completed",
              result: "base64ImageData",
              revised_prompt: "A beautiful sunset over the ocean",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Here is your image:" },
        {
          type: "image",
          mimeType: "image/png",
          data: "base64ImageData",
          id: "ig_abc123",
          metadata: {
            status: "completed",
          },
        },
        {
          type: "non_standard",
          value: {
            type: "image_generation_call",
            id: "ig_abc123",
            status: "completed",
            result: "base64ImageData",
            revised_prompt: "A beautiful sunset over the ocean",
          },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    it("should translate web_search_call without action data to server_tool_call with empty args and result", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Here is what I found:" }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "web_search_call",
              id: "ws_abc123",
              status: "completed",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Here is what I found:" },
        {
          type: "server_tool_call",
          name: "web_search",
          id: "ws_abc123",
          args: {},
        },
        {
          type: "server_tool_call_result",
          name: "web_search",
          toolCallId: "ws_abc123",
          status: "success",
          output: {},
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    it("should translate web_search_call with action data to server_tool_call with query args", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Here is what I found:" }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "web_search_call",
              id: "ws_abc456",
              status: "completed",
              action: {
                type: "search",
                query: "melbourne australia news today",
                sources: [{ type: "url", url: "https://example.com/news" }],
              },
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Here is what I found:" },
        {
          type: "server_tool_call",
          name: "web_search",
          id: "ws_abc456",
          args: { query: "melbourne australia news today" },
        },
        {
          type: "server_tool_call_result",
          name: "web_search",
          toolCallId: "ws_abc456",
          status: "success",
          output: {
            action: {
              type: "search",
              query: "melbourne australia news today",
              sources: [{ type: "url", url: "https://example.com/news" }],
            },
          },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    describe("web_search_call page actions", () => {
      const searchItem = {
        type: "web_search_call",
        id: "ws_search",
        status: "completed",
        action: {
          type: "search",
          query: "langchain release notes",
          sources: [{ type: "url", url: "https://example.com/releases" }],
        },
      };
      const openPageItem = {
        type: "web_search_call",
        id: "ws_open",
        status: "completed",
        action: { type: "open_page", url: "https://example.com/releases" },
      };
      const findItem = {
        type: "web_search_call",
        id: "ws_find",
        status: "completed",
        action: {
          type: "find",
          url: "https://example.com/releases",
          pattern: "v1.0",
        },
      };

      const callArgs = (blocks: Array<ContentBlock.Standard>) =>
        blocks
          .filter((block) => block.type === "server_tool_call")
          .map((block) => [block.id, block.args]);

      it("keeps the query of a search action", () => {
        const message = new AIMessage({
          content: [],
          additional_kwargs: { tool_outputs: [searchItem] },
          response_metadata: { model_provider: "openai" },
        });
        expect(callArgs(message.contentBlocks)).toEqual([
          ["ws_search", { query: "langchain release notes" }],
        ]);
      });

      it("includes the url of an open_page action", () => {
        const message = new AIMessage({
          content: [],
          additional_kwargs: { tool_outputs: [openPageItem] },
          response_metadata: { model_provider: "openai" },
        });
        expect(message.contentBlocks).toEqual([
          {
            type: "server_tool_call",
            name: "web_search",
            id: "ws_open",
            args: { url: "https://example.com/releases" },
          },
          {
            type: "server_tool_call_result",
            name: "web_search",
            toolCallId: "ws_open",
            status: "success",
            output: { action: openPageItem.action },
          },
        ]);
      });

      it("includes the url of a find action", () => {
        const message = new AIMessage({
          content: [],
          additional_kwargs: { tool_outputs: [findItem] },
          response_metadata: { model_provider: "openai" },
        });
        expect(callArgs(message.contentBlocks)).toEqual([
          ["ws_find", { url: "https://example.com/releases" }],
        ]);
      });

      it("includes the url when page actions are streamed as chunks", () => {
        // ChatOpenAI emits each finished output item as its own chunk
        const chunks = [searchItem, openPageItem, findItem].map(
          (item) =>
            new AIMessageChunk({
              content: [],
              additional_kwargs: { tool_outputs: [item] },
              response_metadata: { model_provider: "openai" },
            })
        );
        expect(
          callArgs(chunks.flatMap((chunk) => chunk.contentBlocks))
        ).toEqual([
          ["ws_search", { query: "langchain release notes" }],
          ["ws_open", { url: "https://example.com/releases" }],
          ["ws_find", { url: "https://example.com/releases" }],
        ]);
      });
    });

    it("should translate multiple web_search_call items to multiple server_tool_call blocks", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Search results:" }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "web_search_call",
              id: "ws_001",
              status: "completed",
            },
            {
              type: "web_search_call",
              id: "ws_002",
              status: "completed",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const serverToolCalls = blocks.filter(
        (b) => b.type === "server_tool_call"
      );
      const serverToolCallResults = blocks.filter(
        (b) => b.type === "server_tool_call_result"
      );

      expect(serverToolCalls).toHaveLength(2);
      expect(serverToolCallResults).toHaveLength(2);
      expect(serverToolCalls[0]).toMatchObject({
        id: "ws_001",
        name: "web_search",
      });
      expect(serverToolCalls[1]).toMatchObject({
        id: "ws_002",
        name: "web_search",
      });
    });

    it("should translate file_search_call to server_tool_call with queries and results", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Found these files:" }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "file_search_call",
              id: "fs_abc123",
              status: "completed",
              queries: ["quarterly report", "revenue 2025"],
              results: [
                {
                  file_id: "file_001",
                  filename: "report.pdf",
                  score: 0.95,
                  text: "Revenue grew 15% in Q3...",
                },
              ],
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Found these files:" },
        {
          type: "server_tool_call",
          name: "file_search",
          id: "fs_abc123",
          args: { queries: ["quarterly report", "revenue 2025"] },
        },
        {
          type: "server_tool_call_result",
          name: "file_search",
          toolCallId: "fs_abc123",
          status: "success",
          output: {
            results: [
              {
                file_id: "file_001",
                filename: "report.pdf",
                score: 0.95,
                text: "Revenue grew 15% in Q3...",
              },
            ],
          },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    it("should translate file_search_call without results to server_tool_call with empty output", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Searching..." }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "file_search_call",
              id: "fs_abc456",
              status: "completed",
              queries: ["test query"],
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const serverToolCall = blocks.find((b) => b.type === "server_tool_call");
      const serverToolCallResult = blocks.find(
        (b) => b.type === "server_tool_call_result"
      );

      expect(serverToolCall).toEqual({
        type: "server_tool_call",
        name: "file_search",
        id: "fs_abc456",
        args: { queries: ["test query"] },
      });
      expect(serverToolCallResult).toEqual({
        type: "server_tool_call_result",
        name: "file_search",
        toolCallId: "fs_abc456",
        status: "success",
        output: {},
      });
    });

    it("should translate web_search_call with failed status to error result", () => {
      const message = new AIMessage({
        content: [],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "web_search_call",
              id: "ws_fail",
              status: "failed",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const result = blocks.find((b) => b.type === "server_tool_call_result");

      expect(result).toEqual({
        type: "server_tool_call_result",
        name: "web_search",
        toolCallId: "ws_fail",
        status: "error",
        output: {},
      });
    });

    it("should not emit server_tool_call_result for in_progress web_search_call", () => {
      const message = new AIMessage({
        content: [],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "web_search_call",
              id: "ws_progress",
              status: "in_progress",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const serverToolCall = blocks.find((b) => b.type === "server_tool_call");
      const result = blocks.find((b) => b.type === "server_tool_call_result");

      expect(serverToolCall).toBeDefined();
      expect(result).toBeUndefined();
    });

    it("should not add image block when image_generation_call has no result", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Generating..." }],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "image_generation_call",
              id: "ig_abc123",
              status: "in_progress",
              result: null,
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const expected: Array<ContentBlock.Standard> = [
        { type: "text", text: "Generating..." },
        // Only non_standard block, no image block since result is null
        {
          type: "non_standard",
          value: {
            type: "image_generation_call",
            id: "ig_abc123",
            status: "in_progress",
            result: null,
          },
        },
      ];

      expect(message.contentBlocks).toEqual(expected);
    });

    it("should translate tool_search_call to server_tool_call", () => {
      const message = new AIMessage({
        content: [],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "tool_search_call",
              id: "ts_001",
              call_id: "call_abc",
              execution: "server",
              status: "completed",
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const serverToolCall = blocks.find(
        (b) => b.type === "server_tool_call"
      ) as ContentBlock.Tools.ServerToolCall;
      expect(serverToolCall).toBeDefined();
      expect(serverToolCall.name).toBe("tool_search");
      expect(serverToolCall.id).toBe("ts_001");
      expect(serverToolCall.extras).toEqual({
        execution: "server",
        status: "completed",
        call_id: "call_abc",
      });
    });

    it("should translate tool_search_output to server_tool_call_result", () => {
      const message = new AIMessage({
        content: [],
        additional_kwargs: {
          tool_outputs: [
            {
              type: "tool_search_output",
              id: "tso_001",
              call_id: "call_abc",
              execution: "server",
              status: "completed",
              tools: [
                {
                  type: "function",
                  name: "get_weather",
                  description: "Get weather",
                  parameters: { type: "object", properties: {} },
                  strict: null,
                },
              ],
            },
          ],
        },
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const result = blocks.find(
        (b) => b.type === "server_tool_call_result"
      ) as ContentBlock.Tools.ServerToolCallResult;
      expect(result).toBeDefined();
      expect(result.status).toBe("success");
      expect(result.toolCallId).toBe("tso_001");
      expect(result).toHaveProperty("name", "tool_search");
      expect(result.output).toEqual({
        tools: [
          {
            type: "function",
            name: "get_weather",
            description: "Get weather",
            parameters: { type: "object", properties: {} },
            strict: null,
          },
        ],
      });
      expect(result.extras).toEqual({
        name: "tool_search",
        execution: "server",
      });
    });

    it("should derive multiple, correctly-ordered reasoning blocks from response_metadata.output", () => {
      // additional_kwargs.reasoning (here, deliberately stale) holds only
      // one item, so multi-item turns must derive from response.output.
      const message = new AIMessage({
        content: [],
        tool_calls: [
          { id: "call_1", name: "add", args: { a: 1, b: 2 } },
          { id: "call_2", name: "multiply", args: { a: 3, b: 4 } },
        ],
        additional_kwargs: {
          reasoning: {
            type: "reasoning",
            id: "rs_stale",
            summary: [{ type: "summary_text", text: "stale" }],
          },
        },
        response_metadata: {
          model_provider: "openai",
          output: [
            {
              type: "reasoning",
              id: "rs_first",
              summary: [{ type: "summary_text", text: "First" }],
              encrypted_content: "enc_1",
            },
            {
              type: "function_call",
              call_id: "call_1",
              name: "add",
              arguments: '{"a":1,"b":2}',
            },
            {
              type: "reasoning",
              id: "rs_second",
              summary: [{ type: "summary_text", text: "Second" }],
              encrypted_content: "enc_2",
            },
            {
              type: "function_call",
              call_id: "call_2",
              name: "multiply",
              arguments: '{"a":3,"b":4}',
            },
          ],
        },
      });

      const relevant = message.contentBlocks.filter(
        (b) => b.type === "reasoning" || b.type === "tool_call"
      );
      expect(relevant).toEqual([
        {
          type: "reasoning",
          reasoning: "First",
          id: "rs_first",
          encrypted_content: "enc_1",
        },
        { type: "tool_call", id: "call_1", name: "add", args: { a: 1, b: 2 } },
        {
          type: "reasoning",
          reasoning: "Second",
          id: "rs_second",
          encrypted_content: "enc_2",
        },
        {
          type: "tool_call",
          id: "call_2",
          name: "multiply",
          args: { a: 3, b: 4 },
        },
      ]);
    });

    it("should fall back to additional_kwargs.reasoning when response_metadata.output is absent", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Done." }],
        additional_kwargs: {
          reasoning: {
            type: "reasoning",
            id: "rs_only",
            summary: [{ type: "summary_text", text: "Thinking..." }],
          },
        },
        response_metadata: { model_provider: "openai" },
      });

      const reasoningBlocks = message.contentBlocks.filter(
        (b) => b.type === "reasoning"
      );
      expect(reasoningBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "Thinking...",
          id: "rs_only",
        },
      ]);
    });

    it("should translate responses/v1 reasoning blocks stored inside message.content", () => {
      const message = new AIMessage({
        content: [
          {
            type: "reasoning",
            id: "rs_content_1",
            summary: [
              {
                type: "summary_text",
                text: "**Planning**\n\nInspect the translator.",
              },
            ],
            encrypted_content: "enc_1",
          },
          { type: "text", text: "Done." },
        ],
        response_metadata: { model_provider: "openai" },
      });

      expect(message.contentBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "**Planning**\n\nInspect the translator.",
          id: "rs_content_1",
          encrypted_content: "enc_1",
        },
        { type: "text", text: "Done." },
      ]);
    });

    it("should translate streaming responses/v1 reasoning chunks inside message.content", () => {
      const chunk1 = new AIMessageChunk({
        content: [
          {
            type: "reasoning",
            id: "rs_stream",
            index: 0,
            summary: [{ index: 0, type: "summary_text", text: "Checking " }],
          },
        ],
        response_metadata: { model_provider: "openai" },
      });
      const chunk2 = new AIMessageChunk({
        content: [
          {
            type: "reasoning",
            index: 0,
            summary: [{ index: 0, type: "summary_text", text: "tests." }],
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const full = chunk1.concat(chunk2);

      expect(full.contentBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "Checking tests.",
          id: "rs_stream",
        },
      ]);
    });

    it("should not duplicate reasoning when response_metadata.output and content both carry it", () => {
      const message = new AIMessage({
        content: [
          {
            type: "reasoning",
            id: "rs_dup",
            summary: [{ type: "summary_text", text: "Thinking..." }],
          },
          { type: "text", text: "Done." },
        ],
        response_metadata: {
          model_provider: "openai",
          output: [
            {
              type: "reasoning",
              id: "rs_dup",
              summary: [{ type: "summary_text", text: "Thinking..." }],
            },
            {
              type: "message",
              id: "msg_1",
              content: [{ type: "output_text", text: "Done." }],
            },
          ],
        },
      });

      const reasoningBlocks = message.contentBlocks.filter(
        (b) => b.type === "reasoning"
      );
      expect(reasoningBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "Thinking...",
          id: "rs_dup",
        },
      ]);
    });

    it("should preserve interleaved reasoning and tool_call order from message.content when response_metadata.output is absent", () => {
      const message = new AIMessage({
        content: [
          {
            type: "reasoning",
            id: "rs_1",
            summary: [{ type: "summary_text", text: "First step" }],
            encrypted_content: "enc_1",
          },
          {
            type: "function_call",
            call_id: "call_1",
            name: "add",
            arguments: '{"a":1,"b":2}',
          },
          {
            type: "reasoning",
            id: "rs_2",
            summary: [{ type: "summary_text", text: "Second step" }],
            encrypted_content: "enc_2",
          },
          {
            type: "function_call",
            call_id: "call_2",
            name: "multiply",
            arguments: '{"a":3,"b":4}',
          },
        ],
        tool_calls: [
          { id: "call_1", name: "add", args: { a: 1, b: 2 } },
          { id: "call_2", name: "multiply", args: { a: 3, b: 4 } },
        ],
        response_metadata: { model_provider: "openai" },
      });

      expect(message.contentBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "First step",
          id: "rs_1",
          encrypted_content: "enc_1",
        },
        { type: "tool_call", id: "call_1", name: "add", args: { a: 1, b: 2 } },
        {
          type: "reasoning",
          reasoning: "Second step",
          id: "rs_2",
          encrypted_content: "enc_2",
        },
        {
          type: "tool_call",
          id: "call_2",
          name: "multiply",
          args: { a: 3, b: 4 },
        },
      ]);
    });

    it("should keep additional_kwargs.reasoning before content tool calls when response_metadata.output is absent", () => {
      const message = new AIMessage({
        content: [
          {
            type: "function_call",
            call_id: "call_1",
            name: "add",
            arguments: '{"a":1,"b":2}',
          },
        ],
        tool_calls: [{ id: "call_1", name: "add", args: { a: 1, b: 2 } }],
        additional_kwargs: {
          reasoning: {
            type: "reasoning",
            id: "rs_fallback",
            summary: [{ type: "summary_text", text: "Thinking..." }],
          },
        },
        response_metadata: { model_provider: "openai" },
      });

      expect(message.contentBlocks).toEqual([
        {
          type: "reasoning",
          reasoning: "Thinking...",
          id: "rs_fallback",
        },
        { type: "tool_call", id: "call_1", name: "add", args: { a: 1, b: 2 } },
      ]);
    });

    it("should position custom_tool_call and computer_call correctly relative to reasoning", () => {
      const message = new AIMessage({
        content: [],
        tool_calls: [
          {
            id: "call_1",
            name: "computer_use",
            args: { action: { type: "click" } },
          },
          { id: "call_2", name: "my_tool", args: { input: "do it" } },
        ],
        response_metadata: {
          model_provider: "openai",
          output: [
            {
              type: "reasoning",
              id: "rs_first",
              summary: [{ type: "summary_text", text: "First" }],
              encrypted_content: "enc_1",
            },
            {
              type: "computer_call",
              id: "cc_1",
              call_id: "call_1",
              action: { type: "click" },
            },
            {
              type: "reasoning",
              id: "rs_second",
              summary: [{ type: "summary_text", text: "Second" }],
              encrypted_content: "enc_2",
            },
            {
              type: "custom_tool_call",
              id: "ctc_1",
              call_id: "call_2",
              name: "my_tool",
              input: "do it",
            },
          ],
        },
      });

      const relevant = message.contentBlocks.filter(
        (b) => b.type === "reasoning" || b.type === "tool_call"
      );
      expect(relevant.map((b) => ("id" in b ? b.id : undefined))).toEqual([
        "rs_first",
        "call_1",
        "rs_second",
        "call_2",
      ]);
    });

    it("should position a single text block correctly when it appears before a tool call", () => {
      const message = new AIMessage({
        content: [{ type: "text", text: "Let me check that.", phase: "1" }],
        tool_calls: [{ id: "call_1", name: "add", args: { a: 1, b: 2 } }],
        response_metadata: {
          model_provider: "openai",
          output: [
            {
              type: "message",
              id: "msg_1",
              content: [{ type: "output_text", text: "Let me check that." }],
              phase: "1",
            },
            {
              type: "function_call",
              call_id: "call_1",
              name: "add",
              arguments: '{"a":1,"b":2}',
            },
          ],
        },
      });

      const relevant = message.contentBlocks.filter(
        (b) => b.type === "text" || b.type === "tool_call"
      );
      expect(relevant.map((b) => b.type)).toEqual(["text", "tool_call"]);
    });

    it("should not collide positions for different item types that share an id", () => {
      const message = new AIMessage({
        content: [],
        additional_kwargs: {
          tool_outputs: [
            { type: "web_search_call", id: "shared_id", status: "completed" },
            {
              type: "file_search_call",
              id: "shared_id",
              status: "completed",
              queries: [],
            },
          ],
        },
        response_metadata: {
          model_provider: "openai",
          output: [
            { type: "web_search_call", id: "shared_id", status: "completed" },
            {
              type: "file_search_call",
              id: "shared_id",
              status: "completed",
              queries: [],
            },
          ],
        },
      });

      const serverToolCalls = message.contentBlocks.filter(
        (b) => b.type === "server_tool_call"
      ) as Array<{ name?: string }>;
      expect(serverToolCalls.map((b) => b.name)).toEqual([
        "web_search",
        "file_search",
      ]);
    });
  });

  describe("phase parameter support", () => {
    it("should move phase into extras on text content blocks in standard content", () => {
      const message = new AIMessage({
        content: [
          {
            type: "text",
            text: "Let me check that for you.",
            annotations: [],
            phase: "commentary",
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const textBlock = blocks.find(
        (b) => b.type === "text"
      ) as ContentBlock.Text;
      expect(textBlock).toBeDefined();
      expect(textBlock.text).toBe("Let me check that for you.");
      expect(textBlock.extras).toEqual({ phase: "commentary" });
      // phase should not remain at top level in standard content
      expect(textBlock.phase).toBeUndefined();
    });

    it("should move phase 'final_answer' into extras on text content blocks", () => {
      const message = new AIMessage({
        content: [
          {
            type: "text",
            text: "The weather is sunny.",
            annotations: [],
            phase: "final_answer",
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const textBlock = blocks.find(
        (b) => b.type === "text"
      ) as ContentBlock.Text;
      expect(textBlock).toBeDefined();
      expect(textBlock.extras).toEqual({ phase: "final_answer" });
    });

    it("should not have extras when phase not present", () => {
      const message = new AIMessage({
        content: [
          {
            type: "text",
            text: "Hello!",
            annotations: [],
          },
        ],
        response_metadata: { model_provider: "openai" },
      });

      const blocks = message.contentBlocks;
      const textBlock = blocks.find(
        (b) => b.type === "text"
      ) as ContentBlock.Text;
      expect(textBlock).toBeDefined();
      expect(textBlock.extras).toBeUndefined();
    });
  });
});
