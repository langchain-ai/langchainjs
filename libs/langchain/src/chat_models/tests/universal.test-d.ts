import { describe, expectTypeOf, it } from "vitest";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";

import { initChatModel, type ChatModelProviders } from "../universal.js";

describe("initChatModel providers", () => {
  it("accepts chat model classes keyed by provider", () => {
    expectTypeOf({
      "google-vertexai": ChatOpenAI,
      anthropic: ChatAnthropic,
      acme: ChatOpenAI,
    }).toExtend<ChatModelProviders>();
    expectTypeOf(initChatModel)
      .parameter(1)
      .toExtend<{ providers?: ChatModelProviders } | undefined>();
  });

  it("rejects values that aren't chat model classes", () => {
    expectTypeOf({
      openai: "@langchain/openai",
    }).not.toExtend<ChatModelProviders>();
    expectTypeOf({ openai: class {} }).not.toExtend<ChatModelProviders>();
  });
});
