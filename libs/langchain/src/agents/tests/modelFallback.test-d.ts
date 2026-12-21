import { expectTypeOf, test } from "vitest";

import { modelFallbackMiddleware } from "../../index.js";

test("model fallback config infers the predicate parameter as Error", () => {
  modelFallbackMiddleware({
    fallbackModels: ["openai:gpt-6.1-terra"],
    fallbackOn: (error) => {
      expectTypeOf(error).toEqualTypeOf<Error>();
      return error.name === "TimeoutError";
    },
  });
});
