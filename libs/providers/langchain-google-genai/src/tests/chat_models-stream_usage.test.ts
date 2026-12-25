import { describe, test, expect } from "vitest";
import { AIMessageChunk, HumanMessage } from "@langchain/core/messages";
import { ChatGoogleGenerativeAI } from "../chat_models.js";

// Gemini reports cumulative usage on every streamed chunk: the full prompt and
// cached counts each time, plus running candidate and total counts.
function makeResponses(chunks: number, cached: number) {
  return Array.from({ length: chunks }, (_, i) => ({
    candidates: [
      {
        index: 0,
        content: { role: "model", parts: [{ text: `part ${i} ` }] },
      },
    ],
    usageMetadata: {
      promptTokenCount: 20_000,
      cachedContentTokenCount: cached,
      candidatesTokenCount: 5 * (i + 1),
      totalTokenCount: 20_000 + 5 * (i + 1),
    },
  }));
}

function stubClientStream(
  model: ChatGoogleGenerativeAI,
  responses: ReturnType<typeof makeResponses>
) {
  (
    model as unknown as {
      client: { generateContentStream: () => Promise<unknown> };
    }
  ).client.generateContentStream = async () => ({
    stream: (async function* () {
      yield* responses;
    })(),
  });
}

describe("streamed usage metadata", () => {
  test("counts cache_read once, not once per chunk", async () => {
    const model = new ChatGoogleGenerativeAI({
      apiKey: "fake-key",
      model: "gemini-2.5-flash",
      streaming: true,
    });
    stubClientStream(model, makeResponses(3, 18_000));

    const reply = await model.invoke([new HumanMessage("hi")]);

    expect(reply.usage_metadata?.input_tokens).toBe(20_000);
    expect(reply.usage_metadata?.output_tokens).toBe(15);
    expect(reply.usage_metadata?.total_tokens).toBe(20_015);
    expect(reply.usage_metadata?.input_token_details?.cache_read).toBe(18_000);
  });

  test("concatenated stream chunks report cache_read once", async () => {
    const model = new ChatGoogleGenerativeAI({
      apiKey: "fake-key",
      model: "gemini-2.5-flash",
    });
    stubClientStream(model, makeResponses(4, 1_000));

    let final: AIMessageChunk | undefined;
    for await (const chunk of await model.stream([new HumanMessage("hi")])) {
      final = final ? final.concat(chunk) : chunk;
    }

    expect(final?.usage_metadata?.input_tokens).toBe(20_000);
    expect(final?.usage_metadata?.input_token_details?.cache_read).toBe(1_000);
  });

  test("a lower cached count partway through does not inflate the total", async () => {
    const model = new ChatGoogleGenerativeAI({
      apiKey: "fake-key",
      model: "gemini-2.5-flash",
      streaming: true,
    });
    const responses = makeResponses(3, 18_000);
    responses[1].usageMetadata.cachedContentTokenCount = 9_000;
    stubClientStream(model, responses);

    const reply = await model.invoke([new HumanMessage("hi")]);

    expect(reply.usage_metadata?.input_token_details?.cache_read).toBe(18_000);
  });

  test("leaves cache_read out when Gemini reports no cached tokens", async () => {
    const model = new ChatGoogleGenerativeAI({
      apiKey: "fake-key",
      model: "gemini-2.5-flash",
      streaming: true,
    });
    stubClientStream(model, makeResponses(3, 0));

    const reply = await model.invoke([new HumanMessage("hi")]);

    expect(reply.usage_metadata?.input_tokens).toBe(20_000);
    expect(
      reply.usage_metadata?.input_token_details?.cache_read
    ).toBeUndefined();
  });
});
