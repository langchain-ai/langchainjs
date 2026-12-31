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
