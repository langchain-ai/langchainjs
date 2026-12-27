/* oxlint-disable @typescript-eslint/no-explicit-any */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  MockInstance,
  test,
  vi,
} from "vitest";
import * as z from "zod";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import {
  ChatGoogle,
  ChatGoogleParams,
  GoogleRequestLogger,
  GoogleRequestRecorder,
} from "../../index.js";
import {
  ChatGoogle as ChatGoogleNode,
  ChatGoogleParams as ChatGoogleNodeParams,
} from "../../node.js";
import { getEnvironmentVariable } from "@langchain/core/utils/env";
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
  BaseMessageChunk,
  ContentBlock,
  HumanMessage,
  HumanMessageChunk,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { BaseLanguageModelInput } from "@langchain/core/language_models/base";
import { ChatPromptValue } from "@langchain/core/prompt_values";
import { tool } from "@langchain/core/tools";
import type { Gemini } from "../types.js";
import { convertMessagesToGeminiContents } from "../../converters/generate_content/messages.js";
import { convertMessagesToInteractionsInput } from "../../converters/interactions/messages.js";
import { Runnable } from "@langchain/core/runnables";
import { InteropZodType } from "@langchain/core/utils/types";
import { concat } from "@langchain/core/utils/stream";
import fs from "fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { exec } from "node:child_process";
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from "@langchain/core/prompts";
import type { ToolChoice } from "@langchain/core/language_models/chat_models";
import type { LLMResult } from "@langchain/core/outputs";

/**
 * Builds the callback handler list for integration tests.
 * Always includes a GoogleRequestRecorder for programmatic assertions.
 * Optionally includes a GoogleRequestLogger for console output when
 * the GOOGLE_LOG_REQUESTS env var is set (e.g. GOOGLE_LOG_REQUESTS=1,
 * or a larger number such as GOOGLE_LOG_REQUESTS=200 to raise shortenStringLength).
 */
function buildTestCallbacks(
  recorder: GoogleRequestRecorder
): BaseCallbackHandler[] {
  const cbs: BaseCallbackHandler[] = [recorder];
  if (process.env.GOOGLE_LOG_REQUESTS) {
    const logger = new GoogleRequestLogger();
    const maxLen = Number(process.env.GOOGLE_LOG_REQUESTS);
    if (Number.isFinite(maxLen) && maxLen > logger.shortenStringLength) {
      logger.shortenStringLength = maxLen;
    }
    cbs.push(logger);
  }
  return cbs;
}

type ModelInfoConfig = {
  desc?: string; // Description
  node?: boolean;
  useApiKey?: boolean; // Should we set the API key from TEST_API_KEY
  useCredentials?: boolean; // Should we set the credentials from TEST_CREDENTIALS
  only?: boolean;
  skip?: boolean;
  delay?: number;
  isThinking?: boolean; // Is this a thinking model?
  isImage?: boolean; // Is this an image generation model?
  hasImageThoughts?: boolean; // Is this an image model that has thinking output?
  hasImageEditFeatures?: boolean; // Supports transparent background, upscale, and masked editing?
  isTts?: boolean; // Is this a TTS model?
  isAudio?: boolean; // Is this an audio generation model?
  hasAudioEditFeatures?: boolean; // Supports instrumental audio reference inputs and multi-turn audio editing?
};

type DefaultGoogleParams = Omit<
  ChatGoogleParams | ChatGoogleNodeParams,
  "model"
>;

type ModelInfo = {
  model: string;
  defaultGoogleParams?: DefaultGoogleParams;
  testConfig?: ModelInfoConfig;
};

const allModelInfo: ModelInfo[] = [
  {
    model: "gemini-2.5-flash-lite",
    // AI Studio: Officially not deprecated for existing projects
    // GCP: Retired: 20 Oct 2026
  },
  {
    model: "gemini-2.5-flash",
    // Deprecated
    // AI Studio: Redirected to Gemini 3.8 Flash: 1 Dec 2026
    // GCP: Retired: 20 Oct 2026
    testConfig: {},
  },
  {
    model: "gemini-2.5-pro",
    // Deprecated
    // AI Studio: Redirected to Gemini 3.8 Flash: 1 Dec 2026
    // GCP: Retired: 20 Oct 2026
  },
  {
    model: "gemini-3.1-flash-lite",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.1-pro-preview",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.5-flash",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.5-flash-lite",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.6-flash",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.7-flash",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-3.8-flash",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-4-argon",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-4-carbon",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-4-hydrogen",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-4-neon",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-helium",
    testConfig: {
      isThinking: true,
    },
  },
  {
    model: "gemini-2.5-flash-image",
    testConfig: {
      isImage: true,
    },
  },
  {
    model: "gemini-3-pro-image",
    testConfig: {
      isImage: true,
      hasImageThoughts: true,
    },
  },
  {
    model: "gemini-3.1-flash-image",
    testConfig: {
      isImage: true,
      hasImageThoughts: true,
    },
  },
  {
    model: "gemini-3.1-flash-lite-image",
    testConfig: {
      isImage: true,
      hasImageThoughts: true,
    },
  },
  {
    model: "gemini-nano-banana-3",
    testConfig: {
      isImage: true,
      hasImageThoughts: true,
      hasImageEditFeatures: true,
    },
  },
  {
    model: "gemini-2.5-flash-preview-tts",
    testConfig: {
      isTts: true,
      skip: true,
    },
  },
  {
    model: "gemini-2.5-pro-preview-tts",
    testConfig: {
      isTts: true,
      skip: true,
    },
  },
  {
    model: "gemini-3.1-flash-tts-preview",
    testConfig: {
      isTts: true,
    },
  },
  {
    model: "lyria-3-clip-preview",
    testConfig: {
      isAudio: true,
      skip: true,
    },
  },
  {
    model: "lyria-3-pro-preview",
    testConfig: {
      isAudio: true,
      skip: true,
    },
  },
  {
    model: "lyria-3.5",
    testConfig: {
      isAudio: true,
    },
  },
  {
    model: "lyria-4",
    testConfig: {
      isAudio: true,
      hasAudioEditFeatures: true,
    },
  },
];

type ModelInfoTest = (modelInfo: ModelInfo) => boolean;

function filterTestableModels(
  filters?: ModelInfoTest | ModelInfoTest[]
): ModelInfo[] {
  // Add all the explansion info to every model
  const expandedModelInfo = expandAllModelInfo();

  // If any of them have "only: true", then we use just those
  const modelsWithOnly = expandedModelInfo.filter(
    (modelInfo) => modelInfo.testConfig?.only === true
  );

  const startingModels =
    modelsWithOnly.length > 0 ? modelsWithOnly : expandedModelInfo;

  // If anything has "skip: true" set, remove those
  const skippedModels = startingModels.filter(
    (modelInfo) => modelInfo.testConfig?.skip !== true
  );

  // Apply any specific models.
  let filteredModels = skippedModels;
  if (filters) {
    const allFilters = Array.isArray(filters) ? filters : [filters];
    allFilters.forEach((filter: ModelInfoTest) => {
      filteredModels = filteredModels.filter(filter);
    });
  }

  return filteredModels;
}

// These are added to every element in `allModelInfo`
const expansionInfo: Partial<ModelInfo>[] = [
  {
    testConfig: {
      desc: "AI Studio - Generate",
      useApiKey: true,
    },
  },
  {
    testConfig: {
      desc: "Vertex - Generate",
      node: true,
    },
  },
  {
    testConfig: {
      desc: "Vertex Express - Generate",
      useApiKey: true,
      node: true,
      skip: true,
    },
  },
  {
    testConfig: {
      desc: "AI Studio - Interactions",
      useApiKey: true,
    },
    defaultGoogleParams: {
      apiHandler: "interactions",
    },
  },
  {
    testConfig: {
      desc: "Vertex - Interactions",
      node: true,
    },
    defaultGoogleParams: {
      apiHandler: "interactions",
    },
  },
];

function expandAllModelInfo(): ModelInfo[] {
  const ret: ModelInfo[] = [];

  allModelInfo.forEach((modelInfo: ModelInfo) => {
    expansionInfo.forEach((addl: Partial<ModelInfo>) => {
      const newInfo: ModelInfo = {
        model: modelInfo.model,
        defaultGoogleParams: modelInfo.defaultGoogleParams,
        testConfig: modelInfo.testConfig ?? {},
      };

      if (addl.defaultGoogleParams) {
        newInfo.defaultGoogleParams = {
          ...addl.defaultGoogleParams,
          ...newInfo.defaultGoogleParams,
        };
      }
      if (addl.testConfig) {
        newInfo.testConfig = {
          ...addl.testConfig,
          ...newInfo.testConfig,
        };
      }
      ret.push(newInfo);
    });
  });

  return ret;
}

function wrapInWavHeader(
  buffer: Buffer,
  sampleRate = 24000
): Buffer<ArrayBuffer> {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = buffer.length;
  const headerSize = 44;
  const totalSize = headerSize + dataSize - 8;

  const header = Buffer.alloc(headerSize);
  let offset = 0;

  // RIFF chunk
  header.write("RIFF", offset);
  offset += 4;
  header.writeUInt32LE(totalSize, offset);
  offset += 4;
  header.write("WAVE", offset);
  offset += 4;

  // fmt sub-chunk
  header.write("fmt ", offset);
  offset += 4;
  header.writeUInt32LE(16, offset); // Subchunk1Size (16 for PCM)
  offset += 4;
  header.writeUInt16LE(1, offset); // AudioFormat (1 for PCM)
  offset += 2;
  header.writeUInt16LE(numChannels, offset);
  offset += 2;
  header.writeUInt32LE(sampleRate, offset);
  offset += 4;
  header.writeUInt32LE(byteRate, offset);
  offset += 4;
  header.writeUInt16LE(blockAlign, offset);
  offset += 2;
  header.writeUInt16LE(bitsPerSample, offset);
  offset += 2;

  // data sub-chunk
  header.write("data", offset);
  offset += 4;
  header.writeUInt32LE(dataSize, offset);
  offset += 4;

  return Buffer.concat([header, buffer]);
}

async function openFileCommon(
  block: ContentBlock.Multimodal.File,
  testSeq: number,
  imageSeq: number
) {
  if (!block.data) {
    return;
  }
  const buffer = Buffer.from(block.data as string, "base64");
  const fullMimeType = block.mimeType ?? "";
  const mimeType = fullMimeType.split(";")[0].trim().toLowerCase();
  const basename = `langchain-gemini-test-${Date.now()}-${testSeq}-${imageSeq}`;

  let outBuffer = buffer;
  let ext = "bin";
  const parts = mimeType.split("/");
  if (parts.length === 2) {
    ext = parts[1];
  }
  if (mimeType === "audio/l16") {
    ext = "wav";
    outBuffer = wrapInWavHeader(buffer);
  }

  const filePath = path.join(os.tmpdir(), `${basename}.${ext}`);
  await fs.writeFile(filePath, outBuffer);
  if (process.env.GOOGLE_LOG_REQUESTS) {
    console.log(`Saved file ${filePath}`);
  } else if (mimeType.startsWith("audio/")) {
    exec(`afplay "${filePath}"`);
  } else {
    exec(`open "${filePath}"`);
  }
}

function propSum(o: Record<string, number>): number {
  if (typeof o !== "object") {
    return 0;
  }
  return Object.keys(o)
    .map((key) => o[key])
    .reduce((acc, val) => acc + val);
}

const weatherTool = tool(
  (_) => ({
    temp: 21,
  }),
  {
    name: "get_weather",
    description:
      "Get the weather of a specific location and return the temperature in Celsius.",
    schema: z.object({
      location: z.string().describe("The name of city to get the weather for."),
    }),
  }
);

const nullishWeatherTool = tool(
  (_) => ({
    temp: 21,
  }),
  {
    name: "get_nullish_weather",
    description:
      "Get the weather of a specific location and return the temperature in Celsius.",
    schema: z.object({
      location: z
        .string()
        .nullish()
        .describe("The name of city to get the weather for."),
    }),
  }
);

const calculatorTool = tool((_) => "no-op", {
  name: "calculator",
  description: "Calculate the result of a math expression.",
  schema: z.object({
    expression: z.string().describe("The math expression to calculate."),
  }),
});

const readPages = tool(async ({ fileId }) => `page text for ${fileId}`, {
  name: "read_document_pages",
  description: "Read pages of a document.",
  schema: z.object({ fileId: z.string() }),
});

const activeWarnSpies = new Set<(...args: any[]) => void>();
let sharedConsoleWarnSpy: MockInstance<any> | undefined;

function acquireWarnSpy(): MockInstance<any> {
  const localSpy = vi.fn();
  activeWarnSpies.add(localSpy);
  if (!sharedConsoleWarnSpy) {
    const originalWarn = global.console.warn.bind(global.console);
    sharedConsoleWarnSpy = vi
      .spyOn(global.console, "warn")
      .mockImplementation((...args: any[]) => {
        for (const spy of activeWarnSpies) {
          spy(...args);
        }
        originalWarn(...args);
      });
  }
  return localSpy;
}

function releaseWarnSpy(spy?: MockInstance<any>): void {
  if (spy) {
    activeWarnSpies.delete(spy as unknown as (...args: any[]) => void);
  }
  if (activeWarnSpies.size === 0 && sharedConsoleWarnSpy) {
    sharedConsoleWarnSpy.mockRestore();
    sharedConsoleWarnSpy = undefined;
  }
}

type SequentialTestCallable = {
  (
    name: string,
    fn: () => Promise<void> | void,
    timeout?: number
  ): ReturnType<typeof test>;
  (
    name: string,
    options: Record<string, any>,
    fn: () => Promise<void> | void
  ): ReturnType<typeof test>;
};

function wrapSequentialCallable(target: any): SequentialTestCallable {
  return (
    name: string,
    fnOrOptions: (() => Promise<void> | void) | Record<string, any>,
    timeoutOrFn?: number | (() => Promise<void> | void)
  ) => {
    if (typeof fnOrOptions === "function") {
      const options =
        typeof timeoutOrFn === "number"
          ? { concurrent: false, timeout: timeoutOrFn }
          : { concurrent: false };
      return target(name, options, fnOrOptions);
    }
    return target(
      name,
      { concurrent: false, ...fnOrOptions },
      timeoutOrFn as () => Promise<void> | void
    );
  };
}

const sequentialTest = Object.assign(wrapSequentialCallable(test), {
  only: wrapSequentialCallable(test.only),
  skip: wrapSequentialCallable(test.skip),
  runIf: (condition: boolean) => wrapSequentialCallable(test.runIf(condition)),
  skipIf: (condition: boolean) =>
    wrapSequentialCallable(test.skipIf(condition)),
  each:
    <T>(cases: ReadonlyArray<T>) =>
    (name: string, fn: (arg: T) => Promise<void> | void, timeout?: number) => {
      const options =
        typeof timeout === "number"
          ? { concurrent: false, timeout }
          : { concurrent: false };
      return test.each(cases)(name, options, fn as any);
    },
});

const coreModelInfo: ModelInfo[] = filterTestableModels([
  (modelInfo: ModelInfo) => !modelInfo.testConfig?.isImage,
  (modelInfo: ModelInfo) => !modelInfo.testConfig?.isTts,
]);
describe.concurrent.each(coreModelInfo)(
  "Google Core ($model) $testConfig.desc",
  ({ model, defaultGoogleParams, testConfig }: ModelInfo) => {
    const test = sequentialTest;
    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];
    let isInteractions = defaultGoogleParams?.apiHandler === "interactions";

    let warnSpy: MockInstance<any>;

    function newChatGoogle(
      fields?: DefaultGoogleParams
    ): ChatGoogle | ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const configParams:
        | ChatGoogleParams
        | ChatGoogleNodeParams
        | Record<string, any> = {};
      const useNode = testConfig?.node ?? false;
      const useApiKey = testConfig?.useApiKey ?? !useNode;
      if (useApiKey) {
        configParams.apiKey = getEnvironmentVariable("TEST_API_KEY");
      }

      const params = {
        model,
        callbacks,
        ...configParams,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      isInteractions = params.apiHandler === "interactions";
      if (useNode) {
        return new ChatGoogleNode(params);
      } else {
        return new ChatGoogle(params);
      }
    }

    beforeEach(async () => {
      warnSpy = acquireWarnSpy();
      const delay = testConfig?.delay ?? 0;
      if (delay) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    });

    afterEach(() => {
      releaseWarnSpy(warnSpy);
    });

    test("invoke", async () => {
      const llm = newChatGoogle();
      const result = await llm.invoke("What is 1 + 1?");

      expect(AIMessage.isInstance(result)).to.equal(true);

      expect(result.text as string).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);

      expect(Array.isArray(result.contentBlocks)).to.equal(true);
      expect(result.contentBlocks.length).to.equal(1);

      const contentBlock = result.contentBlocks[0];
      expect(contentBlock.type).to.equal("text");
      expect(contentBlock.text).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);

      expect(result.response_metadata.serviceTier).toEqual("standard");
    });

    test.runIf(testConfig?.node === true && model === "gemini-2.5-flash")(
      "invoke from the Vertex multi-region endpoint",
      async () => {
        const llm = newChatGoogle({
          platformType: "gcp",
          location: "eu",
        });

        await llm.invoke("What is 1 + 1?");

        expect(recorder.request?.url).toContain(
          "https://aiplatform.eu.rep.googleapis.com/"
        );
      }
    );

    test("invoke seed", async () => {
      const llm = newChatGoogle({
        seed: 6,
      });
      const result = await llm.invoke("What is 1 + 1?");

      expect(AIMessage.isInstance(result)).to.equal(true);

      expect(result.content as string).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);

      expect(Array.isArray(result.contentBlocks)).to.equal(true);
      expect(result.contentBlocks.length).to.equal(1);

      const contentBlock = result.contentBlocks[0];
      expect(contentBlock.type).to.equal("text");
      expect(contentBlock.text).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);
    });

    test("invoke token count usage_metadata", async () => {
      const model = newChatGoogle();
      const res: AIMessageChunk = await model.invoke(
        "Why is the sky blue? Be concise."
      );
      expect(res?.usage_metadata).toBeDefined();
      if (!res?.usage_metadata) {
        return;
      }
      expect(res.usage_metadata.input_tokens).toBeGreaterThan(1);
      expect(res.usage_metadata.output_tokens).toBeGreaterThan(1);
      expect(res.usage_metadata.total_tokens).toBe(
        res.usage_metadata.input_tokens + res.usage_metadata.output_tokens
      );
    });

    test("stream", async () => {
      const model = newChatGoogle();
      const input: BaseLanguageModelInput = new ChatPromptValue([
        new SystemMessage(
          "You will reply to all requests with as much detail as you can."
        ),
        new HumanMessage(
          "What is the answer to life, the universe, and everything?"
        ),
      ]);
      const res = await model.stream(input);
      const resArray: BaseMessageChunk[] = [];
      for await (const chunk of res) {
        resArray.push(chunk);
      }
      expect(resArray).toBeDefined();
      expect(resArray.length).toBeGreaterThanOrEqual(1);

      // resArray.forEach((chunk, index) => {
      // })

      const firstChunk = resArray[0];
      expect(firstChunk).toBeDefined();
      expect(firstChunk.response_metadata).not.toHaveProperty("usage_metadata");

      const lastChunk = resArray[resArray.length - 1];
      expect(lastChunk).toBeDefined();
      expect(lastChunk.type).toEqual("ai");
      expect(lastChunk).toHaveProperty("usage_metadata");

      expect(warnSpy).not.toHaveBeenCalled();
    });

    test("streaming parameter", async () => {
      const modelWithStreaming = newChatGoogle({
        streaming: true,
      });

      const msg = "Why is the sky blue? Be verbose.";

      let totalTokenCount = 0;
      let tokensString = "";
      const result = await modelWithStreaming.invoke(msg, {
        callbacks: [
          ...callbacks,
          {
            handleLLMNewToken: (tok) => {
              totalTokenCount += 1;
              tokensString += tok;
            },
          },
        ],
      });

      expect(result).toBeDefined();
      expect(result.content).toBe(tokensString);

      expect(totalTokenCount).toBeGreaterThan(1);
    });

    test("stream token count usage_metadata", async () => {
      const model = newChatGoogle();
      let res: AIMessageChunk | null = null;
      for await (const chunk of await model.stream(
        "Why is the sky blue? Be concise."
      )) {
        if (!res) {
          res = chunk;
        } else {
          res = res.concat(chunk);
        }
      }

      expect(res?.usage_metadata).toBeDefined();
      if (!res?.usage_metadata) {
        return;
      }
      expect(res.usage_metadata.input_tokens).toBeGreaterThan(1);
      expect(res.usage_metadata.output_tokens).toBeGreaterThan(1);
      expect(res.usage_metadata.total_tokens).toBe(
        res.usage_metadata.input_tokens + res.usage_metadata.output_tokens
      );
    });

    test("streamUsage false excludes token usage", async () => {
      const model = newChatGoogle({
        temperature: 0,
        streamUsage: false,
      });
      let res: AIMessageChunk | null = null;
      for await (const chunk of await model.stream(
        "Why is the sky blue? Be concise."
      )) {
        if (!res) {
          res = chunk;
        } else {
          res = res.concat(chunk);
        }
      }

      expect(res?.usage_metadata).not.toBeDefined();
    });

    test("function", async () => {
      const tools = [weatherTool];
      const llm: Runnable = newChatGoogle().bindTools(tools);
      const result = await llm.invoke("What is the weather in New York?");
      expect(Array.isArray(result.tool_calls)).toBeTruthy();
      expect(result.tool_calls).toHaveLength(1);
      const call = result.tool_calls[0];
      expect(call).toHaveProperty("type");
      expect(call.type).toBe("tool_call");
      expect(call).toHaveProperty("name");
      expect(call.name).toBe("get_weather");
      expect(call).toHaveProperty("args");
      expect(typeof call.args).toBe("object");
      expect(call.args).toHaveProperty("location");
      expect(call.args.location).toBe("New York");
    });

    test("function conversation", async () => {
      const tools = [weatherTool];
      const llm = newChatGoogle().bindTools(tools);
      const history: BaseMessage[] = [
        new HumanMessage("What is the weather in New York?"),
      ];
      const result1 = await llm.invoke(history);
      history.push(result1);

      const toolCalls = result1.tool_calls!;
      const toolCall = toolCalls[0];
      const toolMessage = await weatherTool.invoke(toolCall);
      history.push(toolMessage);

      const result2 = await llm.invoke(history);

      expect(result2.content).toMatch(/21/);
    });

    test("function conversation multi-round", async () => {
      const tools = [weatherTool];
      const llm = newChatGoogle().bindTools(tools);
      const history: BaseMessage[] = [
        new HumanMessage("What is the weather in New York?"),
      ];
      const result1 = await llm.invoke(history);
      history.push(result1);

      const toolCalls = result1.tool_calls!;
      const toolCall = toolCalls[0];
      const toolMessage = await weatherTool.invoke(toolCall);
      history.push(toolMessage);

      const result2 = await llm.invoke(history);
      history.push(result2);

      expect(result2.content).toMatch(/21/);

      const request3 = new HumanMessage("What about DC?");
      history.push(request3);
      const result3 = await llm.invoke(history);
      history.push(result3);

      expect(result3.type).toBe("ai");

      const toolCalls3 = result3.tool_calls!;
      const toolCall3 = toolCalls3[0];

      console.log("Tool Call", toolCall3);

      const toolMessage4 = await weatherTool.invoke(toolCall3);
      history.push(toolMessage4);

      const result4 = await llm.invoke(history);
      expect(result4.type).toBe("ai");

      console.log("Test Summary", {
        platformType: defaultGoogleParams?.platformType,
        isNode: testConfig?.node,
        toolCall1Id: toolCall?.id,
        toolCall3Id: toolCall3?.id,
      });
    });

    test("function reply", async () => {
      const tools: Gemini.Tool[] = [
        {
          functionDeclarations: [
            {
              name: "test",
              description:
                "Run a test with a specific name and get if it passed or failed",
              parameters: {
                type: "object",
                properties: {
                  testName: {
                    type: "string",
                    description: "The name of the test that should be run.",
                  },
                },
                required: ["testName"],
              },
            },
          ],
        },
      ];
      const llm = newChatGoogle().bindTools(tools);
      const toolResult = {
        testPassed: true,
      };
      const messages: BaseMessage[] = [
        new HumanMessage("Run a test on the cobalt project."),
        new AIMessage({
          tool_calls: [
            {
              type: "tool_call",
              id: "lc-tool-call-test-id",
              name: "test",
              args: {
                testName: "cobalt",
              },
            },
          ],
        }),
        new ToolMessage(JSON.stringify(toolResult), "lc-tool-call-test-id"),
      ];
      const res = await llm.stream(messages);
      const resArray: BaseMessageChunk[] = [];
      for await (const chunk of res) {
        resArray.push(chunk);
      }
    });

    test("function reply with image content is sent as a sibling part, not lost in JSON (#10297)", async () => {
      const dataPath = "src/chat_models/tests/data/blue-square.png";
      const dataType = "image/png";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");
      const dataUri = `data:${dataType};base64,${data64}`;

      const tools: Gemini.Tool[] = [
        {
          functionDeclarations: [
            {
              name: "get_screenshot",
              description: "Get a screenshot of the current screen.",
              parameters: { type: "object", properties: {} },
            },
          ],
        },
      ];
      const llm = newChatGoogle().bindTools(tools);
      const messages: BaseMessage[] = [
        new HumanMessage(
          "Take a screenshot of the current screen and tell me what color it is."
        ),
        new AIMessage({
          tool_calls: [
            {
              type: "tool_call",
              id: "lc-tool-call-screenshot-id",
              name: "get_screenshot",
              args: {},
            },
          ],
        }),
        new ToolMessage({
          content: [
            { type: "text", text: "Screenshot captured successfully." },
            { type: "image_url", image_url: dataUri },
          ],
          tool_call_id: "lc-tool-call-screenshot-id",
        }),
      ];

      const res = await llm.invoke(messages);
      expect(res).toBeDefined();

      if (isInteractions) {
        const sentInput = recorder.request?.body?.input as
          | Gemini.Interactions.Step[]
          | undefined;
        expect(sentInput).toBeDefined();
        const functionResultStep = sentInput!.find(
          (s): s is Gemini.Interactions.FunctionResultStep =>
            s.type === "function_result"
        );
        expect(functionResultStep).toBeDefined();
        expect(Array.isArray(functionResultStep!.result)).toBe(true);
        const resultItems = functionResultStep!
          .result as Gemini.Interactions.Content[];

        const textItems = resultItems.filter((item) => item.type === "text");
        expect(JSON.stringify(textItems)).not.toContain(data64);

        const imageItem = resultItems.find(
          (item): item is Gemini.Interactions.ImageContent =>
            item.type === "image"
        );
        expect(imageItem).toBeDefined();
        expect(imageItem!.data).toBe(data64);
      } else {
        const sentContents = recorder.request?.body?.contents as
          | Gemini.Content[]
          | undefined;
        expect(sentContents).toBeDefined();
        const toolResponseContent = sentContents!.find((c) =>
          c.parts?.some((p) => "functionResponse" in p)
        );
        expect(toolResponseContent).toBeDefined();

        const functionResponsePart = toolResponseContent!.parts!.find(
          (p) => "functionResponse" in p && p.functionResponse
        ) as Gemini.Part.FunctionResponse;
        const resultStr = JSON.stringify(
          functionResponsePart.functionResponse!.response
        );
        expect(resultStr).not.toContain(data64);

        const inlineDataPart = toolResponseContent!.parts!.find(
          (p) => "inlineData" in p && p.inlineData
        ) as Gemini.Part.InlineData;
        expect(inlineDataPart).toBeDefined();
        expect(inlineDataPart.inlineData!.data).toBe(data64);
      }
    });

    test("function reply with non-string content is sent as JSON, not double-stringified (#10439)", async () => {
      const tools: Gemini.Tool[] = [
        {
          functionDeclarations: [
            {
              name: "get_video_captions",
              description: "Get captions for a video.",
              parameters: {
                type: "object",
                properties: {
                  url: { type: "string", description: "The video URL." },
                },
                required: ["url"],
              },
            },
          ],
        },
      ];
      const llm = newChatGoogle().bindTools(tools);
      const toolResult = [
        {
          url: "https://www.youtube.com/watch?v=redacted",
          error: "All 5 caption URLs failed",
        },
      ];
      const messages: BaseMessage[] = [
        new HumanMessage("Get the captions for this video."),
        new AIMessage({
          tool_calls: [
            {
              type: "tool_call",
              id: "lc-tool-call-captions-id",
              name: "get_video_captions",
              args: { url: "https://www.youtube.com/watch?v=redacted" },
            },
          ],
        }),
        new ToolMessage({
          content: toolResult as unknown as string,
          tool_call_id: "lc-tool-call-captions-id",
        }),
      ];

      const res = await llm.invoke(messages);
      expect(res).toBeDefined();

      if (isInteractions) {
        const sentInput = recorder.request?.body?.input as
          | Gemini.Interactions.Step[]
          | undefined;
        expect(sentInput).toBeDefined();
        const functionResultStep = sentInput!.find(
          (s): s is Gemini.Interactions.FunctionResultStep =>
            s.type === "function_result"
        );
        expect(functionResultStep).toBeDefined();

        const result = (
          functionResultStep!.result as Record<string, unknown> | undefined
        )?.result;
        expect(typeof result).not.toBe("string");
        expect(result).toEqual(toolResult);
      } else {
        const sentContents = recorder.request?.body?.contents as
          | Gemini.Content[]
          | undefined;
        expect(sentContents).toBeDefined();
        const toolResponseContent = sentContents!.find((c) =>
          c.parts?.some((p) => "functionResponse" in p)
        );
        expect(toolResponseContent).toBeDefined();

        const functionResponsePart = toolResponseContent!.parts!.find(
          (p) => "functionResponse" in p && p.functionResponse
        ) as Gemini.Part.FunctionResponse;
        const result = functionResponsePart.functionResponse!.response!.result;
        expect(typeof result).not.toBe("string");
        expect(result).toEqual(toolResult);
      }
    });

    test("function - force tool", async () => {
      const llm = newChatGoogle();
      const llmWithTools: Runnable = llm.bindTools(
        [calculatorTool, weatherTool],
        {
          tool_choice: "calculator",
        }
      );

      const result = await llmWithTools.invoke(
        "Whats the weather like in paris today? What's 1836 plus 7262?"
      );

      expect(result.tool_calls?.length).toBeGreaterThanOrEqual(1);
      expect(result.tool_calls?.[0]).toBeDefined();
      if (!result.tool_calls?.[0]) return;
      // All tool calls should be constrained to the forced tool
      for (const call of result.tool_calls!) {
        expect(call.name).toBe("calculator");
        expect(call.args).toHaveProperty("expression");
      }
    });

    test("streamEvents preserves stable tool call ids (regression for #11261)", async () => {
      const llm = newChatGoogle();
      const events = [];
      for await (const event of llm.streamEvents(
        "What is the weather in New York?",
        { tools: [weatherTool], tool_choice: "get_weather" }
      )) {
        events.push(event);
      }

      const toolCallStart = events
        .filter((event) => event.event === "content-block-start")
        .map((event) => event.content)
        .find((content) => content.type === "tool_call_chunk");
      const toolCallFinish = events
        .filter((event) => event.event === "content-block-finish")
        .map((event) => event.content)
        .find((content) => content.type === "tool_call");

      expect(toolCallStart).toMatchObject({
        id: expect.any(String),
        name: "get_weather",
      });
      expect(toolCallFinish).toMatchObject({
        id: toolCallStart?.id,
        name: "get_weather",
      });
    });

    test("function - tool with nullish parameters", async () => {
      // Fails with gemini-2.0-flash-lite ?
      const tools = [nullishWeatherTool];
      const llm: Runnable = newChatGoogle().bindTools(tools);
      const result = await llm.invoke("What is the weather in New York?");
      expect(Array.isArray(result.tool_calls)).toBeTruthy();
      expect(result.tool_calls).toHaveLength(1);
      const call = result.tool_calls[0];
      expect(call).toHaveProperty("type");
      expect(call.type).toBe("tool_call");
      expect(call).toHaveProperty("name");
      expect(call.name).toBe("get_nullish_weather");
      expect(call).toHaveProperty("args");
      expect(typeof call.args).toBe("object");
      expect(call.args).toHaveProperty("location");
      expect(call.args.location).toBe("New York");
    });

    const toolChoices: ToolChoice[] = ["validated", { mode: "VALIDATED" }];

    describe.each(toolChoices)(
      "VALIDATED tool choice: %o",
      { concurrent: false },
      (toolChoice) => {
        test("accepts a function call with schema-conforming arguments", async () => {
          const llm = newChatGoogle().bindTools([weatherTool], {
            tool_choice: toolChoice,
          });
          const result = await llm.invoke([
            new HumanMessage(
              'Call get_weather with location set to "New York".'
            ),
          ]);

          if (isInteractions) {
            expect(
              recorder.request?.body?.generation_config?.tool_choice
            ).toEqual("validated");
          } else {
            expect(recorder.request?.body?.toolConfig).toEqual({
              functionCallingConfig: { mode: "VALIDATED" },
            });
          }
          expect(result.tool_calls).toHaveLength(1);
          expect(result.tool_calls?.[0]).toMatchObject({
            name: "get_weather",
            args: { location: "New York" },
          });
          expect(
            weatherTool.schema.safeParse(result.tool_calls?.[0]?.args).success
          ).toBe(true);
        });

        test("also permits a text response without forcing a function", async () => {
          const llm = newChatGoogle().bindTools([weatherTool], {
            tool_choice: toolChoice,
          });
          const result = await llm.invoke([
            new HumanMessage(
              "Do not use any tools. Reply with the single word Hello."
            ),
          ]);

          if (isInteractions) {
            expect(
              recorder.request?.body?.generation_config?.tool_choice
            ).toEqual("validated");
          } else {
            expect(recorder.request?.body?.toolConfig).toEqual({
              functionCallingConfig: { mode: "VALIDATED" },
            });
          }
          expect(result.tool_calls ?? []).toHaveLength(0);
          expect(result.text).toMatch(/hello/i);
        });
      }
    );

    test("Supports GoogleSearchRetrievalTool", async () => {
      // gemini-2.0-flash-lite-001: Not supported
      const searchRetrievalTool = {
        googleSearchRetrieval: {
          dynamicRetrievalConfig: {
            mode: "MODE_DYNAMIC",
            dynamicThreshold: 0.7, // default is 0.7
          },
        },
      };
      const llm: Runnable = newChatGoogle().bindTools([searchRetrievalTool]);

      const result = await llm.invoke("Who won the 2024 MLB World Series?");
      expect(result.content as string).toContain("Dodgers");
      expect(result).toHaveProperty("response_metadata");
      expect(result.response_metadata).toHaveProperty("groundingMetadata");
      expect(result.response_metadata).toHaveProperty("groundingSupport");
    });

    test("Supports GoogleSearchTool", async () => {
      // gemini-2.0-flash-lite-001: Not supported
      const searchTool: Gemini.Tool = {
        googleSearch: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([searchTool]);

      const result = await llm.invoke("Who won the 2024 MLB World Series?");
      expect(result.content as string).toContain("Dodgers");
      expect(result).toHaveProperty("response_metadata");

      expect(result.response_metadata).toHaveProperty("groundingMetadata");
      expect(result.response_metadata).toHaveProperty("groundingSupport");
    });

    test("Supports GoogleSearchTool - streaming (#9264)", async () => {
      const searchTool: Gemini.Tool = {
        googleSearch: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([searchTool]);

      const stream = await llm.stream("Who won the 2024 MLB World Series?");
      let finalMsg: AIMessageChunk | undefined;
      for await (const chunk of stream) {
        finalMsg = finalMsg
          ? concat(finalMsg, chunk as AIMessageChunk)
          : (chunk as AIMessageChunk);
      }
      expect(finalMsg?.content as string).toContain("Dodgers");
      expect(finalMsg).toHaveProperty("response_metadata");

      expect(finalMsg?.response_metadata).toHaveProperty("groundingMetadata");
      expect(finalMsg?.response_metadata).toHaveProperty("groundingSupport");
    });

    test("URL Context Tool", async () => {
      // Not available on Gemini 1.5
      // Not available on Gemini 2.0 Flash
      if (model.startsWith("gemini-2.0-flash")) {
        return;
      }
      // Not available on Vertex
      const urlTool: Gemini.Tool = {
        urlContext: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([urlTool]);
      const url =
        "https://docs.langchain.com/oss/javascript/langchain/overview";
      const prompt = `Summarize this web page: ${url}`;
      const result = await llm.invoke(prompt);
      const meta = result.response_metadata;

      expect(meta).toHaveProperty("url_context_metadata");
      expect(meta).toHaveProperty("groundingMetadata");
      expect(meta).toHaveProperty("groundingSupport");
      const context = meta.url_context_metadata;
      expect(context).toHaveProperty("urlMetadata");
      expect(Array.isArray(context.urlMetadata)).toEqual(true);
      expect(context.urlMetadata[0].retrievedUrl).toEqual(url);
      expect(context.urlMetadata[0].urlRetrievalStatus).toEqual(
        "URL_RETRIEVAL_STATUS_SUCCESS"
      );
    });

    test("mixing a native tool with a custom tool (#10675, #10819)", async () => {
      // Only Gemini 3+ models can mix built-in and function-calling tools at
      // all, and only with toolConfig.includeServerSideToolInvocations set.
      if (!testConfig?.isThinking) {
        return;
      }
      const customTool = tool(({ query }) => `Result for ${query}`, {
        name: "custom_tool",
        description: "A custom tool",
        schema: z.object({ query: z.string() }),
      });
      const searchTool: Gemini.Tool = { googleSearch: {} };
      const llm: Runnable = newChatGoogle().bindTools([customTool, searchTool]);

      const result = await llm.invoke(
        "What is the weather in Paris right now, and also call custom_tool with query 'hello'?"
      );
      expect(
        result.tool_calls?.some(
          (c: { name: string }) => c.name === "custom_tool"
        )
      ).toBe(true);
    });

    test(`function - stream tools`, async () => {
      const model = newChatGoogle();

      const weatherTool = tool(
        (_) => "The weather in San Francisco today is 18 degrees and sunny.",
        {
          name: "current_weather_tool",
          description: "Get the current weather for a given location.",
          schema: z.object({
            location: z
              .string()
              .describe("The location to get the weather for."),
          }),
        }
      );

      const modelWithTools: Runnable = model.bindTools([weatherTool]);
      const stream = await modelWithTools.stream(
        "Whats the weather like today in San Francisco?"
      );
      let finalChunk: AIMessageChunk | undefined;
      let toolCalls: any[] = [];
      for await (const chunk of stream) {
        finalChunk = !finalChunk ? chunk : concat(finalChunk, chunk);
        if (chunk.tool_calls && Array.isArray(chunk.tool_calls)) {
          toolCalls = [...toolCalls, ...chunk.tool_calls];
        }
      }

      expect(finalChunk).toBeDefined();
      if (!finalChunk) return;

      expect(toolCalls).toBeDefined();
      if (!toolCalls) {
        throw new Error("tool_calls not in response");
      }
      expect(toolCalls.length).toBe(1);
      expect(toolCalls[0].name).toBe("current_weather_tool");
      expect(toolCalls[0].args).toHaveProperty("location");
    });

    test("Can stream GoogleSearchRetrievalTool", async () => {
      // gemini-2.0-flash-lite-001: Not supported
      const searchRetrievalTool = {
        googleSearchRetrieval: {
          dynamicRetrievalConfig: {
            mode: "MODE_DYNAMIC",
            dynamicThreshold: 0.7, // default is 0.7
          },
        },
      };
      const llm: Runnable = newChatGoogle().bindTools([searchRetrievalTool]);

      const stream = await llm.stream("Who won the 2024 MLB World Series?");
      let finalMsg: AIMessageChunk | undefined;
      for await (const msg of stream) {
        finalMsg = finalMsg ? concat(finalMsg, msg) : msg;
      }
      if (!finalMsg) {
        throw new Error("finalMsg is undefined");
      }
      expect(finalMsg.content as string).toContain("Dodgers");
    });

    test("Supports CodeExecutionTool", async () => {
      const codeExecutionTool: Gemini.Tool = {
        codeExecution: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([codeExecutionTool]);

      const result: AIMessageChunk = await llm.invoke(
        "Use code execution to find the sum of the first and last 3 numbers in the following list: [1, 2, 3, 72638, 8, 727, 4, 5, 6]"
      );

      const texts = result.contentBlocks
        .filter((b: ContentBlock.Standard) => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      expect(texts).toContain("21");

      const executableCode = result.contentBlocks.find(
        (b: ContentBlock.Standard) => "executableCode" in b
      );
      expect(executableCode).toBeDefined();

      const codeExecutionResult = result.contentBlocks.find(
        (b: ContentBlock.Standard) => "codeExecutionResult" in b
      );
      expect(codeExecutionResult).toBeDefined();
    });

    test("Can stream CodeExecutionTool", async () => {
      const codeExecutionTool: Gemini.Tool = {
        codeExecution: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([codeExecutionTool]);

      const stream = await llm.stream(
        "Use code execution to find the sum of the first and last 3 numbers in the following list: [1, 2, 3, 72638, 8, 727, 4, 5, 6]"
      );
      let finalMsg: AIMessageChunk | undefined;
      for await (const chunk of stream) {
        finalMsg = finalMsg ? concat(finalMsg, chunk) : chunk;
      }
      if (!finalMsg) {
        throw new Error("finalMsg is undefined");
      }

      const texts = finalMsg.contentBlocks
        .filter((b: ContentBlock.Standard) => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      expect(texts).toContain("21");

      const executableCode = finalMsg.contentBlocks.find(
        (b: ContentBlock.Standard) => "executableCode" in b
      );
      expect(executableCode).toBeDefined();

      const codeExecutionResult = finalMsg.contentBlocks.find(
        (b: ContentBlock.Standard) => "codeExecutionResult" in b
      );
      expect(codeExecutionResult).toBeDefined();
    });

    test("streamEvents surfaces non-text CodeExecutionTool chunks", async () => {
      // Regression test for https://github.com/langchain-ai/langchainjs/issues/10071
      // on_chat_model_stream events used to be skipped for chunks whose only
      // content was non-text (executableCode / codeExecutionResult), because
      // the callback was gated behind `if (chunk.text)`.
      const codeExecutionTool: Gemini.Tool = {
        codeExecution: {},
      };
      const llm: Runnable = newChatGoogle().bindTools([codeExecutionTool]);

      const streamedChunks: AIMessageChunk[] = [];
      const eventStream = await llm.streamEvents(
        "Use code execution to find the sum of the first and last 3 numbers in the following list: [1, 2, 3, 72638, 8, 727, 4, 5, 6]",
        { version: "v2" }
      );
      for await (const event of eventStream) {
        if (event.event === "on_chat_model_stream") {
          streamedChunks.push(event.data.chunk as AIMessageChunk);
        }
      }

      expect(streamedChunks.length).toBeGreaterThan(0);

      const finalMsg = streamedChunks.reduce((acc, chunk) =>
        acc ? concat(acc, chunk) : chunk
      );

      const executableCode = finalMsg.contentBlocks.find(
        (b: ContentBlock.Standard) => "executableCode" in b
      );
      expect(executableCode).toBeDefined();

      const codeExecutionResult = finalMsg.contentBlocks.find(
        (b: ContentBlock.Standard) => "codeExecutionResult" in b
      );
      expect(codeExecutionResult).toBeDefined();

      // The bug in #10071 meant chunks carrying only non-text content were
      // silently dropped from on_chat_model_stream, so every individual event
      // chunk should be reachable, not just the concatenated final message.
      const hasExecutableCodeChunk = streamedChunks.some((chunk) =>
        chunk.contentBlocks.some(
          (b: ContentBlock.Standard) => "executableCode" in b
        )
      );
      expect(hasExecutableCodeChunk).toBe(true);
    });

    test("withStructuredOutput classic", async () => {
      const tool = {
        name: "get_weather",
        description:
          "Get the weather of a specific location and return the temperature in Celsius.",
        parameters: {
          type: "object",
          properties: {
            location: {
              type: "string",
              description: "The name of city to get the weather for.",
            },
          },
          required: ["location"],
        },
      };
      const llm = newChatGoogle().withStructuredOutput(tool);
      const result = await llm.invoke("What is the weather in Paris?");
      expect(result).toHaveProperty("location");
    });

    test("withStructuredOutput classic - null", async () => {
      const schema = {
        type: "object",
        properties: {
          greeterName: {
            type: ["string", "null"],
          },
        },
        required: ["greeterName"],
      };
      const model = newChatGoogle().withStructuredOutput(schema);
      const result = await model.invoke("Hi, I'm kwkaiser");
      expect(result).toHaveProperty("greeterName");
    });

    test("withStructuredOutput - zod default mode", async () => {
      const tool = z.object({
        rating: z.number().min(1).max(5).describe("Rating from 1-5"),
        comment: z.string().describe("Review comment"),
      });
      const llm: Runnable = newChatGoogle().withStructuredOutput(tool);
      const result = await llm.invoke("Parse this: Amazing product, 10/10");
      expect(result).toHaveProperty("rating");
      expect(result).toHaveProperty("comment");
      if (isInteractions) {
        expect(recorder.request?.body).not.toHaveProperty("response_mime_type");
        expect(recorder.request?.body).not.toHaveProperty("response_format");
      } else {
        expect(recorder.request?.body?.generationConfig).not.toHaveProperty(
          "responseMimeType"
        );
        expect(recorder.request?.body?.generationConfig).not.toHaveProperty(
          "responseJsonSchema"
        );
      }
    });

    test("withStructuredOutput - zod jsonSchema", async () => {
      const tool = z.object({
        rating: z.number().min(1).max(5).describe("Rating from 1-5"),
        comment: z.string().describe("Review comment"),
      });
      const llm: Runnable = newChatGoogle().withStructuredOutput(tool, {
        method: "jsonSchema",
      });
      const result = await llm.invoke("Parse this: Amazing product, 10/10");
      expect(result).toHaveProperty("rating");
      expect(result).toHaveProperty("comment");
      if (isInteractions) {
        expect(recorder.request?.body).toHaveProperty("response_format");
      } else {
        expect(recorder.request?.body?.generationConfig).toHaveProperty(
          "responseMimeType"
        );
        expect(recorder.request?.body?.generationConfig).toHaveProperty(
          "responseJsonSchema"
        );
      }
    });

    test("withStructuredOutput - zod includeRaw", async () => {
      const tool = z.object({
        rating: z.number().min(1).max(5).describe("Rating from 1-5"),
        comment: z.string().describe("Review comment"),
      });
      const llm: Runnable = newChatGoogle().withStructuredOutput(tool, {
        includeRaw: true,
      });
      const result = await llm.invoke("Parse this: Amazing product, 10/10");
      expect(result).toHaveProperty("raw");
      expect(result).toHaveProperty("parsed");
      expect(AIMessage.isInstance(result.raw)).toEqual(true);
    });

    test("responseSchema - zod", async () => {
      const tool = z.object({
        rating: z.number().min(1).max(5).describe("Rating from 1-5"),
        comment: z.string().describe("Review comment"),
      });
      const llm = newChatGoogle({
        responseSchema: tool as unknown as InteropZodType, // Weird typescript issue
      });
      const result = await llm.invoke("Parse this: Amazing product, 10/10");
      expect(result).toHaveProperty("content");
      expect(typeof result.content).toEqual("string");
      const resultJson = JSON.parse(result.content as string);
      expect(resultJson).toHaveProperty("rating");
      expect(resultJson).toHaveProperty("comment");
      if (isInteractions) {
        expect(recorder.request?.body).toHaveProperty("response_format");
      } else {
        expect(recorder.request?.body?.generationConfig).toHaveProperty(
          "responseJsonSchema"
        );
        expect(
          recorder.request?.body?.generationConfig?.responseMimeType
        ).toEqual("application/json");
      }
    });

    test("function calling with a z.record() schema", async () => {
      const recordTool = tool(({ input }) => `${input + 2}`, {
        name: "magic_function",
        description: "Applies a magic function to an input.",
        schema: z.object({
          input: z
            .number()
            .describe("Input number to apply the magic function to."),
          metadata: z
            .record(z.string(), z.string())
            .optional()
            .describe(
              "A complex field that can hold various string key-value pairs."
            ),
        }),
      });

      const llm: Runnable = newChatGoogle().bindTools([recordTool]);
      const result = await llm.invoke("Call magic_function with input 5.");

      expect(result.tool_calls?.length).toBeGreaterThan(0);
      expect(result.tool_calls?.[0].name).toBe("magic_function");
    });

    test("service tier - flex", async () => {
      const llm = newChatGoogle({
        serviceTier: "flex",
      });
      const prompt = "Write a limerick about the color blue.";
      const result = await llm.invoke(prompt);

      expect(result.response_metadata.serviceTier).toEqual("flex");
    });

    test("service tier - priority", async () => {
      const llm = newChatGoogle({
        serviceTier: "priority",
      });
      const prompt = "Write a limerick about the color blue.";
      const result = await llm.invoke(prompt);

      expect(result.response_metadata.serviceTier).toEqual("priority");
    });

    test("service tier - priority header", async () => {
      const llm = newChatGoogle({
        serviceTier: "flex", // This will be overridden by the custom value
        customHeaders: {
          "X-Vertex-AI-LLM-Shared-Request-Type": "priority",
        },
      });
      const prompt = "Write a limerick about the color blue.";
      const result = await llm.invoke(prompt);

      const expectedValue = testConfig?.useApiKey ? "flex" : "priority";
      expect(result.response_metadata.serviceTier).toEqual(expectedValue);
    });

    test("image - legacy", async () => {
      const model = newChatGoogle({});

      const dataPath = "src/chat_models/tests/data/blue-square.png";
      const dataType = "image/png";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");
      const dataUri = `data:${dataType};base64,${data64}`;

      // Old format - MessageContentComplex[]
      const content = [
        {
          type: "text",
          text: "What is in this image?",
        },
        {
          type: "image_url",
          image_url: dataUri,
        },
      ];
      const message = new HumanMessage({
        content,
      });

      const messages: BaseMessage[] = [message];

      const res = await model.invoke(messages);

      expect(res).toBeDefined();
      expect(res._getType()).toEqual("ai");

      const aiMessage = res as AIMessageChunk;
      expect(aiMessage.content).toBeDefined();

      expect(typeof aiMessage.content).toBe("string");
      const text = aiMessage.content as string;
      expect(text).toMatch(/blue/);

      expect(
        aiMessage?.usage_metadata?.input_token_details?.image
      ).toBeGreaterThan(0);
    });

    test("image - ContentBlock.Standard", async () => {
      const model = newChatGoogle({});

      const dataPath = "src/chat_models/tests/data/blue-square.png";
      const dataType = "image/png";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");

      const content: ContentBlock.Standard[] = [
        {
          type: "text",
          text: "What is in this image?",
        },
        {
          type: "image",
          data: data64,
          mimeType: dataType,
        },
      ];
      const message = new HumanMessage({
        contentBlocks: content,
      });

      const messages: BaseMessage[] = [message];

      const res = await model.invoke(messages);

      expect(res).toBeDefined();
      expect(AIMessage.isInstance(res)).toEqual(true);

      const aiMessage = res as AIMessageChunk;
      expect(aiMessage.content).toBeDefined();

      expect(typeof aiMessage.content).toBe("string");
      const text = aiMessage.content as string;
      expect(text).toMatch(/blue/);

      expect(
        aiMessage?.usage_metadata?.input_token_details?.image
      ).toBeGreaterThan(0);
    });

    test("mediaResolution and detail map correctly for image prompts", async () => {
      const model = newChatGoogle({});

      const dataPath = "src/chat_models/tests/data/blue-square.png";
      const dataType = "image/png";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");

      const message = new HumanMessage({
        contentBlocks: [
          {
            type: "text",
            text: "What is in this image?",
          },
          {
            type: "image",
            data: data64,
            mimeType: dataType,
          },
        ],
      });

      const lowDetailResult = await model.invoke([message], {
        mediaResolution: "MEDIA_RESOLUTION_LOW",
      });
      if (isInteractions) {
        const sentInput = recorder.request?.body?.input as
          | Gemini.Interactions.Step[]
          | undefined;
        const userStep = sentInput?.find(
          (s): s is Gemini.Interactions.UserInputStep => s.type === "user_input"
        );
        const contentItems = Array.isArray(userStep?.content)
          ? userStep.content
          : [];
        const imageBlock = contentItems.find(
          (c): c is Gemini.Interactions.ImageContent => c.type === "image"
        );
        expect(imageBlock?.resolution).toEqual("low");
      } else {
        expect(
          recorder.request?.body?.generationConfig?.mediaResolution
        ).toEqual("MEDIA_RESOLUTION_LOW");
      }
      const lowImageTokens =
        lowDetailResult.usage_metadata?.input_token_details?.image ?? 0;
      expect(lowImageTokens).toBeGreaterThan(0);

      const highDetailResult = await model.invoke([message], {
        detail: "high",
      });
      if (isInteractions) {
        const sentInput = recorder.request?.body?.input as
          | Gemini.Interactions.Step[]
          | undefined;
        const userStep = sentInput?.find(
          (s): s is Gemini.Interactions.UserInputStep => s.type === "user_input"
        );
        const contentItems = Array.isArray(userStep?.content)
          ? userStep.content
          : [];
        const imageBlock = contentItems.find(
          (c): c is Gemini.Interactions.ImageContent => c.type === "image"
        );
        expect(imageBlock?.resolution).toEqual("high");
      } else {
        expect(
          recorder.request?.body?.generationConfig?.mediaResolution
        ).toEqual("MEDIA_RESOLUTION_HIGH");
      }
      const highImageTokens =
        highDetailResult.usage_metadata?.input_token_details?.image ?? 0;
      expect(highImageTokens).toBeGreaterThan(0);

      // Higher detail should process at least as much image information.
      expect(highImageTokens).toBeGreaterThanOrEqual(lowImageTokens);
    }, 90000);

    test("video - legacy", async () => {
      const model = newChatGoogle({});

      const dataPath = "src/chat_models/tests/data/rainbow.mp4";
      const dataType = "video/mp4";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");
      const dataUri = `data:${dataType};base64,${data64}`;

      // Old format - MessageContentComplex[]
      const message1 = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "image_url",
          image_url: dataUri,
        },
      ];

      const messages1: BaseMessage[] = [
        new HumanMessageChunk({ content: message1 }),
      ];

      const res1 = await model.invoke(messages1);

      expect(res1).toBeDefined();
      expect(res1._getType()).toEqual("ai");

      const aiMessage1 = res1 as AIMessageChunk;
      expect(aiMessage1.content).toBeDefined();

      expect(typeof aiMessage1.content).toBe("string");
      const text = aiMessage1.content as string;
      expect(text).toMatch(/rainbow/);

      const videoTokens1 = aiMessage1?.usage_metadata?.input_token_details
        ?.video as number;
      expect(typeof videoTokens1).toEqual("number");
      expect(videoTokens1).toBeGreaterThan(712);
      expect(
        aiMessage1?.usage_metadata?.input_token_details?.video ?? 0
      ).toBeGreaterThan(0);

      // Now run it again, but this time sample two frames / second

      // Old format - MessageContentComplex[]
      const message2 = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "image_url",
          image_url: dataUri,
          videoMetadata: {
            fps: 2.0,
          },
        },
      ];

      const messages2: BaseMessage[] = [
        new HumanMessageChunk({ content: message2 }),
      ];

      const res2 = await model.invoke(messages2);
      const aiMessage2 = res2 as AIMessageChunk;

      const videoTokens2 =
        aiMessage2?.usage_metadata?.input_token_details?.video;
      expect(typeof videoTokens2).toEqual("number");
      expect(videoTokens2).toBeGreaterThan(videoTokens1);
    }, 90000);

    test("video - ContentBlock.Standard", async () => {
      const model = newChatGoogle({});

      const dataPath = "src/chat_models/tests/data/rainbow.mp4";
      const dataType = "video/mp4";
      const data = await fs.readFile(dataPath);
      const data64 = data.toString("base64");
      const dataUri = `data:${dataType};base64,${data64}`;

      /*
      // Old format
      const message1: MessageContentComplex[] = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "image_url",
          image_url: dataUri,
        },
      ];
      */

      const message1: ContentBlock.Standard[] = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "video",
          url: dataUri,
        },
      ];

      const messages1: BaseMessage[] = [
        new HumanMessageChunk({ contentBlocks: message1 }),
      ];

      const res1 = await model.invoke(messages1);

      expect(res1).toBeDefined();
      expect(res1._getType()).toEqual("ai");

      const aiMessage1 = res1 as AIMessageChunk;
      expect(aiMessage1.content).toBeDefined();

      expect(typeof aiMessage1.content).toBe("string");
      const text = aiMessage1.content as string;
      expect(text).toMatch(/rainbow/);

      const videoTokens1 = aiMessage1?.usage_metadata?.input_token_details
        ?.video as number;
      expect(typeof videoTokens1).toEqual("number");
      expect(videoTokens1).toBeGreaterThan(712);
      expect(
        aiMessage1?.usage_metadata?.input_token_details?.video ?? 0
      ).toBeGreaterThan(0);

      // Now run it again, but this time sample two frames / second

      /*
      // Old format
      const message2: MessageContentComplex[] = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "image_url",
          image_url: dataUri,
          videoMetadata: {
            fps: 2.0,
          },
        },
      ];
      */

      const message2: ContentBlock.Standard[] = [
        {
          type: "text",
          text: "Describe this video in detail.",
        },
        {
          type: "video",
          data: data64,
          mimeType: dataType,
          metadata: {
            videoMetadata: {
              fps: 2.0,
            },
          },
        },
      ];

      const messages2: BaseMessage[] = [
        new HumanMessageChunk({ contentBlocks: message2 }),
      ];

      const res2 = await model.invoke(messages2);
      const aiMessage2 = res2 as AIMessageChunk;

      const videoTokens2 =
        aiMessage2?.usage_metadata?.input_token_details?.video;
      expect(typeof videoTokens2).toEqual("number");
      expect(videoTokens2).toBeGreaterThan(videoTokens1);
    }, 90000);

    test("audio - legacy", async () => {
      // Update this with the correct path to an audio file on your machine.
      const audioPath = "src/chat_models/tests/data/gettysburg10.wav";
      const audioMimeType = "audio/wav";
      const audio = await fs.readFile(audioPath);
      const audioBase64 = audio.toString("base64");

      const model = newChatGoogle();

      const prompt = ChatPromptTemplate.fromMessages([
        new MessagesPlaceholder("audio"),
      ]);

      const chain = prompt.pipe(model);
      const response = await chain.invoke({
        audio: new HumanMessage({
          content: [
            {
              type: "media",
              mimeType: audioMimeType,
              data: audioBase64,
            },
            {
              type: "text",
              text: "Summarize the content in this audio. ALso, what is the speaker's tone?",
            },
          ],
        }),
      });

      expect(typeof response.content).toBe("string");
      expect((response.content as string).length).toBeGreaterThan(15);

      const usage = response.usage_metadata!;

      // Although LangChainJS doesn't require that the details sum to the
      // available tokens, this should be the case for how we're doing Gemini.
      expect(propSum(usage.input_token_details!)).toEqual(usage.input_tokens);
      if (usage.output_token_details?.text) {
        // Some models don't report the text tokens in the details
        expect(propSum(usage.output_token_details!)).toEqual(
          usage.output_tokens
        );
      }
      expect(usage.input_token_details).toHaveProperty("audio");
    });

    test("audio - ContentBlock.Standard", async () => {
      // Update this with the correct path to an audio file on your machine.
      const audioPath = "src/chat_models/tests/data/gettysburg10.wav";
      const audioMimeType = "audio/wav";
      const audio = await fs.readFile(audioPath);
      const audioBase64 = audio.toString("base64");

      const model = newChatGoogle();

      const prompt = ChatPromptTemplate.fromMessages([
        new MessagesPlaceholder("audio"),
      ]);

      const chain = prompt.pipe(model);
      const response = await chain.invoke({
        audio: new HumanMessage({
          contentBlocks: [
            {
              type: "audio",
              mimeType: audioMimeType,
              data: audioBase64,
            },
            {
              type: "text",
              text: "Summarize the content in this audio. ALso, what is the speaker's tone?",
            },
          ],
        }),
      });

      expect(typeof response.content).toBe("string");
      expect((response.content as string).length).toBeGreaterThan(15);

      const usage = response.usage_metadata!;

      // Although LangChainJS doesn't require that the details sum to the
      // available tokens, this should be the case for how we're doing Gemini.
      expect(propSum(usage.input_token_details!)).toEqual(usage.input_tokens);
      if (usage.output_token_details?.text) {
        // Some models don't report the text tokens in the details
        expect(propSum(usage.output_token_details!)).toEqual(
          usage.output_tokens
        );
      }
      expect(usage.input_token_details).toHaveProperty("audio");
    });
  }
);

const thinkingModelInfo: ModelInfo[] = filterTestableModels([
  (modelInfo: ModelInfo) => modelInfo.testConfig?.isThinking === true,
]);
describe.concurrent.each(thinkingModelInfo)(
  "Google Thinking ($model) $testConfig.desc",
  ({ model, defaultGoogleParams, testConfig }: ModelInfo) => {
    const test = sequentialTest;
    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];
    let isInteractions = defaultGoogleParams?.apiHandler === "interactions";

    let warnSpy: MockInstance<any>;

    function newChatGoogle(
      fields?: DefaultGoogleParams
    ): ChatGoogle | ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const configParams:
        | ChatGoogleParams
        | ChatGoogleNodeParams
        | Record<string, any> = {};
      const useNode = testConfig?.node ?? false;
      const useApiKey = testConfig?.useApiKey ?? !useNode;
      if (useApiKey) {
        configParams.apiKey = getEnvironmentVariable("TEST_API_KEY");
      }

      const params = {
        model,
        callbacks,
        ...configParams,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      isInteractions = params.apiHandler === "interactions";
      if (useNode) {
        return new ChatGoogleNode(params);
      } else {
        return new ChatGoogle(params);
      }
    }

    beforeEach(async () => {
      warnSpy = acquireWarnSpy();
      const delay = testConfig?.delay ?? 0;
      if (delay) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    });

    afterEach(() => {
      releaseWarnSpy(warnSpy);
    });

    test.each([{ maxReasoningTokens: 0 }, { reasoningEffort: "minimal" }])(
      "minimal thinking %o",
      async (fields) => {
        const llm = newChatGoogle(fields as DefaultGoogleParams);
        const result = await llm.invoke("What is 1 + 1?");
        expect(result.text.length).toBeGreaterThan(0);
      }
    );

    test("thought signature - text", async () => {
      const llm = newChatGoogle({
        reasoningEffort: "low",
      });
      const result = await llm.invoke("What is 1 + 1?");

      expect(result.text as string).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);
      // With includeThoughts: true, response may have multiple parts (reasoning + text)
      const hasThoughtSignature = result.contentBlocks.some(
        (b) => "thoughtSignature" in b
      );
      expect(hasThoughtSignature).toBe(true);
    });

    test("thought signature - stream", async () => {
      const llm = newChatGoogle({
        streaming: true,
        reasoningEffort: "low",
      });
      const result = await llm.invoke("What is 1 + 1?");

      expect(result.text as string).toMatch(/(1 + 1 (equals|is|=) )?2.? ?/);
      const hasThoughtSignature = result.contentBlocks.some(
        (b) => "thoughtSignature" in b
      );
      expect(hasThoughtSignature).toBe(true);
    });

    test("thought signature - function", async () => {
      const tools = [weatherTool];
      const llm: Runnable = newChatGoogle({
        reasoningEffort: "low",
      }).bindTools(tools);
      const result = await llm.invoke("What is the weather in New York?");
      const hasThoughtSignature = result.contentBlocks.some(
        (b: ContentBlock.Standard) => "thoughtSignature" in b
      );
      expect(hasThoughtSignature).toBe(true);
    });

    test("thoughtSignature survives a real multi-turn round trip via streamEvents (regression for #11181)", async () => {
      const llm = newChatGoogle({ reasoningEffort: "high" });
      const firstResult = await llm.streamEvents(
        "What is the weather in New York?",
        { tools: [weatherTool], tool_choice: "get_weather" }
      );
      expect(firstResult.tool_calls).toBeDefined();
      expect(firstResult.tool_calls!.length).toBeGreaterThan(0);
      const toolCall = firstResult.tool_calls![0];
      expect(toolCall.id).toBeDefined();

      const toolCallBlock = firstResult.contentBlocks.find(
        (block) => block.type === "tool_call"
      ) as { thoughtSignature?: string } | undefined;
      const expectedSignature = toolCallBlock?.thoughtSignature;
      expect(expectedSignature).toBeDefined();

      if (isInteractions) {
        const steps = convertMessagesToInteractionsInput([
          new HumanMessage("What is the weather in New York?"),
          firstResult,
          new ToolMessage(JSON.stringify({ temp: 21 }), toolCall.id as string),
        ]);
        const sentFunctionCallStep = steps.find(
          (s): s is Gemini.Interactions.FunctionCallStep =>
            s.type === "function_call"
        );
        expect(sentFunctionCallStep).toBeDefined();
        const sentThoughtStep = steps.find(
          (s): s is Gemini.Interactions.ThoughtStep =>
            s.type === "thought" && s.signature === expectedSignature
        );
        expect(sentThoughtStep).toBeDefined();
        expect(sentThoughtStep?.signature).toBe(expectedSignature);
      } else {
        const contents = convertMessagesToGeminiContents([
          new HumanMessage("What is the weather in New York?"),
          firstResult,
          new ToolMessage(JSON.stringify({ temp: 21 }), toolCall.id as string),
        ]);
        const modelTurn = contents.find((c) => c.role === "model");
        const sentFunctionCallPart = modelTurn?.parts?.find(
          (p): p is Gemini.Part.FunctionCall => "functionCall" in p
        );

        expect(sentFunctionCallPart).toBeDefined();
        expect(sentFunctionCallPart?.thoughtSignature).toBe(expectedSignature);
      }
    });

    test("thinking - invoke", async () => {
      const llm = newChatGoogle({
        reasoningEffort: "high",
      });
      const result = await llm.invoke("Why is the sky blue?");
      const reasoningSteps = result.contentBlocks.filter(
        (b) => b.type === "reasoning"
      );
      const textSteps = result.contentBlocks.filter((b) => b.type === "text");
      expect(reasoningSteps?.length).toBeGreaterThan(0);
      expect(textSteps?.length).toBeGreaterThan(0);

      // Result.text should just have actual text, not reasoning
      const textStepsText: string = textSteps.reduce(
        (acc: string, val: ContentBlock.Text) => acc + val.text,
        ""
      );
      expect(textStepsText).toEqual(result.text);
    });

    test("thinking - invoke with uppercase reasoningEffort", async () => {
      const llm = newChatGoogle({
        reasoningEffort: "HIGH",
      });
      const result = await llm.invoke("Why is the sky blue?");
      const reasoningSteps = result.contentBlocks.filter(
        (b) => b.type === "reasoning"
      );
      const textSteps = result.contentBlocks.filter((b) => b.type === "text");
      expect(reasoningSteps?.length).toBeGreaterThan(0);
      expect(textSteps?.length).toBeGreaterThan(0);
    });

    test("thinking - invoke with uppercase thinkingLevel", async () => {
      const llm = newChatGoogle({
        thinkingLevel: "LOW",
      });
      const result = await llm.invoke("What is 1 + 1?");
      const hasThoughtSignature = result.contentBlocks.some(
        (b) => "thoughtSignature" in b
      );
      expect(hasThoughtSignature).toBe(true);
    });
    test("thought/thoughtSignature survive a multi-turn round trip (regression for #10461)", async () => {
      // Reproduces the production bug: resending a prior thinking AIMessage
      // as history silently stripped its thought marker/signature before
      // this fix, either losing the flag (legacy content array) or dropping
      // the block outright (contentBlocks -> ChatGoogleTranslator ->
      // "reasoning" -> default: return null in the standard converter).

      // Make sure reasoning effort is high to force thinking blocks
      const llm = newChatGoogle({ reasoningEffort: "high" });

      const firstResult = await llm.invoke("Why is the sky blue?");
      const firstReasoningBlocks = firstResult.contentBlocks.filter(
        (b) => b.type === "reasoning"
      );
      expect(firstReasoningBlocks.length).toBeGreaterThan(0);
      const firstSignatures = firstResult.contentBlocks
        .filter((b) => "thoughtSignature" in b)
        .map((b) => b.thoughtSignature);
      expect(firstSignatures.length).toBeGreaterThan(0);

      // Feed the thinking AIMessage back in as history and ask a follow-up.
      // recorder.request captures the actual outbound HTTP body for the
      // second call — assert the resent turn's `contents` entry still
      // carries `thought`/`thoughtSignature` on the wire, not just that the
      // call succeeds (a successful call alone wouldn't catch a silently
      // dropped/unflagged thought block, since Gemini doesn't require the
      // resent history to include one).
      await llm.invoke([
        new HumanMessage("Why is the sky blue?"),
        firstResult,
        new HumanMessage("Now explain it to a 5 year old."),
      ]);

      if (isInteractions) {
        const sentInput = (recorder.request?.body?.input ??
          []) as Gemini.Interactions.Step[];
        const sentThoughtSteps = sentInput.filter(
          (s): s is Gemini.Interactions.ThoughtStep => s.type === "thought"
        );
        expect(sentThoughtSteps.length).toBeGreaterThan(0);

        const sentSignatures = sentThoughtSteps
          .map((s) => s.signature)
          .filter((sig): sig is string => typeof sig === "string");
        expect(sentSignatures.length).toBeGreaterThan(0);
        expect(
          sentSignatures.some((sig) => firstSignatures.includes(sig))
        ).toBe(true);
      } else {
        const sentContents = recorder.request?.body?.contents ?? [];
        const modelTurn = sentContents.find(
          (c: { role?: string }) => c.role === "model"
        );
        expect(modelTurn).toBeDefined();

        const sentThoughtParts = (modelTurn?.parts ?? []).filter(
          (p: { thought?: boolean }) => p.thought === true
        );
        expect(sentThoughtParts.length).toBeGreaterThan(0);

        const sentSignatures = (modelTurn?.parts ?? [])
          .filter((p: { thoughtSignature?: string }) => "thoughtSignature" in p)
          .map((p: { thoughtSignature?: string }) => p.thoughtSignature);
        expect(sentSignatures.length).toBeGreaterThan(0);
        // At least one signature from the first response must round-trip
        // verbatim — Gemini validates these, so a regenerated/blank value
        // would defeat the point of preserving the field at all.
        expect(
          sentSignatures.some((sig: string | undefined) =>
            firstSignatures.includes(sig)
          )
        ).toBe(true);
      }
    });

    test("functionCall thoughtSignature survives a multi-turn round trip after a real tool call (root cause: tool_calls-rebuild path)", async () => {
      // tool_calls-rebuilt functionCall parts don't get thoughtSignature "for free" like content-block items do.
      const tools = [weatherTool];
      const llm: Runnable = newChatGoogle({
        reasoningEffort: "high",
      }).bindTools(tools);

      const firstResult = (await llm.invoke(
        "What is the weather in New York?"
      )) as AIMessage;
      expect(firstResult.tool_calls?.length).toBeGreaterThan(0);
      const toolCall = firstResult.tool_calls![0];
      const toolCallSignature = (toolCall as { thoughtSignature?: string })
        .thoughtSignature;
      expect(toolCallSignature).toBeDefined();

      // Force v1 - the default (legacy) route already preserves this signature
      firstResult.response_metadata = {
        ...firstResult.response_metadata,
        output_version: "v1",
      };

      await llm.invoke([
        new HumanMessage("What is the weather in New York?"),
        firstResult,
        new ToolMessage(JSON.stringify({ temp: 21 }), toolCall.id as string),
      ]);

      if (isInteractions) {
        const sentInput = (recorder.request?.body?.input ??
          []) as Gemini.Interactions.Step[];
        const sentFunctionCallStep = sentInput.find(
          (s): s is Gemini.Interactions.FunctionCallStep =>
            s.type === "function_call"
        );
        expect(sentFunctionCallStep).toBeDefined();

        const sentThoughtStep = sentInput.find(
          (s): s is Gemini.Interactions.ThoughtStep =>
            s.type === "thought" && s.signature === toolCallSignature
        );
        expect(sentThoughtStep).toBeDefined();
        expect(sentThoughtStep?.signature).toBe(toolCallSignature);
      } else {
        const sentContents = recorder.request?.body?.contents ?? [];
        const modelTurn = sentContents.find(
          (c: { role?: string }) => c.role === "model"
        );
        expect(modelTurn).toBeDefined();

        const sentFunctionCallPart = (modelTurn?.parts ?? []).find(
          (p: { functionCall?: unknown }) => "functionCall" in p
        ) as { thoughtSignature?: string } | undefined;
        expect(sentFunctionCallPart).toBeDefined();
        expect(sentFunctionCallPart?.thoughtSignature).toBe(toolCallSignature);
      }
    });
  }
);

const imageModelInfo: ModelInfo[] = filterTestableModels([
  (modelInfo: ModelInfo) => modelInfo.testConfig?.isImage === true,
]);
describe.each(imageModelInfo)(
  "Google Image ($model) $testConfig",
  ({ model, defaultGoogleParams, testConfig }: ModelInfo) => {
    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];

    let warnSpy: MockInstance<any>;

    let testSeq = 0;
    let imageSeq = 0;

    function newChatGoogle(
      fields?: DefaultGoogleParams
    ): ChatGoogle | ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const configParams:
        | ChatGoogleParams
        | ChatGoogleNodeParams
        | Record<string, any> = {};
      const useNode = testConfig?.node ?? false;
      const useApiKey = testConfig?.useApiKey ?? !useNode;
      if (useApiKey) {
        configParams.apiKey = getEnvironmentVariable("TEST_API_KEY");
      }

      const params = {
        model,
        callbacks,
        ...configParams,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      if (useNode) {
        return new ChatGoogleNode(params);
      } else {
        return new ChatGoogle(params);
      }
    }

    beforeEach(async () => {
      imageSeq = 0;
      warnSpy = acquireWarnSpy();
      const delay = testConfig?.delay ?? 0;
      if (delay) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    });

    afterEach(() => {
      testSeq++;
      releaseWarnSpy(warnSpy);
    });

    async function openFile(block: ContentBlock.Multimodal.File) {
      await openFileCommon(block, testSeq, imageSeq++);
    }

    async function handleResult(
      blocks: ContentBlock.Standard[]
    ): Promise<Record<string, number>> {
      const ret: Record<string, number> = {
        unknown: 0,
      };

      for (const block of blocks) {
        const type: string = block.type;
        ret[type] = (ret[type] ?? 0) + 1;
        if (type === "file") {
          await openFile(block as ContentBlock.Multimodal.File);
        } else if (type === "text" || type === "reasoning") {
          // no-op
        } else {
          ret.unknown = ret.unknown + 1;
        }
      }

      return ret;
    }

    test("draw - invoke", async () => {
      const llm = newChatGoogle({
        responseModalities: ["IMAGE", "TEXT"],
      });
      const prompt =
        "I would like to see a drawing of a house with the sun shining overhead. Drawn in crayon.";
      const result: AIMessage = await llm.invoke(prompt);
      await handleResult(result.contentBlocks);
    });

    test("draw - stream", async () => {
      const llm = newChatGoogle({
        responseModalities: ["IMAGE", "TEXT"],
      });
      const input =
        "I would like to see a drawing of a house with the sun shining overhead. Drawn in crayon.";
      const res = await llm.stream(input);
      const resArray: AIMessageChunk[] = [];
      for await (const chunk of res) {
        resArray.push(chunk);
      }

      const typeBlock: Record<string, ContentBlock.Standard[]> = {};
      for (const chunk of resArray) {
        const modelProvider = chunk.response_metadata?.model_provider;
        expect(modelProvider).toEqual("google");
        const contentBlocks = chunk.contentBlocks;
        contentBlocks.forEach((block) => {
          const type = block.type;
          const currentTypeBlock = typeBlock[type] ?? [];
          currentTypeBlock.push(block);
          typeBlock[type] = currentTypeBlock;
        });
        await handleResult(contentBlocks);
      }

      expect(typeBlock.file?.length).toBeGreaterThanOrEqual(1);
    });

    test("draw - thinking", async () => {
      const llm = newChatGoogle({
        responseModalities: ["IMAGE", "TEXT"],
        maxReasoningTokens: -1,
      });
      const prompt =
        "I would like to see a drawing of a house with the sun shining overhead. Drawn in crayon.";
      const result: AIMessage = await llm.invoke(prompt);
      const types = await handleResult(result.contentBlocks);
      expect(types.unknown).toEqual(0);
      if (testConfig?.hasImageThoughts) {
        expect(types.file ?? 0).toEqual(1);
        expect(types.text ?? 0).toEqual(0);
        expect(types.reasoning ?? 0).toBeGreaterThanOrEqual(1); // Two text and one image reasoning, under some models
      } else {
        expect(types.file ?? 0).toEqual(1);
      }
    });

    describe.runIf(Boolean(testConfig?.hasImageEditFeatures))(
      "image editing features",
      () => {
        test("draw - transparent background", async () => {
          const llm = newChatGoogle({
            responseModalities: ["IMAGE", "TEXT"],
            imageConfig: {
              background: "TRANSPARENT",
            },
          });
          const prompt =
            "Draw a simple red apple icon on a transparent background.";
          const result: AIMessage = await llm.invoke(prompt);
          const types = await handleResult(result.contentBlocks);
          expect(types.unknown).toEqual(0);
          expect(types.file ?? 0).toBeGreaterThanOrEqual(1);
          const imageBlock = result.contentBlocks.find(
            (b): b is ContentBlock.Multimodal.File => b.type === "file"
          );
          // Transparent background images are returned as image/png
          expect(imageBlock?.mimeType).toEqual("image/png");
        });

        test("edit - upscale", async () => {
          const dataPath = "src/chat_models/tests/data/pattern-1024.png";
          const data64 = (await fs.readFile(dataPath)).toString("base64");
          const llm = newChatGoogle({
            responseModalities: ["IMAGE"],
            imageConfig: {
              task: "UPSCALE",
              imageSize: "2K",
            },
          });
          const message = new HumanMessage({
            content: [
              {
                type: "image",
                mimeType: "image/png",
                data: data64,
              },
            ],
            response_metadata: { output_version: "v1" },
          });
          const result: AIMessage = await llm.invoke([message]);
          const types = await handleResult(result.contentBlocks);
          expect(types.unknown).toEqual(0);
          expect(types.file ?? 0).toBeGreaterThanOrEqual(1);
        });

        test("edit - masked image", async () => {
          const basePath = "src/chat_models/tests/data/blue-square-512.png";
          const maskPath = "src/chat_models/tests/data/blue-square-mask.png";
          const base64 = (await fs.readFile(basePath)).toString("base64");
          const mask64 = (await fs.readFile(maskPath)).toString("base64");
          const llm = newChatGoogle({
            responseModalities: ["IMAGE", "TEXT"],
          });
          const message = new HumanMessage({
            content: [
              {
                type: "text",
                text: "Replace the masked center area with a yellow star.",
              },
              {
                type: "image",
                mimeType: "image/png",
                data: base64,
                metadata: {
                  imageMetadata: { referenceType: "BASE_IMAGE" },
                },
              },
              {
                type: "image",
                mimeType: "image/png",
                data: mask64,
                metadata: {
                  imageMetadata: { referenceType: "MASK" },
                },
              },
            ],
            response_metadata: { output_version: "v1" },
          });
          const result: AIMessage = await llm.invoke([message]);
          const types = await handleResult(result.contentBlocks);
          expect(types.unknown).toEqual(0);
          expect(types.file ?? 0).toBeGreaterThanOrEqual(1);
        });
      }
    );
  }
);

const ttsModelInfo: ModelInfo[] = filterTestableModels([
  (modelInfo: ModelInfo) => modelInfo.testConfig?.isTts === true,
]);

describe.each(ttsModelInfo)(
  "Google TTS ($model) $testConfig",
  ({ model, defaultGoogleParams, testConfig }: ModelInfo) => {
    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];

    let warnSpy: MockInstance<any>;

    let testSeq = 0;
    let imageSeq = 0;

    function newChatGoogle(
      fields?: DefaultGoogleParams
    ): ChatGoogle | ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const configParams:
        | ChatGoogleParams
        | ChatGoogleNodeParams
        | Record<string, any> = {
        responseModalities: ["AUDIO"],
      };
      const useNode = testConfig?.node ?? false;
      const useApiKey = testConfig?.useApiKey ?? !useNode;
      if (useApiKey) {
        configParams.apiKey = getEnvironmentVariable("TEST_API_KEY");
      }

      const params = {
        model,
        callbacks,
        ...configParams,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      if (useNode) {
        return new ChatGoogleNode(params);
      } else {
        return new ChatGoogle(params);
      }
    }

    beforeEach(async () => {
      imageSeq = 0;
      warnSpy = acquireWarnSpy();
      const delay = testConfig?.delay ?? 0;
      if (delay) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    });

    afterEach(() => {
      testSeq++;
      releaseWarnSpy(warnSpy);
    });

    async function openFile(block: ContentBlock.Multimodal.File) {
      await openFileCommon(block, testSeq, imageSeq++);
    }

    async function handleResult(blocks: ContentBlock.Standard[]) {
      for (const block of blocks) {
        if (block.type === "file") {
          await openFile(block as ContentBlock.Multimodal.File);
        } else if (block.type === "text") {
          // no-op
        } else {
          // no-op
        }
      }
    }

    test("single", async () => {
      const model = newChatGoogle({
        speechConfig: "Zubenelgenubi",
      });
      const prompt = "Say cheerfully: Have a wonderful day!";
      const res = await model.invoke(prompt);
      const content = res?.contentBlocks;
      await handleResult(content);
    });

    test("multiple", async () => {
      const model = newChatGoogle({
        speechConfig: [
          {
            speaker: "Joe",
            name: "Kore",
          },
          {
            speaker: "Jane",
            name: "Puck",
          },
        ],
      });
      const prompt = `
        TTS the following conversation between Joe and Jane:
        Joe: Hows it going today, Jane?
        Jane: Not too bad, how about you?
      `;
      const res = await model.invoke(prompt);
      const content = res?.contentBlocks;
      await handleResult(content);
    });

    test("multiple, with instructions", async () => {
      const model = newChatGoogle({
        speechConfig: [
          {
            speaker: "Joe",
            name: "Kore",
          },
          {
            speaker: "Jane",
            name: "Puck",
          },
        ],
      });
      const prompt = `
        TTS the following conversation between Joe and Jane.
        Pay attention to instructions about how each each person speaks,
        and other sounds they may make.
        Joe: Hows it going today, Jane?
        Jane: Not too bad, how about you?
        Joe: [Sighs and sounds tired] It has been a rough day.
        Joe: [Perks up] But the week should improve!
      `;
      const res = await model.invoke(prompt);
      const content = res?.contentBlocks;
      await handleResult(content);
    });

    test("stream multiple", async () => {
      const model = newChatGoogle({
        speechConfig: [
          {
            speaker: "Joe",
            name: "Kore",
          },
          {
            speaker: "Jane",
            name: "Puck",
          },
        ],
      });
      const prompt = `
        TTS the following conversation between Joe and Jane:
        Joe: Hows it going today, Jane?
        Jane: Not too bad, how about you?
        Joe: I think things are absolutely wonderful.
        Jane: Do you, now? Are you sure about that? Are you absolutely sure?
        Joe: Well, let's consider. (1) You and I are having this conversation,
          which is pretty remarkable. (2) I think I feel fine. Don't I?
        Jane: Well, I guess we should see about the outcome of this test, then.
        Joe: Wait, this is a test?
      `;
      const res = await model.stream(prompt);
      for await (const chunk of res) {
        const content = chunk?.contentBlocks;
        await handleResult(content);
      }
    }, 60000);
  }
);

const audioModelInfo: ModelInfo[] = filterTestableModels([
  (modelInfo: ModelInfo) => modelInfo.testConfig?.isAudio === true,
]);
console.log(audioModelInfo);

// Audio tests fail on Vertex
describe.each(audioModelInfo)(
  "Google Audio ($model) $testConfig",
  ({ model, defaultGoogleParams, testConfig }: ModelInfo) => {
    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];

    let warnSpy: MockInstance<any>;

    let testSeq = 0;
    let imageSeq = 0;

    function newChatGoogle(
      fields?: DefaultGoogleParams
    ): ChatGoogle | ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const configParams:
        | ChatGoogleParams
        | ChatGoogleNodeParams
        | Record<string, any> = {
        responseModalities: ["AUDIO"],
      };
      const useNode = testConfig?.node ?? false;
      const useApiKey = testConfig?.useApiKey ?? !useNode;
      if (useApiKey) {
        configParams.apiKey = getEnvironmentVariable("TEST_API_KEY");
      }

      const params = {
        model,
        callbacks,
        ...configParams,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      if (useNode) {
        return new ChatGoogleNode(params);
      } else {
        return new ChatGoogle(params);
      }
    }

    beforeEach(async () => {
      imageSeq = 0;
      warnSpy = acquireWarnSpy();
      const delay = testConfig?.delay ?? 0;
      if (delay) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    });

    afterEach(() => {
      testSeq++;
      releaseWarnSpy(warnSpy);
    });

    async function openFile(block: ContentBlock.Multimodal.File) {
      await openFileCommon(block, testSeq, imageSeq++);
    }

    async function handleResult(blocks: ContentBlock.Standard[]) {
      for (const block of blocks) {
        if (block.type === "file") {
          await openFile(block as ContentBlock.Multimodal.File);
        } else if (block.type === "text") {
          console.log(block.text);
        } else {
          console.log(`Block type: ${block.type}`);
        }
      }
    }

    function expectAudioBlock(blocks: ContentBlock.Standard[]) {
      const audioBlock = blocks.find(
        (b): b is ContentBlock.Multimodal.File => b.type === "file"
      );
      expect(audioBlock).toBeDefined();
      expect(audioBlock?.mimeType).toMatch(/^audio\//);
    }

    test("music", async () => {
      const llm = newChatGoogle();
      const prompt = `
        Create a song about LangChainJS and Gemini that includes
        references to a parrot.
        Style: salsa
      `;
      const res = await llm.invoke(prompt);
      const content = res?.contentBlocks;
      await handleResult(content);
      expectAudioBlock(content);
    });

    test("music - from image", async () => {
      const dataPath = "src/chat_models/tests/data/pattern-1024.png";
      const data64 = (await fs.readFile(dataPath)).toString("base64");
      const llm = newChatGoogle();
      const message = new HumanMessage({
        content: [
          {
            type: "image",
            mimeType: "image/png",
            data: data64,
          },
          {
            type: "text",
            text: "Compose an upbeat instrumental synthwave track inspired by the colors and geometric patterns in this image, featuring pulsing analog basslines and atmospheric pads. Instrumental only, no vocals.",
          },
        ],
        response_metadata: { output_version: "v1" },
      });
      const res = await llm.invoke([message]);
      const content = res?.contentBlocks;
      await handleResult(content);
      expectAudioBlock(content);
    });

    describe.runIf(Boolean(testConfig?.hasAudioEditFeatures))(
      "audio reference and editing features",
      () => {
        test("music - from instrumental audio reference", async () => {
          // Lyria 4 requires uploaded audio references to be purely instrumental
          // (vocals or speech trigger PROHIBITED_CONTENT).
          const dataPath = "src/chat_models/tests/data/instrumental-riff.wav";
          const data64 = (await fs.readFile(dataPath)).toString("base64");
          const llm = newChatGoogle();
          const message = new HumanMessage({
            content: [
              {
                type: "audio",
                mimeType: "audio/wav",
                data: data64,
              },
              {
                type: "text",
                text: "Use this instrumental riff's tempo and harmonic feel as inspiration to compose a warm lo-fi chillhop instrumental track with mellow Rhodes chords and a relaxed brush drum beat. Instrumental only, no vocals.",
              },
            ],
            response_metadata: { output_version: "v1" },
          });
          const res = await llm.invoke([message]);
          const content = res?.contentBlocks;
          await handleResult(content);
          expectAudioBlock(content);
        });

        test("music - multi-turn editing", async () => {
          const llm = newChatGoogle();

          const messages = [];
          const turn1Prompt = new HumanMessage(
            "A 45-second retro-futuristic electro-funk instrumental groove with an analog synth bass, electric piano chords, and crisp drums. Instrumental only, no vocals."
          );
          messages.push(turn1Prompt);
          const turn1 = await llm.invoke(messages);
          messages.push(turn1);
          await handleResult(turn1.contentBlocks);
          expectAudioBlock(turn1.contentBlocks);

          const turn2Prompt = new HumanMessage(
            "Replace the analog synth bass with a punchy slap-played electric bass and add a bright brass horn section while keeping the drums and groove."
          );
          messages.push(turn2Prompt);
          const turn2 = await llm.invoke(messages);
          await handleResult(turn2.contentBlocks);
          expectAudioBlock(turn2.contentBlocks);
        }, 240_000);
      }
    );
  }
);

// Vertex auth configuration only exists on the Node client params, so this
// section narrows ModelInfo rather than reusing DefaultGoogleParams (whose
// union type collapses to the web client, where googleAuthOptions is `never`).
type ToolHistoryModelInfo = Omit<ModelInfo, "defaultGoogleParams"> & {
  defaultGoogleParams?: Omit<ChatGoogleNodeParams, "model">;
};

const toolHistoryModelInfo: ToolHistoryModelInfo[] = [
  {
    model: "gemini-2.5-flash",
    defaultGoogleParams: {
      vertexai: true,
      location: "global",
      apiVersion: "v1",
      googleAuthOptions: {
        scopes: ["https://www.googleapis.com/auth/cloud-platform"],
        projectId: getEnvironmentVariable("GOOGLE_CLOUD_PROJECT"),
      },
    },
    testConfig: {
      node: true,
    },
  },
];

describe
  .skipIf(!getEnvironmentVariable("GOOGLE_CLOUD_PROJECT"))
  .each(toolHistoryModelInfo)(
  "Google Tool History ($model) $testConfig",
  ({ model, defaultGoogleParams }: ToolHistoryModelInfo) => {
    // Exercises the request shapes produced from tool-call histories against
    // the live Vertex AI API using Application Default Credentials. Vertex is
    // where a `user` content mixing a functionResponse with text parts gets
    // rejected or corrupted, and ADC keeps these tests independent of the
    // TEST_API_KEY harness used above. Skipped entirely unless
    // GOOGLE_CLOUD_PROJECT is configured.

    let recorder: GoogleRequestRecorder;
    let callbacks: BaseCallbackHandler[];

    function newChatGoogle(fields?: DefaultGoogleParams): ChatGoogleNode {
      recorder = new GoogleRequestRecorder();
      callbacks = buildTestCallbacks(recorder);

      const params = {
        model,
        callbacks,
        ...(defaultGoogleParams ?? {}),
        ...(fields ?? {}),
      };
      return new ChatGoogleNode(params);
    }

    // oxlint-disable-next-line @typescript-eslint/no-explicit-any
    type RecordedPart = Record<string, any>;
    type RecordedContent = { role: string; parts: RecordedPart[] };

    function recordedContents(
      recorderArg: GoogleRequestRecorder
    ): RecordedContent[] {
      return recorderArg.request?.body?.contents ?? [];
    }

    test("keeps a tool response turn separate from a following human message (#11444)", async () => {
      const llm = newChatGoogle().bindTools([readPages]);

      const messages: BaseMessage[] = [
        new HumanMessage("read it"),
        new AIMessage({
          content: "Reading the agreement now.",
          tool_calls: [
            {
              name: "read_document_pages",
              args: { fileId: "f1" },
              id: "call_1",
              type: "tool_call",
            },
          ],
        }),
        new ToolMessage({
          content: "page text",
          tool_call_id: "call_1",
          name: "read_document_pages",
        }),
        new HumanMessage("continue"),
      ];

      const result = await llm.invoke(messages);
      expect(result).toBeInstanceOf(AIMessage);

      // The emitted request must keep the tool response turn and the human
      // turn as SEPARATE user contents: a single user content mixing a
      // functionResponse with text is rejected outright by newer Gemini
      // models and corrupts generation on older ones.
      const contents = recordedContents(recorder);
      expect(contents).toHaveLength(4);

      expect(contents[2].role).toBe("user");
      expect(contents[2].parts).toHaveLength(1);
      expect(contents[2].parts[0]).toHaveProperty("functionResponse");
      expect(contents[2].parts[0].functionResponse.name).toBe(
        "read_document_pages"
      );

      expect(contents[3]).toEqual({
        role: "user",
        parts: [{ text: "continue" }],
      });
    });

    test("groups parallel tool responses into one user content", async () => {
      // Parallel tool calls are the one case where merging is REQUIRED:
      // all function responses for one model turn must share a single user
      // content with a part count matching the call count.
      const llm = newChatGoogle().bindTools([readPages]);

      const messages: BaseMessage[] = [
        new HumanMessage("Read both documents."),
        new AIMessage({
          content: "Reading both documents now.",
          tool_calls: [
            {
              name: "read_document_pages",
              args: { fileId: "f1" },
              id: "call_1",
              type: "tool_call",
            },
            {
              name: "read_document_pages",
              args: { fileId: "f2" },
              id: "call_2",
              type: "tool_call",
            },
          ],
        }),
        new ToolMessage({
          content: "page text for f1",
          tool_call_id: "call_1",
          name: "read_document_pages",
        }),
        new ToolMessage({
          content: "page text for f2",
          tool_call_id: "call_2",
          name: "read_document_pages",
        }),
      ];

      const result = await llm.invoke(messages);
      expect(result).toBeInstanceOf(AIMessage);

      const contents = recordedContents(recorder);
      expect(contents).toHaveLength(3);

      expect(contents[2].role).toBe("user");
      expect(contents[2].parts).toHaveLength(2);
      for (const part of contents[2].parts) {
        expect(part).toHaveProperty("functionResponse");
      }
      expect(contents[2].parts.map((p) => p.functionResponse.id)).toEqual([
        "call_1",
        "call_2",
      ]);
    });

    test("keeps a v1-path tool response turn separate from a following human message (#11444)", async () => {
      // Same contract as the legacy-path scenario, exercised through the v1
      // standard-content path (`output_version: "v1"`), which this package
      // stamps on messages it generates itself.
      const llm = newChatGoogle().bindTools([readPages]);

      const V1 = { output_version: "v1" } as const;
      const messages: BaseMessage[] = [
        new HumanMessage({ content: "read it", response_metadata: V1 }),
        new AIMessage({
          content: "Reading the agreement now.",
          tool_calls: [
            {
              name: "read_document_pages",
              args: { fileId: "f1" },
              id: "call_1",
              type: "tool_call",
            },
          ],
          response_metadata: V1,
        }),
        new ToolMessage({
          content: "page text",
          tool_call_id: "call_1",
          name: "read_document_pages",
          response_metadata: V1,
        }),
        new HumanMessage({ content: "continue", response_metadata: V1 }),
      ];

      const result = await llm.invoke(messages);
      expect(result).toBeInstanceOf(AIMessage);

      const contents = recordedContents(recorder);
      expect(contents).toHaveLength(4);

      // The v1 model turn keeps its functionCall part...
      expect(contents[1].role).toBe("model");
      expect(contents[1].parts.some((p) => "functionCall" in p)).toBe(true);

      // ...and the v1 tool turn carries ONLY its functionResponse, no text.
      expect(contents[2]).toEqual({
        role: "user",
        parts: [
          {
            functionResponse: {
              id: "call_1",
              name: "read_document_pages",
              response: { result: "page text" },
            },
          },
        ],
      });

      expect(contents[3]).toEqual({
        role: "user",
        parts: [{ text: "continue" }],
      });
    });
  }
);

describe.skipIf(!getEnvironmentVariable("TEST_API_KEY"))(
  "Google token usage & cost accounting root-cause checks (live API)",
  () => {
    test("llmOutput.tokenUsage vs usage_metadata across call styles (#11424)", async () => {
      async function run(streamingCtor: boolean, useStreamMethod: boolean) {
        let callbackResult: LLMResult | undefined;
        const llm = new ChatGoogle({
          model: "gemini-3.8-flash",
          apiKey: getEnvironmentVariable("TEST_API_KEY"),
          streaming: streamingCtor,
          callbacks: [
            {
              async handleLLMEnd(output: LLMResult) {
                callbackResult = output;
              },
            },
          ],
        });

        const prompt =
          "Write a 300 word essay about why the sky is blue, covering Rayleigh scattering, wavelength, and atmospheric composition.";
        let res: AIMessageChunk | AIMessage | null = null;
        if (useStreamMethod) {
          for await (const chunk of await llm.stream(prompt)) {
            res = res ? (res as AIMessageChunk).concat(chunk) : chunk;
          }
        } else {
          res = await llm.invoke(prompt);
        }
        return { res, callbackResult };
      }

      const nonStreaming = await run(false, false);
      const invokeStreaming = await run(true, false);
      const dotStream = await run(false, true);

      expect(nonStreaming.callbackResult?.llmOutput?.tokenUsage).toEqual({
        promptTokens: nonStreaming.res?.usage_metadata?.input_tokens,
        completionTokens: nonStreaming.res?.usage_metadata?.output_tokens,
        totalTokens: nonStreaming.res?.usage_metadata?.total_tokens,
      });

      expect(invokeStreaming.callbackResult?.llmOutput?.tokenUsage).toEqual({
        promptTokens: invokeStreaming.res?.usage_metadata?.input_tokens,
        completionTokens: invokeStreaming.res?.usage_metadata?.output_tokens,
        totalTokens: invokeStreaming.res?.usage_metadata?.total_tokens,
      });

      expect(dotStream.callbackResult?.llmOutput?.tokenUsage).toEqual({
        promptTokens: dotStream.res?.usage_metadata?.input_tokens,
        completionTokens: dotStream.res?.usage_metadata?.output_tokens,
        totalTokens: dotStream.res?.usage_metadata?.total_tokens,
      });
    });
  }
);
