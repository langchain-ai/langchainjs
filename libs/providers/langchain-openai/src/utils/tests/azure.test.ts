import { describe, expect, it } from "vitest";
import { ChatOpenAI } from "../../chat_models/index.js";
import { normalizeHeaders } from "../azure.js";

describe("normalizeHeaders", () => {
  it("preserves explicit nulls in object and tuple forms", () => {
    expect(
      normalizeHeaders({
        "x-stainless-retry-count": null,
        "x-custom": "value",
      })
    ).toEqual({
      "x-stainless-retry-count": null,
      "x-custom": "value",
    });

    expect(
      normalizeHeaders([
        ["x-stainless-retry-count", null],
        ["x-custom", "value"],
      ])
    ).toEqual({
      "x-stainless-retry-count": null,
      "x-custom": "value",
    });
  });

  it("lets the OpenAI SDK unset a default header", async () => {
    let requestHeaders: Headers | undefined;
    const model = new ChatOpenAI({
      apiKey: "test",
      maxRetries: 0,
      configuration: {
        defaultHeaders: { "X-Stainless-Retry-Count": null },
        fetch: async (_input, init) => {
          requestHeaders = new Headers(init?.headers);
          throw new Error("stop before network");
        },
      },
    });

    await expect(model.invoke("hi")).rejects.toThrow("Connection error");
    expect(requestHeaders?.has("x-stainless-retry-count")).toBe(false);
  });
});
