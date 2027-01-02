import { test, expect } from "vitest";
import {
  getBytes,
  getLines,
  getMessages,
  type EventSourceMessage,
} from "../event_source_parse.js";

async function collectMessages(
  chunks: string[]
): Promise<EventSourceMessage[]> {
  const messages: EventSourceMessage[] = [];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  await getBytes(
    stream,
    getLines(
      getMessages((message) => {
        messages.push(message);
      })
    )
  );
  return messages;
}

test("final line without a trailing newline is not dropped", async () => {
  const messages = await collectMessages([
    "data: first\n\n",
    "data: last",
  ]);
  expect(messages.map((message) => message.data)).toEqual(["first", "last"]);
});

test("final line split across chunks without a newline is not dropped", async () => {
  const messages = await collectMessages(["data: par", "tial"]);
  expect(messages.map((message) => message.data)).toEqual(["partial"]);
});

test("CRLF stream ending in an unterminated line keeps the last message", async () => {
  const messages = await collectMessages(["data: a\r\n\r\ndata: b"]);
  expect(messages.map((message) => message.data)).toEqual(["a", "b"]);
});

test("terminated final message is delivered exactly once", async () => {
  const blankLineTerminated = await collectMessages(["data: done\n\n"]);
  expect(blankLineTerminated.map((message) => message.data)).toEqual([
    "done",
  ]);

  const newlineTerminated = await collectMessages(["data: done\n"]);
  expect(newlineTerminated.map((message) => message.data)).toEqual(["done"]);
});

test("empty stream and unterminated comment produce no messages", async () => {
  expect(await collectMessages([])).toEqual([]);
  expect(await collectMessages([": ping"])).toEqual([]);
});
