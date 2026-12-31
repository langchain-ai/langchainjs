import { test, expect } from "vitest";
import { ContentBlock } from "../../messages/index.js";
import { InMemoryCache } from "../index.js";

test("InMemoryCache works", async () => {
  const cache = new InMemoryCache();

  await cache.update("prompt", "key1", [
    {
      text: "text1",
    },
  ]);

  const result = await cache.lookup("prompt", "key1");
  expect(result).toBeDefined();
  if (!result) {
    return;
  }
  expect(result[0].text).toBe("text1");
});

test("InMemoryCache works with complex message types", async () => {
  const cache = new InMemoryCache<ContentBlock[]>();

  await cache.update("prompt", "key1", [
    {
      type: "text",
      text: "text1",
    },
  ]);

  const result = await cache.lookup("prompt", "key1");
  expect(result).toBeDefined();
  if (!result) {
    return;
  }
  expect(result[0]).toEqual({
    type: "text",
    text: "text1",
  });
});

test("InMemoryCache handles default key encoder", async () => {
  const cache = new InMemoryCache();

  await cache.update("prompt1", "key1", [
    {
      text: "text1",
    },
  ]);

  // expect this to call console.warn about SHA-1 usage
  const result = await cache.lookup("prompt1", "key1");

  expect(result).toBeDefined();
});

test("InMemoryCache handles custom key encoder", async () => {
  const cache = new InMemoryCache();

  // use fancy hashing algorithm to encode the key :)
  cache.makeDefaultKeyEncoder((prompt, key) => `${prompt}###${key}`);

  // expect custom key encoder not to call console.warn
  await cache.update("prompt1", "key1", [
    {
      text: "text1",
    },
  ]);

  const result1 = await cache.lookup("prompt1", "key1");
  expect(result1).toBeDefined();
  if (!result1) {
    return;
  }
  expect(result1[0].text).toBe("text1");
});

test("InMemoryCache does not mix up prompt and key boundaries", async () => {
  const cache = new InMemoryCache();

  await cache.update("a_b", "c", [{ text: "first" }]);

  // "a" + "b_c" joins to the same string as "a_b" + "c" with a "_" separator,
  // so these two lookups must not return the entry stored above.
  expect(await cache.lookup("a", "b_c")).toBeNull();
  const result = await cache.lookup("a_b", "c");
  expect(result?.[0].text).toBe("first");
});
