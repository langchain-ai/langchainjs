import { LangChainError } from "@langchain/core/errors";
import { ToolMessage } from "@langchain/core/messages";
import { Client, type CallToolResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { MCPClientError } from "../client.js";
import { getHttpErrorCode } from "../utils/errors.js";
import { ToolException, isToolException, loadMcpTools } from "../tools.js";

describe("ToolException", () => {
  test("uses core error branding instead of accepting name-only lookalikes", () => {
    const error = new ToolException("Failure", new Error("Cause"));
    expect(ToolException.isInstance(error)).toBe(true);
    expect(isToolException(error)).toBe(true);
    expect(LangChainError.isInstance(error)).toBe(true);
    expect(isToolException({ name: "ToolException" })).toBe(false);
    expect(
      isToolException(
        Object.assign(new Error("Unrelated"), { name: "ToolException" })
      )
    ).toBe(false);
  });

  test("recognizes errors from separately loaded adapter modules", async () => {
    vi.resetModules();
    const other = await import("../tools.js");
    expect(other.ToolException).not.toBe(ToolException);
    const error = new other.ToolException("Other copy");
    expect(ToolException.isInstance(error)).toBe(true);
    expect(isToolException(error)).toBe(true);
  });

  test("preserves the original Zod error and structured issues", () => {
    const result = z.object({ count: z.number() }).safeParse({ count: "one" });

    if (result.success) throw new Error("Expected invalid input");
    const error = new ToolException("Invalid hook result", result.error);
    expect(error.cause).toBe(result.error);
    expect(result.error.issues[0]).toMatchObject({
      code: "invalid_type",
      path: ["count"],
    });
  });

  test("preserves ordinary and non-Error causes", () => {
    const cause = new Error("Connection failed");
    expect(new ToolException("Failure", cause).cause).toBe(cause);
    expect(new ToolException("Failure", null).cause).toBeNull();
    expect(new ToolException("Failure", false).cause).toBe(false);
  });
});

describe("tool invocation errors", () => {
  test("preserves semantic error envelopes and transport causes separately", async () => {
    const client = new Client({ name: "error-test", version: "1" });
    vi.spyOn(client, "listTools").mockResolvedValue({
      tools: [{ name: "echo", inputSchema: { type: "object" } }],
    });
    vi.spyOn(client, "callTool");

    const result = {
      isError: true,
      content: [{ type: "text", text: "denied" }],
      structuredContent: false,
      _meta: { reason: "policy" },
    } satisfies Awaited<ReturnType<Client["callTool"]>>;

    vi.mocked(client.callTool).mockResolvedValueOnce(result);
    const [tool] = await loadMcpTools("test", client);
    await expect(tool.invoke({})).rejects.toMatchObject({
      name: "ToolException",
      result,
    });
    const failure = new Error("connection lost");
    vi.mocked(client.callTool).mockRejectedValueOnce(failure);
    await expect(tool.invoke({})).rejects.toMatchObject({
      name: "ToolException",
      cause: failure,
    });

    const validation = z
      .object({ count: z.number() })
      .safeParse({ count: "one" });

    if (validation.success) throw new Error("Expected invalid input");

    vi.mocked(client.callTool).mockRejectedValueOnce(validation.error);
    await expect(tool.invoke({})).rejects.toMatchObject({
      message: `Error calling tool echo: ${String(validation.error)}`,
      cause: validation.error,
    });
  });

  test("retains SDK argument validation issues as a Zod error", async () => {
    const client = new Client({ name: "validation-test", version: "1" });
    vi.spyOn(client, "listTools").mockResolvedValue({
      tools: [
        {
          name: "echo",
          inputSchema: {
            type: "object",
            properties: { count: { type: "number", minimum: 1 } },
          },
        },
      ],
    });
    const call = vi.spyOn(client, "callTool");

    const [tool] = await loadMcpTools("test", client, {
      beforeToolCall: () => ({ args: { count: 0 } }),
    });

    await expect(tool.invoke({ count: 1 })).rejects.toMatchObject({
      name: "ToolException",
      cause: expect.any(z.ZodError),
    });
    expect(call).not.toHaveBeenCalled();
  });

  afterEach(() => vi.restoreAllMocks());
});

describe("server-reported tool errors", () => {
  function erroringClient(
    content: CallToolResult["content"],
    structuredContent?: CallToolResult["structuredContent"]
  ) {
    const client = new Client({ name: "error-test", version: "1" });
    vi.spyOn(client, "listTools").mockResolvedValue({
      tools: [{ name: "echo", inputSchema: { type: "object" } }],
    });
    vi.spyOn(client, "callTool").mockResolvedValue({
      isError: true,
      content,
      _meta: { reason: "policy" },
      ...(structuredContent !== undefined ? { structuredContent } : {}),
    });

    return client;
  }

  const toolCall = {
    type: "tool_call",
    id: "call-1",
    name: "echo",
    args: {},
  } as const;

  test("reach the model as a failed ToolMessage for a tool call", async () => {
    const afterToolCall = vi.fn();
    const [tool] = await loadMcpTools(
      "test",
      erroringClient([{ type: "text", text: "denied" }]),
      { afterToolCall }
    );

    const output = await tool.invoke(toolCall);

    expect(ToolMessage.isInstance(output)).toBe(true);
    expect(output).toMatchObject({
      status: "error",
      content: "denied",
      tool_call_id: "call-1",
      name: "echo",
    });
    expect(output.artifact).toContainEqual({
      type: "mcp_meta",
      data: { reason: "policy" },
    });
    // Result hooks see successful results only.
    expect(afterToolCall).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "text with non-text",
      content: [
        { type: "text", text: "see chart" },
        { type: "image", data: "aGk=", mimeType: "image/png" },
      ],
      expected: [
        { type: "text", text: "see chart" },
        { type: "image", data: "aGk=", mimeType: "image/png" },
      ],
    },
    {
      name: "non-text only",
      content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
      expected: [
        {
          type: "text",
          text: "The MCP tool returned an error without text content.",
        },
        { type: "image", data: "aGk=", mimeType: "image/png" },
      ],
    },
    {
      name: "empty text with a resource",
      content: [
        { type: "text", text: "" },
        { type: "resource", resource: { uri: "e:", text: "boom" } },
      ],
      expected: "The MCP tool returned an error without text content.",
    },
    {
      name: "artifact-routed text",
      content: [{ type: "text", text: "denied" }],
      outputHandling: "artifact",
      expected: "denied",
    },
    {
      name: "structured-only",
      content: [],
      structuredContent: { error: "city not found" },
      expected: JSON.stringify({ error: "city not found" }),
    },
    {
      name: "empty text with structured",
      content: [{ type: "text", text: "" }],
      structuredContent: { error: "city not found" },
      expected: JSON.stringify({ error: "city not found" }),
    },
    {
      name: "image with structured",
      content: [{ type: "image", data: "aGk=", mimeType: "image/png" }],
      structuredContent: { error: "city not found" },
      expected: [
        { type: "image", data: "aGk=", mimeType: "image/png" },
        { type: "text", text: JSON.stringify({ error: "city not found" }) },
      ],
    },
    {
      name: "artifact-routed structured-only",
      content: [],
      structuredContent: { error: "city not found" },
      outputHandling: "artifact",
      expected: JSON.stringify({ error: "city not found" }),
    },
  ] satisfies {
    name: string;
    content: CallToolResult["content"];
    structuredContent?: CallToolResult["structuredContent"];
    outputHandling?: "artifact";
    expected: unknown;
  }[])(
    "shows the model $name error content",
    async ({ content, structuredContent, outputHandling, expected }) => {
      const [tool] = await loadMcpTools(
        "test",
        erroringClient(content, structuredContent),
        { outputHandling }
      );

      const output = await tool.invoke(toolCall);

      expect(output).toMatchObject({ status: "error", content: expected });
    }
  );

  test("name the structured output in the error of a direct call", async () => {
    const [tool] = await loadMcpTools(
      "test",
      erroringClient([], { error: "city not found" })
    );

    await expect(tool.invoke({})).rejects.toThrow(
      `returned an error: ${JSON.stringify({ error: "city not found" })}`
    );
  });

  afterEach(() => vi.restoreAllMocks());
});

describe("MCP client errors", () => {
  test("preserves Zod causes and rejects name-only lookalikes", () => {
    const parsed = z.number().safeParse("invalid");

    if (parsed.success) throw new Error("Expected invalid input");

    const error = new MCPClientError("Failed", "server", {
      cause: parsed.error,
    });

    expect(error.cause).toBe(parsed.error);
    expect(error.serverName).toBe("server");
    expect(MCPClientError.isInstance(error)).toBe(true);
    expect(LangChainError.isInstance(error)).toBe(true);
    expect(MCPClientError.isInstance({ name: "MCPClientError" })).toBe(false);
    expect(
      MCPClientError.isInstance(
        Object.assign(new Error("Other"), { name: "MCPClientError" })
      )
    ).toBe(false);
  });

  test("recognizes separately loaded client errors", async () => {
    vi.resetModules();
    const other = await import("../utils/errors.js");
    expect(other.MCPClientError).not.toBe(MCPClientError);
    expect(
      MCPClientError.isInstance(new other.MCPClientError("Other copy"))
    ).toBe(true);
  });

  test.each([
    [{ status: 401, code: 403, message: "Failure (HTTP 404)" }, 401],
    [{ status: "401", code: 403, message: "Failure (HTTP 404)" }, 403],
    [{ code: -32603, message: "Failure (HTTP 404)" }, 404],
    [Object.assign(new Error("HTTP failure"), { status: 401 }), 401],
    [{ status: 100 }, 100],
    [{ status: 599 }, 599],
    [{ status: 600 }, undefined],
    [{ code: 99 }, undefined],
    [{ code: 401.5 }, undefined],
    [{ message: "Failure (HTTP 999)" }, undefined],
    [null, undefined],
    ["Failure (HTTP 401)", undefined],
  ])(
    "extracts HTTP status with existing precedence from %j",
    (error, status) => {
      expect(getHttpErrorCode(error)).toBe(status);
    }
  );
});
