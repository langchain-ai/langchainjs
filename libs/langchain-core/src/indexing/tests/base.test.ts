import { expect, test } from "vitest";
import { Document } from "../../documents/document.js";
import { _HashedDocument } from "../base.js";

const hashed = (metadata: Record<string, unknown>, content = "same text") =>
  _HashedDocument.fromDocument(
    new Document({ pageContent: content, metadata })
  );

test("metadata that differs only inside a nested object gets its own uid", () => {
  // `JSON.stringify(data, Object.keys(data).sort())` is a key whitelist, not an ordering:
  // only top-level keys survived, so `source: { page: 1 }` and `source: { page: 2 }` were
  // both hashed as `{"source":{}}` and the second document was treated as unchanged by
  // `index()` — it was never added to the store.
  const first = hashed({ source: { page: 1 } });
  const second = hashed({ source: { page: 2 } });
  expect(first.metadataHash).not.toEqual(second.metadataHash);
  expect(first.uid).not.toEqual(second.uid);
});

test("metadata with the same values in a different key order hashes the same", () => {
  const first = hashed({ source: "a", page: 1 });
  const second = hashed({ page: 1, source: "a" });
  expect(first.metadataHash).toEqual(second.metadataHash);
  expect(first.uid).toEqual(second.uid);
});
