import { test, expect } from "vitest";

import { InMemoryCache } from "../caches/index.js";
import { FakeListChatModel } from "../utils/testing/index.js";

test("InMemoryCache", async () => {
  const cache = new InMemoryCache();
  await cache.update("foo", "bar", [{ text: "baz" }]);
  expect(await cache.lookup("foo", "bar")).toEqual([{ text: "baz" }]);
});

test("model cache key ignores abort signal and timeout", async () => {
  const model = new FakeListChatModel({
    responses: ["answer-1", "answer-2", "answer-3"],
    cache: new InMemoryCache(),
  });

  const first = await model.invoke("same prompt");
  const withSignal = await model.invoke("same prompt", {
    signal: new AbortController().signal,
  });
  const withTimeout = await model.invoke("same prompt", { timeout: 10_000 });

  expect(first.content).toBe("answer-1");
  expect(withSignal.content).toBe("answer-1");
  expect(withTimeout.content).toBe("answer-1");
});
