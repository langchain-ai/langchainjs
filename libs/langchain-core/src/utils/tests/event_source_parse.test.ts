import { describe, expect, test } from "vitest";
import { convertEventStreamToIterableReadableDataStream } from "../event_source_parse.js";

async function collect(chunks: string[]): Promise<string[]> {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  const received: string[] = [];
  for await (const data of convertEventStreamToIterableReadableDataStream(
    stream
  )) {
    received.push(data);
  }
  return received;
}

describe("convertEventStreamToIterableReadableDataStream", () => {
  test("emits messages terminated by a blank line", async () => {
    await expect(collect(['data: {"a":1}\n\n'])).resolves.toEqual(['{"a":1}']);
  });

  test("emits the last message when the stream ends without a blank line", async () => {
    await expect(
      collect(['data: {"a":1}\n\ndata: {"b":2}\n'])
    ).resolves.toEqual(['{"a":1}', '{"b":2}']);
  });

  test("emits the last message when the final line has no trailing newline", async () => {
    await expect(collect(['data: {"a":1}\n\ndata: {"b":2}'])).resolves.toEqual([
      '{"a":1}',
      '{"b":2}',
    ]);
  });

  test("emits a final line split across chunks with no trailing newline", async () => {
    await expect(collect(['data: {"b":', "2}"])).resolves.toEqual(['{"b":2}']);
  });

  test("emits the last message when CRLF lines end without a trailing newline", async () => {
    await expect(
      collect(['data: {"a":1}\r\n\r\ndata: {"b":2}'])
    ).resolves.toEqual(['{"a":1}', '{"b":2}']);
  });
});
