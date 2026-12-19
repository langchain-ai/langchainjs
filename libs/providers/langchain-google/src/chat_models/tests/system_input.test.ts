import { afterEach, expect, test, vi } from "vitest";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
} from "@langchain/core/messages";
import { ChatGoogle } from "../index.js";

afterEach(() => vi.unstubAllGlobals());

function mockInteraction() {
  const fetch = vi.fn(async (_request: Request) =>
    Response.json({
      id: "turn",
      status: "completed",
      steps: [
        { type: "model_output", content: [{ type: "text", text: "OK" }] },
      ],
    })
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function chat(model: string) {
  return new ChatGoogle({
    model,
    apiKey: "test",
    apiHandler: "interactions",
    maxRetries: 0,
  });
}

test.each([
  ["gemini-4-neon", "system_input"],
  ["gemini-5-test", "system_input"],
  ["gemini-3.5-flash", "user_input"],
])("preserves instruction roles supported by %s", async (model, role) => {
  const fetch = mockInteraction();
  await chat(model).invoke([
    new SystemMessage("Tutor"),
    new HumanMessage("Hi"),
    new AIMessage("Hello"),
    new SystemMessage("Give hints"),
    new HumanMessage("Give hints"),
  ]);
  const body = await fetch.mock.calls[0][0].json();
  expect(body.system_instruction).toBe("Tutor");
  expect(body.input.map((step: { type: string }) => step.type)).toEqual([
    "user_input",
    "model_output",
    role,
    "user_input",
  ]);
  expect(body.input[2].content).toEqual(body.input[3].content);
});

test("sends consecutive rules as one update when continuing a stored interaction", async () => {
  const fetch = mockInteraction();
  await chat("gemini-4-neon").invoke(
    [
      new SystemMessage("Give hints"),
      new SystemMessage("Keep it brief"),
      new HumanMessage("Why?"),
    ],
    { previousInteractionId: "first" }
  );
  const body = await fetch.mock.calls[0][0].json();
  expect(body.previous_interaction_id).toBe("first");
  expect(body.system_instruction).toBeUndefined();
  expect(body.input).toEqual([
    {
      type: "system_input",
      content: [{ type: "text", text: "Give hints\nKeep it brief" }],
    },
    { type: "user_input", content: [{ type: "text", text: "Why?" }] },
  ]);
});

test("keeps leading instructions separate on older Gemini continuations", async () => {
  const fetch = mockInteraction();
  await chat("gemini-3.5-flash").invoke(
    [new SystemMessage("Give hints"), new HumanMessage("Why?")],
    { previousInteractionId: "first" }
  );
  const body = await fetch.mock.calls[0][0].json();
  expect(body.previous_interaction_id).toBe("first");
  expect(body.system_instruction).toBe("Give hints");
  expect(body.input).toEqual([
    { type: "user_input", content: [{ type: "text", text: "Why?" }] },
  ]);
});

test("rejects a system update without a following user turn before sending it", async () => {
  const fetch = mockInteraction();
  await expect(
    chat("gemini-4-neon").invoke([new SystemMessage("Give hints")], {
      previousInteractionId: "first",
    })
  ).rejects.toThrow(/user message immediately after/);
  expect(fetch).not.toHaveBeenCalled();
});
