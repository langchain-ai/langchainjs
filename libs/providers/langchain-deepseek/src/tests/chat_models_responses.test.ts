/* oxlint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, test } from "vitest";
import {
  AIMessageChunk,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { ChatDeepSeek } from "../chat_models.js";

function sseResponse(events: Array<{ event?: string; data: unknown }>) {
  return new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const item of events) {
          const prefix = item.event ? `event: ${item.event}\n` : "";
          const payload =
            typeof item.data === "string"
              ? item.data
              : JSON.stringify(item.data);
          controller.enqueue(encoder.encode(`${prefix}data: ${payload}\n\n`));
        }
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } }
  );
}

describe("ChatDeepSeek Responses API & multimodal tool results", () => {
  test("streams response.reasoning_text.delta and replays reasoning + tool_result images with useResponsesApi: true", async () => {
    const capturedRequests: Array<{ url: string; body: Record<string, any> }> =
      [];

    const mockFetch = async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = typeof input === "string" ? input : input.toString();
      capturedRequests.push({
        url,
        body: JSON.parse(String(init?.body ?? "{}")),
      });

      if (capturedRequests.length === 1) {
        return sseResponse([
          {
            event: "response.created",
            data: {
              type: "response.created",
              response: { id: "resp_1", model: "deepseek-flash" },
            },
          },
          {
            event: "response.output_item.added",
            data: {
              type: "response.output_item.added",
              output_index: 0,
              item: { id: "rs_1", type: "reasoning", summary: [] },
            },
          },
          {
            event: "response.reasoning_text.delta",
            data: {
              type: "response.reasoning_text.delta",
              output_index: 0,
              content_index: 0,
              item_id: "rs_1",
              sequence_number: 1,
              delta: "Need to inspect preview.png.",
            },
          },
          {
            event: "response.output_item.added",
            data: {
              type: "response.output_item.added",
              output_index: 1,
              item: {
                id: "fc_1",
                type: "function_call",
                call_id: "call_read_1",
                name: "read_file",
                arguments: "",
              },
            },
          },
          {
            event: "response.function_call_arguments.delta",
            data: {
              type: "response.function_call_arguments.delta",
              output_index: 1,
              delta: '{"path":"preview.png"}',
            },
          },
          {
            event: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              output_index: 1,
              item: {
                id: "fc_1",
                type: "function_call",
                call_id: "call_read_1",
                name: "read_file",
                arguments: '{"path":"preview.png"}',
              },
            },
          },
          {
            event: "response.completed",
            data: {
              type: "response.completed",
              response: {
                id: "resp_1",
                object: "response",
                created_at: 0,
                status: "completed",
                model: "deepseek-flash",
                output: [
                  {
                    id: "rs_1",
                    type: "reasoning",
                    summary: [],
                    content: [
                      {
                        type: "reasoning_text",
                        text: "Need to inspect preview.png.",
                      },
                    ],
                  },
                  {
                    id: "fc_1",
                    type: "function_call",
                    call_id: "call_read_1",
                    name: "read_file",
                    arguments: '{"path":"preview.png"}',
                  },
                ],
                usage: {
                  input_tokens: 15,
                  output_tokens: 12,
                  total_tokens: 27,
                },
              },
            },
          },
        ]);
      }

      return sseResponse([
        {
          event: "response.created",
          data: {
            type: "response.created",
            response: { id: "resp_2", model: "deepseek-flash" },
          },
        },
        {
          event: "response.output_text.delta",
          data: {
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: "The rendered cube looks sharp.",
          },
        },
        {
          event: "response.completed",
          data: {
            type: "response.completed",
            response: {
              id: "resp_2",
              object: "response",
              created_at: 0,
              status: "completed",
              model: "deepseek-flash",
              output: [
                {
                  id: "msg_2",
                  type: "message",
                  role: "assistant",
                  content: [
                    {
                      type: "output_text",
                      text: "The rendered cube looks sharp.",
                      annotations: [],
                    },
                  ],
                },
              ],
            },
          },
        },
      ]);
    };

    const model = new ChatDeepSeek({
      model: "deepseek-flash",
      apiKey: "test",
      useResponsesApi: true,
      configuration: { fetch: mockFetch as any },
    });

    const turn1Msg = await model.streamEvents([
      new HumanMessage("Check render"),
    ]);
    expect(turn1Msg.response_metadata.model_provider).toBe("deepseek");
    expect(turn1Msg.tool_calls).toHaveLength(1);

    const toolImageMsg = new ToolMessage({
      tool_call_id: "call_read_1",
      name: "read_file",
      content: [
        {
          type: "image",
          mimeType: "image/png",
          data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      ],
    });

    const turn2Msg = await model.streamEvents([
      new HumanMessage("Check render"),
      turn1Msg,
      toolImageMsg,
    ]);
    expect(turn2Msg.text).toBe("The rendered cube looks sharp.");
    expect(capturedRequests[0].url).toContain("/responses");
    expect(capturedRequests[1].url).toContain("/responses");

    const turn2Input = capturedRequests[1].body.input;
    expect(turn2Input).toEqual([
      {
        type: "message",
        role: "user",
        content: "Check render",
      },
      {
        type: "reasoning",
        summary: [],
        content: [
          { type: "reasoning_text", text: "Need to inspect preview.png." },
        ],
      },
      {
        type: "function_call",
        call_id: "call_read_1",
        name: "read_file",
        arguments: '{"path":"preview.png"}',
      },
      {
        type: "function_call_output",
        call_id: "call_read_1",
        output: [
          {
            type: "input_image",
            detail: "auto",
            image_url:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          },
        ],
      },
    ]);
  });

  test("automatically switches from Chat Completions to Responses API when a ToolMessage carries an image", async () => {
    const capturedRequests: Array<{ url: string; body: Record<string, any> }> =
      [];

    const mockFetch = async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = typeof input === "string" ? input : input.toString();
      capturedRequests.push({
        url,
        body: JSON.parse(String(init?.body ?? "{}")),
      });

      if (url.endsWith("/chat/completions")) {
        return sseResponse([
          {
            data: {
              id: "cmpl-1",
              object: "chat.completion.chunk",
              created: 0,
              model: "deepseek-flash",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    reasoning_content: "Reading preview.png via tool.",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_img_1",
                        type: "function",
                        function: {
                          name: "read_file",
                          arguments: '{"path":"preview.png"}',
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            },
          },
          { data: "[DONE]" },
        ]);
      }

      return sseResponse([
        {
          event: "response.created",
          data: {
            type: "response.created",
            response: { id: "resp_auto_2", model: "deepseek-flash" },
          },
        },
        {
          event: "response.output_text.delta",
          data: {
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: "Image verified.",
          },
        },
        {
          event: "response.completed",
          data: {
            type: "response.completed",
            response: {
              id: "resp_auto_2",
              object: "response",
              created_at: 0,
              status: "completed",
              model: "deepseek-flash",
              output: [],
            },
          },
        },
      ]);
    };

    const model = new ChatDeepSeek({
      model: "deepseek-flash",
      apiKey: "test",
      configuration: { fetch: mockFetch as any },
    });

    // Turn 1: no tool image yet -> defaults to /chat/completions
    let turn1Chunk: AIMessageChunk | undefined;
    for await (const chunk of await model.stream([
      new HumanMessage("Inspect"),
    ])) {
      turn1Chunk = turn1Chunk ? turn1Chunk.concat(chunk) : chunk;
    }
    expect(capturedRequests[0].url).toContain("/chat/completions");

    // Turn 2: ToolMessage has an image -> automatically routes to /responses and carries Turn 1 reasoning_content!
    let turn2Text = "";
    for await (const chunk of await model.stream([
      new HumanMessage("Inspect"),
      turn1Chunk!,
      new ToolMessage({
        tool_call_id: "call_img_1",
        content: [
          {
            type: "image",
            mimeType: "image/jpeg",
            data: "/9j/4AAQSkZJRg==",
          },
        ],
      }),
    ])) {
      turn2Text += chunk.text;
    }

    expect(turn2Text).toBe("Image verified.");
    expect(capturedRequests[1].url).toContain("/responses");
    expect(capturedRequests[1].body.input).toContainEqual({
      type: "reasoning",
      summary: [],
      content: [
        { type: "reasoning_text", text: "Reading preview.png via tool." },
      ],
    });
  });
});
