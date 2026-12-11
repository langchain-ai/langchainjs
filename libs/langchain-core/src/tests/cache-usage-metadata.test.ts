import { test, expect } from "vitest";

import { InMemoryCache } from "../caches/index.js";
import { BaseChatModel } from "../language_models/chat_models.js";
import { AIMessage } from "../messages/index.js";
import type { ChatResult } from "../outputs.js";

class UsageModel extends BaseChatModel {
  _llmType() {
    return "usage-model";
  }

  async _generate(): Promise<ChatResult> {
    const message = new AIMessage({
      content: "hi",
      usage_metadata: {
        input_tokens: 10,
        output_tokens: 5,
        total_tokens: 15,
      },
    });
    return { generations: [{ text: "hi", message }] };
  }
}

test("a cache hit does not clear usage metadata on an earlier result", async () => {
  const model = new UsageModel({ cache: new InMemoryCache() });
  const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };

  const first = await model.invoke("hello");
  expect(first.usage_metadata).toEqual(usage);

  const cached = await model.invoke("hello");
  expect(cached.usage_metadata).toEqual({
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
  });
  expect(first.usage_metadata).toEqual(usage);
});
