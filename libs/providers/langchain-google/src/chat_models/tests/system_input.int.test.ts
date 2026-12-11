import { expect, test } from "vitest";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ChatGoogle } from "../index.js";

test.skipIf(!process.env.TEST_API_KEY)(
  "continues a Gemini interaction with a new system instruction",
  async () => {
    const llm = new ChatGoogle({
      apiHandler: "interactions",
      apiKey: process.env.TEST_API_KEY,
      model: "gemini-4-neon",
      store: true,
    });
    const first = await llm.invoke("What is two plus two?");
    const id = first.response_metadata.interaction.id;
    expect(id).toBeTruthy();
    const next = await llm.invoke(
      [
        new SystemMessage("Give the next answer as a hint."),
        new HumanMessage("What is three plus three?"),
      ],
      { previousInteractionId: id }
    );
    expect(next.response_metadata.interaction.previous_interaction_id).toBe(id);
    expect(next.text.length).toBeGreaterThan(0);
  }
);
