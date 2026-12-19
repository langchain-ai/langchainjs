import { expect, it, describe } from "vitest";
import { OpenAI as OpenAIClient } from "openai";
import { tools } from "../index.js";
import { ChatOpenAI } from "../../chat_models/index.js";

describe("OpenAI Clock Tool Tests", () => {
  it("clock creates the hosted clock tool definition", () => {
    expect(tools.clock()).toEqual({ type: "clock" });
  });

  it("persistent reasoning routes to the Responses API", () => {
    const reasoning = {
      experimental: { persistent: { deadline: "24h" } },
    } as unknown as OpenAIClient.Reasoning;
    const model = new ChatOpenAI({
      model: "gpt-6.3-astra",
      apiKey: "test",
      reasoning,
    });

    expect(model.invocationParams()).toHaveProperty("reasoning", reasoning);
  });
});
