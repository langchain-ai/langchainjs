import { afterEach, expect, test, vi } from "vitest";
import { ChatOpenRouter } from "../index.js";

afterEach(() => vi.restoreAllMocks());

test.each([
  { content: null, reasoning: undefined, tool_calls: undefined },
  {
    content: "Here are the images",
    reasoning: "Drawing",
    tool_calls: [
      {
        id: "call_1",
        type: "function",
        function: { name: "lookup", arguments: '{"x":1}' },
      },
    ],
  },
])("invoke retains generated images in standard blocks", async (message) => {
  const images = [
    { type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } },
    { type: "image_url", image_url: { url: "https://example.com/image.png" } },
  ];
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify({
        id: "completion-1",
        model: "test/model",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", ...message, images },
          },
        ],
      }),
      { headers: { "content-type": "application/json" } }
    )
  );
  const result = await new ChatOpenRouter({
    model: "test/model",
    apiKey: "test",
  }).invoke("Draw");
  expect(result.contentBlocks).toContainEqual({
    type: "image",
    url: images[0].image_url.url,
  });
  expect(result.contentBlocks).toContainEqual({
    type: "image",
    url: images[1].image_url.url,
  });
  if (message.content) {
    expect(result.contentBlocks).toContainEqual({
      type: "text",
      text: message.content,
    });
    expect(result.contentBlocks).toContainEqual({
      type: "reasoning",
      reasoning: message.reasoning,
    });
    expect(result.contentBlocks).toContainEqual({
      type: "tool_call",
      id: "call_1",
      name: "lookup",
      args: { x: 1 },
    });
  }
});
