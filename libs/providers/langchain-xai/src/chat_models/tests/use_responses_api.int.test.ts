import { test, expect } from "vitest";
import { z } from "zod/v3";

import {
  AIMessageChunk,
  HumanMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { concat } from "@langchain/core/utils/stream";

import { ChatXAI } from "../index.js";

const TEST_MODEL = process.env.XAI_TEST_MODEL ?? "grok-4.5";

const model = () =>
  new ChatXAI({
    model: TEST_MODEL,
    maxRetries: 0,
    reasoning: { effort: "low" },
  });

test("invoke uses the Responses API", async () => {
  const res = await model().invoke([
    ["system", "You answer with one word."],
    ["human", "My name is Ada."],
    ["ai", "Noted."],
    ["human", "What is my name?"],
  ]);
  expect(res.text).toContain("Ada");
  expect(res.response_metadata.object).toBe("response");
  expect(res.usage_metadata?.total_tokens).toBeGreaterThan(0);
});

test("stream", async () => {
  let full: AIMessageChunk | undefined;
  for await (const chunk of await model().stream(
    "Count from 1 to 5, digits only."
  )) {
    full = !full ? chunk : concat(full, chunk);
  }
  expect(full?.text).toContain("5");
  expect(full?.usage_metadata?.total_tokens).toBeGreaterThan(0);
});

test("tool calling round trip", async () => {
  const getWeather = tool(async () => "21C and sunny", {
    name: "get_weather",
    description: "Get the current weather for a city.",
    schema: z.object({ city: z.string() }),
  });
  const llm = model().bindTools([getWeather]);
  const question = new HumanMessage(
    "What is the weather in Paris? Use the tool."
  );

  const first = await llm.invoke([question]);
  expect(first.tool_calls?.[0]?.name).toBe("get_weather");

  const second = await llm.invoke([
    question,
    first,
    new ToolMessage({
      tool_call_id: first.tool_calls?.[0]?.id ?? "",
      content: "21C and sunny",
    }),
  ]);
  expect(second.text).toContain("21");
});

test("structured output", async () => {
  const structured = model().withStructuredOutput(
    z.object({ city: z.string(), country: z.string() }),
    { name: "place" }
  );
  const res = await structured.invoke(
    "Paris is the capital of which country? Fill the fields."
  );
  expect(res.country).toBe("France");
});
