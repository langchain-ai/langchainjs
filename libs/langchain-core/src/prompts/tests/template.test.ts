import { expect, test, describe } from "vitest";
import { interpolateFString } from "../template.js";

describe.each([
  ["{foo}", { foo: "bar" }, "bar"],
  ["pre{foo}post", { foo: "bar" }, "prebarpost"],
  ["{{pre{foo}post}}", { foo: "bar" }, "{prebarpost}"],
  ["text", {}, "text"],
  ["}}{{", {}, "}{"],
  ["{first}_{second}", { first: "foo", second: "bar" }, "foo_bar"],
])("Valid f-string", (template, variables, result) => {
  test(`Interpolation works: ${template}`, () => {
    expect(interpolateFString(template, variables)).toBe(result);
  });
});

describe.each([
  ["{", {}],
  ["}", {}],
  ["{foo", {}],
  ["foo}", {}],
])("Invalid f-string", (template, variables) => {
  test(`Interpolation throws: ${template}`, () => {
    expect(() => interpolateFString(template, variables)).toThrow();
  });
});

describe.each([
  ["{constructor}", "constructor"],
  ["{__proto__}", "__proto__"],
  ["{toString}", "toString"],
])("F-string variable inherited from the prototype", (template, name) => {
  test(`Interpolation throws: ${template}`, () => {
    expect(() => interpolateFString(template, {})).toThrow(
      `(f-string) Missing value for input ${name}`
    );
  });
});

test("Interpolation still reads an own value that shadows a prototype property", () => {
  expect(interpolateFString("{constructor}", { constructor: "mine" })).toBe(
    "mine"
  );
});
