import { describe, expect, test, vi } from "vitest";
import { IterableReadableStream } from "../stream.js";

describe("IterableReadableStream.fromReadableStream", () => {
  test("passes through every chunk from the source stream", async () => {
    const source = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("a");
        controller.enqueue("b");
        controller.close();
      },
    });
    const received: string[] = [];
    for await (const chunk of IterableReadableStream.fromReadableStream(
      source
    )) {
      received.push(chunk);
    }
    expect(received).toEqual(["a", "b"]);
  });

  test("cancels the source stream when the consumer breaks out of iteration", async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<string>({
      pull(controller) {
        controller.enqueue("chunk");
      },
      cancel,
    });
    for await (const chunk of IterableReadableStream.fromReadableStream(
      source
    )) {
      expect(chunk).toBe("chunk");
      break;
    }
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test("forwards the cancel reason to the source stream", async () => {
    const cancel = vi.fn();
    const source = new ReadableStream<string>({
      pull(controller) {
        controller.enqueue("chunk");
      },
      cancel,
    });
    const stream = IterableReadableStream.fromReadableStream(source);
    await stream.cancel("consumer went away");
    expect(cancel).toHaveBeenCalledWith("consumer went away");
  });

  test("propagates errors from the source stream", async () => {
    let pulls = 0;
    const source = new ReadableStream<string>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue("a");
        } else {
          controller.error(new Error("source failed"));
        }
      },
    });
    const received: string[] = [];
    await expect(async () => {
      for await (const chunk of IterableReadableStream.fromReadableStream(
        source
      )) {
        received.push(chunk);
      }
    }).rejects.toThrow("source failed");
    expect(received).toEqual(["a"]);
  });
});
