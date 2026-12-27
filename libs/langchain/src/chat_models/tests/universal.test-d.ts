import { describe, expectTypeOf, it } from "vitest";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOpenAI } from "@langchain/openai";

import {
  initChatModel,
  type ChatModelProviders,
  type ConfigurableChatModelCallOptions,
} from "../universal.js";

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

describe("ConfigurableModel.withConfig", () => {
  it("accepts a RunnableConfig for a generic CallOptions parameter", async () => {
    async function traced<C extends ConfigurableChatModelCallOptions>(
      name: string
    ) {
      const model = await initChatModel<string, C>(name);
      return model.withConfig({ tags: ["batch"] });
    }
    expectTypeOf(traced).toBeFunction();
  });

  it("accepts Partial<CallOptions> and no argument", async () => {
    async function configure<C extends ConfigurableChatModelCallOptions>(
      name: string,
      options: Partial<C>
    ) {
      const model = await initChatModel<string, C>(name);
      model.withConfig();
      return model.withConfig(options);
    }
    expectTypeOf(configure).toBeFunction();
  });
});
