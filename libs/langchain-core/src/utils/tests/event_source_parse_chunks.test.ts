import { Readable } from "node:stream";
import { expect, test } from "vitest";
import { getBytes, getLines, getMessages } from "../event_source_parse.js";

test.each(["bytes", "strings"])(
  "parses server-sent events from a Node stream of %s",
  async (mode) => {
    const stream = Readable.from([
      Buffer.from("data: caf"),
      Buffer.from("é\n\ndata: done\n\n"),
    ]);
    if (mode === "strings") stream.setEncoding("utf8");

    const messages: string[] = [];
    const onLine = getMessages((message) => messages.push(message.data));
    await getBytes(stream, getLines(onLine));

    expect(messages).toEqual(["café", "done"]);
  }
);

test("preserves a Unicode character split across Node string chunks", async () => {
  const stream = Readable.from(["data: \uD83D", "", "\uDE80\n\n"]);
  const messages: string[] = [];
  await getBytes(
    stream,
    getLines(getMessages((message) => messages.push(message.data)))
  );
  expect(messages).toEqual(["🚀"]);
});

test("emits an unmatched high surrogate before bytes and at EOF", async () => {
  const chunks: Uint8Array[] = [];
  const stream = Readable.from(["a\uD800", Buffer.from("b"), "\uD800"]);
  await getBytes(stream, (chunk) => chunks.push(chunk));
  expect(Buffer.concat(chunks).toString()).toBe("a\uFFFDb\uFFFD");
});

test("parses string chunks after a Node stream is adapted to a web stream", async () => {
  const stream = Readable.toWeb(
    Readable.from(["data: \uD83D", "\uDE80\r", "\n\r\n"])
  );
  const messages: string[] = [];
  await getBytes(
    stream,
    getLines(getMessages((message) => messages.push(message.data)))
  );
  expect(messages).toEqual(["🚀"]);
});
