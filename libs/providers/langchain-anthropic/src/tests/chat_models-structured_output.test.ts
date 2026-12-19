import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { ChatAnthropic } from "../chat_models.js";

// Regression tests for langchain-ai/langchainjs#12116.
// `withStructuredOutput(..., { method: "jsonSchema" })` runs the schema through
// `transformJSONSchema` from `@anthropic-ai/sdk`. Before SDK 1.7.0 that helper
// moved `enum` and `const` into the `description` text, so the API could not
// enforce them. These tests check the request body that is actually sent.

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  description?: string;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  [key: string]: unknown;
};

function makeMockedModel(answer: unknown) {
  const mockFetch = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-haiku-4-5-20251001",
          content: [{ type: "text", text: JSON.stringify(answer) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
  );
  const model = new ChatAnthropic({
    model: "claude-haiku-4-5-20251001",
    apiKey: "testing",
    clientOptions: { fetch: mockFetch },
    maxRetries: 0,
  });
  return { model, mockFetch };
}

function sentSchema(mockFetch: ReturnType<typeof vi.fn>): JsonSchema {
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [, init] = mockFetch.mock.calls[0] as [unknown, RequestInit];
  const body = JSON.parse(init.body as string);
  expect(body.output_config?.format?.type).toBe("json_schema");
  return body.output_config.format.schema as JsonSchema;
}

// Every `description` in the sent schema, at any depth.
function descriptions(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(descriptions);
  if (schema === null || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    key === "description" && typeof value === "string"
      ? [value]
      : descriptions(value)
  );
}

describe("withStructuredOutput jsonSchema keeps enum and const", () => {
  test("zod enum and literal fields", async () => {
    const answer = { category: "bug", kind: "ticket", tags: ["ui"] };
    const { model, mockFetch } = makeMockedModel(answer);
    const structured = model.withStructuredOutput(
      z.object({
        category: z.enum(["bug", "feature", "question"]),
        kind: z.literal("ticket"),
        tags: z.array(z.enum(["ui", "api"])),
      }),
      { method: "jsonSchema" }
    );

    const result = await structured.invoke("Classify this ticket");

    expect(result).toEqual(answer);
    const schema = sentSchema(mockFetch);
    expect(schema.properties?.category?.enum).toEqual([
      "bug",
      "feature",
      "question",
    ]);
    expect(schema.properties?.kind?.const).toBe("ticket");
    expect(schema.properties?.tags?.items?.enum).toEqual(["ui", "api"]);
    for (const text of descriptions(schema)) {
      expect(text).not.toMatch(/\b(enum|const):/);
    }
  });

  test("zod discriminated union keeps each branch's const", async () => {
    const answer = { command: { action: "set_title", title: "Hello" } };
    const { model, mockFetch } = makeMockedModel(answer);
    const structured = model.withStructuredOutput(
      z.object({
        command: z.discriminatedUnion("action", [
          z.object({ action: z.literal("set_title"), title: z.string() }),
          z.object({ action: z.literal("archive") }),
        ]),
      }),
      { method: "jsonSchema" }
    );

    const result = await structured.invoke("Do something");

    expect(result).toEqual(answer);
    const variants = sentSchema(mockFetch).properties?.command?.anyOf ?? [];
    expect(variants.map((v) => v.properties?.action?.const)).toEqual([
      "set_title",
      "archive",
    ]);
    for (const text of descriptions(variants)) {
      expect(text).not.toMatch(/\b(enum|const):/);
    }
  });

  test("plain JSON schema with string and number enums", async () => {
    const answer = { status: "open", priority: 2, version: "v1" };
    const { model, mockFetch } = makeMockedModel(answer);
    const structured = model.withStructuredOutput(
      {
        title: "ticket",
        type: "object",
        properties: {
          status: { type: "string", enum: ["open", "closed"] },
          priority: { type: "integer", enum: [1, 2, 3] },
          version: { type: "string", const: "v1" },
        },
        required: ["status", "priority", "version"],
      },
      { method: "jsonSchema" }
    );

    const result = await structured.invoke("Read the ticket");

    expect(result).toEqual(answer);
    const schema = sentSchema(mockFetch);
    expect(schema.properties?.status?.enum).toEqual(["open", "closed"]);
    expect(schema.properties?.priority?.enum).toEqual([1, 2, 3]);
    expect(schema.properties?.version?.const).toBe("v1");
    for (const text of descriptions(schema)) {
      expect(text).not.toMatch(/\b(enum|const):/);
    }
  });
});
