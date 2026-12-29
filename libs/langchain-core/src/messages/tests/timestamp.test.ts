import { describe, expect, it } from "vitest";
import { load } from "../../load/index.js";
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  mapStoredMessageToChatMessage,
} from "../index.js";

const createdAt = "2026-12-29T18:59:00.123Z";

const cases = [
  new HumanMessage({
    content: "hello",
    response_metadata: { created_at: createdAt, channel: "web" },
  }),
  new AIMessage({
    content: "reply",
    response_metadata: { created_at: createdAt, model_name: "test" },
  }),
  new ToolMessage({
    content: "result",
    tool_call_id: "call_1",
    response_metadata: { created_at: createdAt },
  }),
  new AIMessage({
    content: "provider reply",
    response_metadata: { created_at: 1_700_000_000, model_name: "test" },
  }),
];

describe("message creation metadata", () => {
  it.each(cases)(
    "round-trips $content without changing creation metadata",
    async (message) => {
      const stored = message.toDict();
      expect(stored.data.response_metadata).toEqual(message.response_metadata);
      expect(mapStoredMessageToChatMessage(stored).response_metadata).toEqual(
        message.response_metadata
      );

      const revived = await load<typeof message>(JSON.stringify(message), {
        importMap: { messages: { AIMessage, HumanMessage, ToolMessage } },
        optionalImportEntrypoints: [],
        optionalImportsMap: {},
        secretsMap: {},
      });
      expect(revived.response_metadata).toEqual(message.response_metadata);
    }
  );

  it("does not populate creation metadata on construction", () => {
    expect(new HumanMessage("hello").response_metadata).not.toHaveProperty(
      "created_at"
    );
  });
});
