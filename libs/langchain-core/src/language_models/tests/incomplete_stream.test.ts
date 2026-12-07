import { describe, test, expect } from "vitest";
import { AIMessageChunk } from "../../messages/ai.js";
import type { BaseMessage } from "../../messages/base.js";
import { ChatGenerationChunk, type ChatResult } from "../../outputs.js";
import { BaseCallbackHandler } from "../../callbacks/base.js";
import { getRetryable, IncompleteStreamError } from "../../errors/index.js";
import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BaseChatModelParams,
} from "../chat_models.js";

/** Streams "Hello" in two chunks, then an optional finish chunk. */
class FakeStreamModel extends BaseChatModel {
  finish?: Record<string, unknown>;

  constructor(
    fields: BaseChatModelParams & { finish?: Record<string, unknown> } = {}
  ) {
    super(fields);
    this.finish = fields.finish;
  }

  _llmType() {
    return "fake-incomplete-stream";
  }

  async _generate(): Promise<ChatResult> {
    throw new Error("not used");
  }

  async *_streamResponseChunks(
    _messages: BaseMessage[],
    _options: BaseChatModelCallOptions
  ): AsyncGenerator<ChatGenerationChunk> {
    for (const text of ["Hel", "lo"]) {
      yield new ChatGenerationChunk({
        text,
        message: new AIMessageChunk({ content: text }),
      });
    }
    if (this.finish) {
      yield new ChatGenerationChunk({
        text: "",
        message: new AIMessageChunk({ content: "" }),
        generationInfo: { ...this.finish },
      });
    }
  }
}

/** An integration that turns the check on unless the user turns it off. */
class FinishByDefaultModel extends FakeStreamModel {
  protected _requiresFinishSignal(): boolean {
    return this.requireFinishSignal !== false;
  }
}

class PreferStreamingHandler extends BaseCallbackHandler {
  name = "prefer-streaming";

  lc_prefer_streaming = true;
}

class PreferStreamEventsHandler extends BaseCallbackHandler {
  name = "prefer-stream-events";

  lc_prefer_chat_model_stream_events = true;
}

type Call = (model: BaseChatModel) => Promise<string>;

const calls: Record<string, Call> = {
  stream: async (model) => {
    let text = "";
    for await (const chunk of await model.stream("hi")) text += chunk.text;
    return text;
  },
  "invoke with a streaming handler": async (model) =>
    (await model.invoke("hi", { callbacks: [new PreferStreamingHandler()] }))
      .text,
  "invoke with a stream-events handler": async (model) =>
    (
      await model.invoke("hi", {
        callbacks: [new PreferStreamEventsHandler()],
      })
    ).text,
  streamEvents: async (model) => (await model.streamEvents("hi")).text,
};

describe("requireFinishSignal", () => {
  describe.each(Object.entries(calls))("%s", (_name, call) => {
    test("throws when the stream ends without a finish signal", async () => {
      const model = new FakeStreamModel({ requireFinishSignal: true });
      await expect(call(model)).rejects.toThrow(IncompleteStreamError);
    });

    test("passes when a chunk carries a finish reason", async () => {
      const model = new FakeStreamModel({
        requireFinishSignal: true,
        finish: { finish_reason: "stop" },
      });
      await expect(call(model)).resolves.toBe("Hello");
    });

    test("is off by default", async () => {
      await expect(call(new FakeStreamModel())).resolves.toBe("Hello");
    });
  });

  test.each([
    { normalized_finish_reason: "stop" },
    { finish_state: "complete" },
  ])("counts %o as a finish signal", async (finish) => {
    const model = new FakeStreamModel({ requireFinishSignal: true, finish });
    await expect(calls.stream(model)).resolves.toBe("Hello");
  });

  test("an integration default can be turned off", async () => {
    await expect(calls.stream(new FinishByDefaultModel())).rejects.toThrow(
      IncompleteStreamError
    );
    const model = new FinishByDefaultModel({ requireFinishSignal: false });
    await expect(calls.stream(model)).resolves.toBe("Hello");
  });

  test("the error is retryable and keeps the partial message", async () => {
    const model = new FakeStreamModel({ requireFinishSignal: true });
    const error = await calls["invoke with a streaming handler"](model).catch(
      (err: unknown) => err
    );
    expect(IncompleteStreamError.isInstance(error)).toBe(true);
    expect(getRetryable(error)).toBe(true);
    expect((error as IncompleteStreamError).rawMessage?.text).toBe("Hello");
  });
});
