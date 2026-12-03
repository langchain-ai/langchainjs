import { test, expect, describe } from "vitest";
import { Document } from "../../documents/document.js";
import { FunctionalTranslator } from "../functional.js";
import {
  Comparators,
  Comparison,
  Operation,
  Visitor,
} from "../ir.js";

describe("FunctionalTranslator", () => {
  const translator = new FunctionalTranslator();

  describe("getAllowedComparatorsForType", () => {
    test("string", () => {
      expect(translator.getAllowedComparatorsForType("string")).toEqual([
        Comparators.eq,
        Comparators.ne,
        Comparators.gt,
        Comparators.gte,
        Comparators.lt,
        Comparators.lte,
      ]);
    });
    test("number", () => {
      expect(translator.getAllowedComparatorsForType("number")).toEqual([
        Comparators.eq,
        Comparators.ne,
        Comparators.gt,
        Comparators.gte,
        Comparators.lt,
        Comparators.lte,
      ]);
    });
    test("boolean", () => {
      expect(translator.getAllowedComparatorsForType("boolean")).toEqual([
        Comparators.eq,
        Comparators.ne,
      ]);
    });
    test("unsupported", () => {
      expect(() =>
        translator.getAllowedComparatorsForType("unsupported")
      ).toThrow("Unsupported data type: unsupported");
    });
  });

  describe("visitComparison", () => {
    describe("returns true or false for valid comparisons", () => {
      const attributesByType = {
        string: "stringValue",
        number: "numberValue",
        boolean: "booleanValue",
      };

      const inputValuesByAttribute: {
        [key in string]: string | number | boolean;
      } = {
        stringValue: "value",
        numberValue: 1,
        booleanValue: true,
      };

      // documents that will match against the comparison
      const validDocumentsByComparator: {
        [key in string]: Document<Record<string, unknown>>[];
      } = {
        [Comparators.eq]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "value",
              numberValue: 1,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.ne]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "not-value",
              numberValue: 0,
              booleanValue: false,
            },
          }),
        ],
        [Comparators.gt]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "valueee",
              numberValue: 2,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.gte]: [
          // test for greater than
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "valueee",
              numberValue: 2,
              booleanValue: true,
            },
          }),
          // test for equal to
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "value",
              numberValue: 1,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.lt]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "val",
              numberValue: 0,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.lte]: [
          // test for less than
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "val",
              numberValue: 0,
              booleanValue: true,
            },
          }),
          // test for equal to
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "value",
              numberValue: 1,
              booleanValue: true,
            },
          }),
        ],
      };

      // documents that will not match against the comparison
      const invalidDocumentsByComparator: {
        [key in string]: Document<Record<string, unknown>>[];
      } = {
        [Comparators.eq]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "not-value",
              numberValue: 0,
              booleanValue: false,
            },
          }),
        ],
        [Comparators.ne]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "value",
              numberValue: 1,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.gt]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "value",
              numberValue: 1,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.gte]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "val",
              numberValue: 0,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.lt]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "valueee",
              numberValue: 2,
              booleanValue: true,
            },
          }),
        ],
        [Comparators.lte]: [
          new Document({
            pageContent: "",
            metadata: {
              stringValue: "valueee",
              numberValue: 2,
              booleanValue: true,
            },
          }),
        ],
      };

      function generateComparatorTestsForType(
        type: "string" | "number" | "boolean"
      ) {
        const comparators = translator.getAllowedComparatorsForType(type);
        for (const comparator of comparators) {
          const attribute = attributesByType[type];
          const value = inputValuesByAttribute[attribute];
          const validDocuments = validDocumentsByComparator[comparator];
          for (const validDocument of validDocuments) {
            test(`${value} -> ${comparator} -> ${validDocument.metadata[attribute]}`, () => {
              const comparison = translator.visitComparison({
                attribute,
                comparator,
                value,
                exprName: "Comparison",
                accept: (visitor: Visitor) => visitor,
              });
              const result = comparison(validDocument);
              expect(result).toBeTruthy();
            });
          }
          const invalidDocuments = invalidDocumentsByComparator[comparator];
          for (const invalidDocument of invalidDocuments) {
            test(`${value} -> ${comparator} -> ${invalidDocument.metadata[attribute]}`, () => {
              const comparison = translator.visitComparison({
                attribute,
                comparator,
                value,
                exprName: "Comparison",
                accept: (visitor: Visitor) => visitor,
              });
              const result = comparison(invalidDocument);
              expect(result).toBeFalsy();
            });
          }
        }
      }

      generateComparatorTestsForType("string");
      generateComparatorTestsForType("number");
      generateComparatorTestsForType("boolean");
    });
  });
});

describe("visitOperation", () => {
  const translator = new FunctionalTranslator();
  const scifi2000 = new Document({
    pageContent: "x",
    metadata: { genre: "scifi", year: 2000 },
  });
  const comedy2000 = new Document({
    pageContent: "y",
    metadata: { genre: "comedy", year: 2000 },
  });

  test("an or filter matches a document that satisfies one of its comparisons", () => {
    // `reduce(..., true)` seeded `or` with its absorbing value, so every document matched:
    // a query for comedies released in 1999 returned the entire index.
    const filter = translator.visitOperation(
      new Operation("or", [
        new Comparison("eq", "genre", "comedy"),
        new Comparison("eq", "year", 1999),
      ])
    ) as (document: Document) => boolean;
    expect(filter(comedy2000)).toBe(true);
    expect(filter(scifi2000)).toBe(false);
  });

  test("an and filter still requires every one of its comparisons", () => {
    const filter = translator.visitOperation(
      new Operation("and", [
        new Comparison("eq", "genre", "comedy"),
        new Comparison("eq", "year", 1999),
      ])
    ) as (document: Document) => boolean;
    expect(filter(comedy2000)).toBe(false);
  });
});
