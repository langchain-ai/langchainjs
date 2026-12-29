import { describe, expect, it } from "vitest";
import { load } from "../../load/index.js";
import { mergeChatGenerationChunks } from "../../language_models/stream_aggregation.js";
import { ChatGenerationChunk } from "../../outputs.js";
import {
  AIMessage,
  AIMessageChunk,
  ChatMessage,
  ChatMessageChunk,
  FunctionMessage,
  FunctionMessageChunk,
  HumanMessage,
  HumanMessageChunk,
  SystemMessage,
  SystemMessageChunk,
  ToolMessage,
  ToolMessageChunk,
  addNotificationMetadata,
  coerceMessageLikeToMessage,
  mapStoredMessageToChatMessage,
} from "../index.js";

const IMPORT_MAP = {
  importMap: {
    messages: {
      HumanMessage,
      AIMessage,
      SystemMessage,
      ToolMessage,
      FunctionMessage,
      ChatMessage,
    },
  },
  optionalImportEntrypoints: [],
  optionalImportsMap: {},
  secretsMap: {},
};

describe("BaseMessage timestamp", () => {
  it("defaults to undefined and is not auto-populated or serialized when omitted", () => {
    const messages = [
      new HumanMessage("hi"),
      new AIMessage("hello"),
      new SystemMessage("system"),
      new ToolMessage({ content: "result", tool_call_id: "call_1" }),
      new FunctionMessage({ content: "fn", name: "my_fn" }),
      new ChatMessage("chat", "custom"),
    ];

    for (const msg of messages) {
      expect(msg.timestamp).toBeUndefined();
      expect("timestamp" in msg.toDict().data).toBe(false);
      const serialized = msg.toJSON();
      if (serialized.type === "constructor") {
        expect("timestamp" in serialized.kwargs).toBe(false);
      }
      expect("timestamp" in msg._printableFields).toBe(false);
    }
  });

  it("strips explicit undefined timestamp from serialized kwargs", () => {
    const msg = new HumanMessage({ content: "hi", timestamp: undefined });
    expect(msg.timestamp).toBeUndefined();
    expect("timestamp" in msg.toDict().data).toBe(false);
  });

  it("treats null timestamp like undefined without throwing or mutating caller input", () => {
    const input = { content: "hi", timestamp: null };
    const messages = [
      new HumanMessage(input),
      new AIMessage({ content: "hello", timestamp: null }),
      new SystemMessage({ content: "sys", timestamp: null }),
      new ToolMessage({ content: "res", tool_call_id: "c1", timestamp: null }),
      new FunctionMessage({ content: "fn", name: "f1", timestamp: null }),
      new ChatMessage({ content: "chat", role: "user", timestamp: null }),
    ];

    expect(input.timestamp).toBeNull();
    for (const msg of messages) {
      expect(msg.timestamp).toBeUndefined();
      expect("timestamp" in msg.toDict().data).toBe(false);
      const serialized = msg.toJSON();
      if (serialized.type === "constructor") {
        expect("timestamp" in serialized.kwargs).toBe(false);
      }
      expect("timestamp" in msg._printableFields).toBe(false);
    }
  });

  it("ignores non-string, non-Date timestamp values", () => {
    const msg = new HumanMessage({
      content: "hi",
      timestamp: 1735498740000 as unknown as string,
    });
    expect(msg.timestamp).toBeUndefined();
    expect("timestamp" in msg.toDict().data).toBe(false);
  });

  it("syncs post-construction timestamp mutations and clearing with toJSON, toDict, and load", async () => {
    const msg = new HumanMessage("mutable");
    expect(msg.timestamp).toBeUndefined();
    expect("timestamp" in msg.toDict().data).toBe(false);

    const ts = "2026-12-29T18:59:00Z";
    msg.timestamp = ts;
    expect(msg.timestamp).toBe(ts);
    expect(msg.toDict().data.timestamp).toBe(ts);
    const serializedSet = msg.toJSON();
    expect(serializedSet.type).toBe("constructor");
    if (serializedSet.type === "constructor") {
      expect(serializedSet.kwargs.timestamp).toBe(ts);
    }

    const restoredSet: HumanMessage = await load(
      JSON.stringify(msg),
      IMPORT_MAP
    );
    expect(restoredSet).toEqual(msg);
    expect(restoredSet.timestamp).toBe(ts);

    const notified = addNotificationMetadata(msg, { source: "middleware" });
    expect(notified.timestamp).toBe(ts);

    msg.timestamp = undefined;
    expect(msg.timestamp).toBeUndefined();
    expect("timestamp" in msg.toDict().data).toBe(false);
    const serializedCleared = msg.toJSON();
    if (serializedCleared.type === "constructor") {
      expect("timestamp" in serializedCleared.kwargs).toBe(false);
    }

    const restoredCleared: HumanMessage = await load(
      JSON.stringify(msg),
      IMPORT_MAP
    );
    expect(restoredCleared).toEqual(msg);
    expect(restoredCleared.timestamp).toBeUndefined();
    expect("timestamp" in restoredCleared.toDict().data).toBe(false);
  });

  it("preserves ISO string timestamps as-is", () => {
    const utcTs = "2026-12-29T18:59:00Z";
    const offsetTs = "2026-12-29T10:59:00.500-08:00";

    const human = new HumanMessage({ content: "hi", timestamp: utcTs });
    const ai = new AIMessage({ content: "hello", timestamp: offsetTs });
    const tool = new ToolMessage({
      content: "ok",
      tool_call_id: "call_1",
      timestamp: utcTs,
    });

    expect(human.timestamp).toBe(utcTs);
    expect(ai.timestamp).toBe(offsetTs);
    expect(tool.timestamp).toBe(utcTs);
    expect(human._printableFields.timestamp).toBe(utcTs);
  });

  it("normalizes Date timestamps to UTC ISO strings ending in Z without mutating caller input", () => {
    const date = new Date("2026-12-29T18:59:00.123Z");
    const input = { content: "hi", timestamp: date };
    const msg = new HumanMessage(input);

    expect(msg.timestamp).toBe("2026-12-29T18:59:00.123Z");
    expect(msg.timestamp?.endsWith("Z")).toBe(true);
    expect(input.timestamp).toBe(date);
    expect(msg.toDict().data.timestamp).toBe("2026-12-29T18:59:00.123Z");
  });

  it("round-trips through toDict and mapStoredMessageToChatMessage", () => {
    const ts = "2026-12-29T18:59:00Z";
    const originals = [
      new HumanMessage({ content: "hi", timestamp: ts }),
      new AIMessage({ content: "hello", timestamp: ts }),
      new SystemMessage({ content: "sys", timestamp: ts }),
      new ToolMessage({ content: "res", tool_call_id: "c1", timestamp: ts }),
      new FunctionMessage({ content: "fn", name: "f1", timestamp: ts }),
      new ChatMessage({ content: "chat", role: "user", timestamp: ts }),
    ];

    for (const orig of originals) {
      const stored = orig.toDict();
      expect(stored.data.timestamp).toBe(ts);
      const restored = mapStoredMessageToChatMessage(stored);
      expect(restored.timestamp).toBe(ts);
    }

    const unstamped = new HumanMessage("no timestamp");
    const unstampedRestored = mapStoredMessageToChatMessage(unstamped.toDict());
    expect(unstampedRestored.timestamp).toBeUndefined();
    expect("timestamp" in unstampedRestored.toDict().data).toBe(false);
  });

  it("round-trips through JSON.stringify and load for both string and Date inputs", async () => {
    const stringMsg = new HumanMessage({
      content: "hello",
      timestamp: "2026-12-29T18:59:00Z",
    });
    const dateMsg = new AIMessage({
      content: "world",
      timestamp: new Date("2026-12-29T18:59:00.250Z"),
    });

    const restoredString: HumanMessage = await load(
      JSON.stringify(stringMsg),
      IMPORT_MAP
    );
    const restoredDate: AIMessage = await load(
      JSON.stringify(dateMsg),
      IMPORT_MAP
    );

    expect(restoredString).toEqual(stringMsg);
    expect(restoredString.timestamp).toBe("2026-12-29T18:59:00Z");
    expect(restoredDate).toEqual(dateMsg);
    expect(restoredDate.timestamp).toBe("2026-12-29T18:59:00.250Z");
  });

  it("preserves timestamp in addNotificationMetadata", () => {
    const ts = "2026-12-29T18:59:00Z";
    const human = addNotificationMetadata(
      new HumanMessage({ content: "update", timestamp: ts }),
      { source: "async_subagent" }
    );
    const tool = addNotificationMetadata(
      new ToolMessage({ content: "ok", tool_call_id: "c1", timestamp: ts }),
      { source: "middleware" }
    );

    expect(human.timestamp).toBe(ts);
    expect(tool.timestamp).toBe(ts);
  });
});

describe("MessageChunk concat timestamp handling", () => {
  const t1 = "2026-12-29T18:59:00Z";
  const t2 = "2026-12-29T19:00:00Z";

  it("keeps the first defined timestamp and never concatenates strings across all chunk classes", () => {
    const pairs = [
      [
        new AIMessageChunk({ content: "a", timestamp: t1 }),
        new AIMessageChunk({ content: "b", timestamp: t2 }),
      ],
      [
        new HumanMessageChunk({ content: "a", timestamp: t1 }),
        new HumanMessageChunk({ content: "b", timestamp: t2 }),
      ],
      [
        new SystemMessageChunk({ content: "a", timestamp: t1 }),
        new SystemMessageChunk({ content: "b", timestamp: t2 }),
      ],
      [
        new ToolMessageChunk({
          content: "a",
          tool_call_id: "c1",
          timestamp: t1,
        }),
        new ToolMessageChunk({
          content: "b",
          tool_call_id: "c1",
          timestamp: t2,
        }),
      ],
      [
        new FunctionMessageChunk({ content: "a", name: "f1", timestamp: t1 }),
        new FunctionMessageChunk({ content: "b", name: "f1", timestamp: t2 }),
      ],
      [
        new ChatMessageChunk({ content: "a", role: "user", timestamp: t1 }),
        new ChatMessageChunk({ content: "b", role: "user", timestamp: t2 }),
      ],
    ] as const;

    for (const [first, second] of pairs) {
      const merged = first.concat(second as never);
      expect(merged.timestamp).toBe(t1);
    }
  });

  it("falls back to the second chunk timestamp when the first is undefined", () => {
    const mergedAi = new AIMessageChunk({ content: "a" }).concat(
      new AIMessageChunk({ content: "b", timestamp: t2 })
    );
    expect(mergedAi.timestamp).toBe(t2);

    const mergedHuman = new HumanMessageChunk({ content: "a" }).concat(
      new HumanMessageChunk({ content: "b", timestamp: t2 })
    );
    expect(mergedHuman.timestamp).toBe(t2);

    const mergedTool = new ToolMessageChunk({
      content: "a",
      tool_call_id: "c1",
    }).concat(
      new ToolMessageChunk({ content: "b", tool_call_id: "c1", timestamp: t2 })
    );
    expect(mergedTool.timestamp).toBe(t2);
  });

  it("omits timestamp when neither chunk defines one", () => {
    const merged = new AIMessageChunk({ content: "a" }).concat(
      new AIMessageChunk({ content: "b" })
    );
    expect(merged.timestamp).toBeUndefined();
    expect("timestamp" in merged.toDict().data).toBe(false);
  });

  it("preserves timestamp in SystemMessage.concat", () => {
    const s1 = new SystemMessage({ content: "a", timestamp: t1 });
    const s2 = new SystemMessage({ content: "b", timestamp: t2 });
    const sNone = new SystemMessage({ content: "c" });

    expect(s1.concat(" world").timestamp).toBe(t1);
    expect(s1.concat(s2).timestamp).toBe(t1);
    expect(sNone.concat(s2).timestamp).toBe(t2);
    expect(sNone.concat(" world").timestamp).toBeUndefined();
    expect("timestamp" in sNone.concat(" world").toDict().data).toBe(false);
  });

  it("preserves first defined timestamp in ChatGenerationChunkAggregator", () => {
    const aggregated = mergeChatGenerationChunks([
      new ChatGenerationChunk({
        text: "a",
        message: new AIMessageChunk({ content: "a" }),
      }),
      new ChatGenerationChunk({
        text: "b",
        message: new AIMessageChunk({ content: "b", timestamp: t1 }),
      }),
      new ChatGenerationChunk({
        text: "c",
        message: new AIMessageChunk({ content: "c", timestamp: t2 }),
      }),
    ]);

    expect(aggregated?.message.timestamp).toBe(t1);
  });
});

describe("coerceMessageLikeToMessage timestamp forwarding", () => {
  it("forwards string and Date timestamps from role-based plain objects", () => {
    const human = coerceMessageLikeToMessage({
      role: "user",
      content: "hi",
      timestamp: "2026-12-29T18:59:00Z",
    });
    const ai = coerceMessageLikeToMessage({
      role: "assistant",
      content: "hello",
      timestamp: new Date("2026-12-29T19:00:00Z"),
    });
    const system = coerceMessageLikeToMessage({
      role: "system",
      content: "rules",
      timestamp: "2026-12-29T18:58:00Z",
    });
    const tool = coerceMessageLikeToMessage({
      role: "tool",
      content: "result",
      tool_call_id: "call_1",
      timestamp: "2026-12-29T19:01:00Z",
    });

    expect(HumanMessage.isInstance(human)).toBe(true);
    expect(human.timestamp).toBe("2026-12-29T18:59:00Z");
    expect(AIMessage.isInstance(ai)).toBe(true);
    expect(ai.timestamp).toBe("2026-12-29T19:00:00.000Z");
    expect(SystemMessage.isInstance(system)).toBe(true);
    expect(system.timestamp).toBe("2026-12-29T18:58:00Z");
    expect(ToolMessage.isInstance(tool)).toBe(true);
    expect(tool.timestamp).toBe("2026-12-29T19:01:00Z");
  });

  it("forwards string and Date timestamps from type-based plain objects and serialized constructors", () => {
    const human = coerceMessageLikeToMessage({
      type: "human",
      content: "hi",
      timestamp: new Date("2026-12-29T18:59:00Z"),
    });
    expect(HumanMessage.isInstance(human)).toBe(true);
    expect(human.timestamp).toBe("2026-12-29T18:59:00.000Z");

    const serialized = new HumanMessage({
      content: "roundtrip",
      timestamp: "2026-12-29T18:59:00Z",
    }).toJSON();
    if (serialized.type !== "constructor") {
      throw new Error("Expected SerializedConstructor");
    }
    const coerced = coerceMessageLikeToMessage(serialized);
    expect(coerced.timestamp).toBe("2026-12-29T18:59:00Z");
  });

  it("treats null timestamp like undefined in coerceMessageLikeToMessage", () => {
    const roleBased = coerceMessageLikeToMessage({
      role: "user",
      content: "hi",
      timestamp: null,
    });
    const typeBased = coerceMessageLikeToMessage({
      type: "ai",
      content: "hello",
      timestamp: null,
    });

    expect(HumanMessage.isInstance(roleBased)).toBe(true);
    expect(roleBased.timestamp).toBeUndefined();
    expect("timestamp" in roleBased.toDict().data).toBe(false);

    expect(AIMessage.isInstance(typeBased)).toBe(true);
    expect(typeBased.timestamp).toBeUndefined();
    expect("timestamp" in typeBased.toDict().data).toBe(false);
  });

  it("preserves post-construction timestamp mutations through MessageChunk.concat", () => {
    const c1 = new AIMessageChunk("a");
    c1.timestamp = "2026-12-29T18:59:00Z";
    const c2 = new AIMessageChunk("b");
    c2.timestamp = "2026-12-29T19:00:00Z";

    const merged = c1.concat(c2);
    expect(merged.timestamp).toBe("2026-12-29T18:59:00Z");
    expect(merged.toDict().data.timestamp).toBe("2026-12-29T18:59:00Z");
  });
});
