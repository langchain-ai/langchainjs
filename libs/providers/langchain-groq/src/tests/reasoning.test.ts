import { test, expect } from "vitest";

import { ChatGroq } from "../chat_models.js";

const modelFields = {
  apiKey: "test-key",
  model: "qwen/qwen3-32b",
  reasoningFormat: "parsed" as const,
};

test("invoke keeps parsed reasoning from message.reasoning", async () => {
  const model = new ChatGroq(modelFields);
  model.completionWithRetry = (async () => ({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: modelFields.model,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: "4",
          reasoning: "2 plus 2 equals 4.",
        },
      },
    ],
  })) as never;

  const result = await model.invoke("2+2?");
  expect(result.additional_kwargs.reasoning).toBe("2 plus 2 equals 4.");
  expect(result.contentBlocks.map((block) => block.type)).toContain(
    "reasoning"
  );
});

test("stream keeps parsed reasoning from delta.reasoning", async () => {
  const model = new ChatGroq(modelFields);
  const chunk = (delta: Record<string, unknown>) => ({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 1,
    model: modelFields.model,
    choices: [{ index: 0, finish_reason: null, delta }],
  });
  model.completionWithRetry = (async () =>
    (async function* () {
      yield chunk({ role: "assistant", content: "" });
      yield chunk({ reasoning: "Think hard." });
      yield chunk({ content: "4" });
      yield chunk({ finish_reason: "stop" });
    })()) as never;

  let full: Awaited<ReturnType<ChatGroq["stream"]>> extends AsyncIterable<infer T>
    ? T | undefined
    : never;
  for await (const part of await model.stream("2+2?")) {
    full = full ? full.concat(part) : part;
  }
  expect(full?.additional_kwargs.reasoning).toBe("Think hard.");
  expect(full?.contentBlocks.map((block) => block.type)).toContain("reasoning");
});
