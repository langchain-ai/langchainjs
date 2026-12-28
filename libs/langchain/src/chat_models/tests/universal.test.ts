import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatOpenAI } from "@langchain/openai";
import type { ChatAnthropic } from "@langchain/anthropic";

import { FakeListChatModel } from "@langchain/core/utils/testing";
import { z } from "zod/v4";

import { initChatModel } from "../universal.js";

const LANGSMITH_ENVIRONMENT_VARIABLES = [
  "LANGSMITH_GATEWAY",
  "LANGSMITH_GATEWAY_API_KEY",
  "LANGSMITH_API_KEY",
];

describe("Will appropriately infer a model profiles", () => {
  it("when provided a profile", async () => {
    const model = await initChatModel("gpt-4o-mini", {
      profile: {
        maxInputTokens: 100000,
      },
    });
    expect(model.profile.maxInputTokens).toBe(100000);
  });

  it("when it should be inferred from the model instance", async () => {
    const model = await initChatModel("gpt-4o-mini", {
      temperature: 0,
    });
    expect(model.profile.maxInputTokens).toBeDefined();
  });
});

describe("initChatModel configurableFields", () => {
  const swap = {
    configurable: { model: "claude-sonnet-4-5", modelProvider: "anthropic" },
  };

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ignores runtime model overrides when configurableFields is not set", async () => {
    const model = await initChatModel("openai:gpt-4o-mini");
    const chat = (await model._getModelInstance(swap)) as ChatOpenAI;

    expect(chat._llmType()).toBe("openai");
    expect(chat.model).toBe("gpt-4o-mini");
  });

  it("applies runtime model overrides for explicit configurableFields", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      configurableFields: ["model", "modelProvider"],
    });
    const chat = (await model._getModelInstance(swap)) as ChatAnthropic;

    expect(chat._llmType()).toBe("anthropic");
    expect(chat.model).toBe("claude-sonnet-4-5");
  });
});

describe("initChatModel LangSmith provider", () => {
  beforeEach(() => {
    for (const name of LANGSMITH_ENVIRONMENT_VARIABLES) {
      vi.stubEnv(name, "");
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the default gateway and gateway API key", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3");
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.model).toBe("moonshotai/kimi-k3");
    expect(chat.clientConfig.baseURL).toBe(
      "https://gateway.smith.langchain.com/v1"
    );
    expect(chat.apiKey).toBe("gateway-key");
    expect(chat.useResponsesApi).toBe(true);
  });

  it("falls back to the LangSmith API key", async () => {
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3");
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.apiKey).toBe("langsmith-key");
  });

  it("uses a custom gateway URL and always enables the Responses API", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "https://eu.gateway.example.com/");
    vi.stubEnv("LANGSMITH_API_KEY", "langsmith-key");

    const model = await initChatModel("moonshotai/kimi-k3", {
      modelProvider: "langsmith",
      useResponsesApi: false,
    });
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.clientConfig.baseURL).toBe("https://eu.gateway.example.com/v1");
    expect(chat.apiKey).toBe("langsmith-key");
    expect(chat.useResponsesApi).toBe(true);
  });

  it("preserves explicit gateway configuration", async () => {
    vi.stubEnv("LANGSMITH_GATEWAY", "https://eu.gateway.example.com");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "gateway-key");

    const model = await initChatModel("langsmith:moonshotai/kimi-k3", {
      apiKey: "explicit-key",
      configuration: {
        baseURL: "https://apac.gateway.example.com/v1",
      },
    });
    const chat = (await model._getModelInstance()) as ChatOpenAI;

    expect(chat.clientConfig.baseURL).toBe(
      "https://apac.gateway.example.com/v1"
    );
    expect(chat.apiKey).toBe("explicit-key");
  });
});

class RecordingChatModel extends FakeListChatModel {
  fields: Record<string, unknown>;

  constructor(fields: Record<string, unknown>) {
    super({ responses: ['{"answer":"from override"}'] });
    this.fields = fields;
  }
}

describe("initChatModel providers", () => {
  const providers = { "google-vertexai": RecordingChatModel };

  it("uses the class given for a provider prefix", async () => {
    const model = await initChatModel("google-vertexai:gemini-2.5-flash", {
      providers,
      location: "us-central1",
    });
    const chat = await model._getModelInstance();

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect((chat as RecordingChatModel).fields).toEqual({
      model: "gemini-2.5-flash",
      location: "us-central1",
    });
  });

  it("uses the class for an inferred provider", async () => {
    const model = await initChatModel("gemini-2.5-flash", { providers });

    expect(await model._getModelInstance()).toBeInstanceOf(RecordingChatModel);
  });

  it("uses the class for an explicit modelProvider", async () => {
    const model = await initChatModel("gemini-2.5-flash", {
      modelProvider: "google-vertexai",
      providers,
    });

    expect(await model._getModelInstance()).toBeInstanceOf(RecordingChatModel);
  });

  it("accepts a provider that isn't built in", async () => {
    const model = await initChatModel("acme:my-model", {
      providers: { acme: RecordingChatModel },
    });
    const chat = (await model._getModelInstance()) as RecordingChatModel;

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect(chat.fields.model).toBe("my-model");
  });

  it("keeps the built-in class for other providers", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      providers,
      apiKey: "test-key",
    });

    expect((await model._getModelInstance()).getName()).toBe("ChatOpenAI");
  });

  it("ignores inherited keys", async () => {
    await expect(
      initChatModel("toString:my-model", { providers })
    ).rejects.toThrow("Unable to infer model provider");
    await expect(
      initChatModel("my-model", { modelProvider: "toString", providers })
    ).rejects.toThrow("Unsupported { modelProvider: toString }");
  });

  it("lists custom providers in the unsupported provider error", async () => {
    await expect(
      initChatModel("my-model", {
        modelProvider: "unknown",
        providers: { acme: RecordingChatModel },
      })
    ).rejects.toThrow(/Supported model providers are: .*, acme$/);
  });

  it("copies the providers it is given", async () => {
    const mutable: Record<string, typeof RecordingChatModel> = {
      ...providers,
    };
    const model = await initChatModel("gemini-2.5-flash", {
      providers: mutable,
    });
    delete mutable["google-vertexai"];

    const result = await model.withConfig({ tags: ["test"] }).invoke("hi");

    expect(result.content).toBe('{"answer":"from override"}');
  });

  it("doesn't let a runtime value replace the classes", async () => {
    class OtherChatModel extends RecordingChatModel {}
    const model = await initChatModel("gemini-2.5-flash", {
      configurableFields: "any",
      providers,
    });
    const chat = await model._getModelInstance({
      configurable: { providers: { "google-vertexai": OtherChatModel } },
    });

    expect(chat).toBeInstanceOf(RecordingChatModel);
    expect(chat).not.toBeInstanceOf(OtherChatModel);
  });

  it("keeps the classes after bindTools, withStructuredOutput and withConfig", async () => {
    const model = await initChatModel("gemini-2.5-flash", { providers });

    const withTools = await model.bindTools([]).invoke("hi");
    const withStructuredOutput = await model
      .withStructuredOutput(z.object({ answer: z.string() }))
      .invoke("hi");
    const withConfig = await model.withConfig({ tags: ["test"] }).invoke("hi");

    expect(withStructuredOutput).toEqual({ answer: "from override" });
    expect(withTools.content).toBe('{"answer":"from override"}');
    expect(withConfig.content).toBe('{"answer":"from override"}');
  });

  it("uses the classes for a model chosen at runtime", async () => {
    const model = await initChatModel("openai:gpt-4o-mini", {
      configurableFields: ["model", "modelProvider"],
      apiKey: "test-key",
      providers,
    });
    const chat = await model._getModelInstance({
      configurable: {
        model: "gemini-2.5-flash",
        modelProvider: "google-vertexai",
      },
    });

    expect(chat).toBeInstanceOf(RecordingChatModel);
  });
});

describe("ConfigurableModel.withConfig strict type compatibility", () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const pkgRoot = fs.realpathSync(path.resolve(testDir, "../../.."));
  const pkgDistDir = path.resolve(pkgRoot, "dist");
  const coreDistDir = path.resolve(pkgRoot, "../langchain-core/dist");
  const universalDts = path.resolve(pkgDistDir, "chat_models/universal.d.ts");
  const tscScript = path.resolve(pkgRoot, "node_modules/typescript/bin/tsc");

  function isPathInside(targetPath: string, parentDir: string): boolean {
    const rel = path.relative(parentDir, targetPath);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  }

  const knownUnrelatedDependencyDiagnostics: ReadonlyArray<{
    code: string;
    matchesFile: (resolvedFile: string, normalizedFile: string) => boolean;
  }> = [
    {
      code: "TS2416",
      matchesFile: (resolvedFile) =>
        isPathInside(resolvedFile, coreDistDir) &&
        path.relative(coreDistDir, resolvedFile).split(path.sep).join("/") ===
          "tools/index.d.ts",
    },
    {
      code: "TS2550",
      matchesFile: (resolvedFile) =>
        isPathInside(resolvedFile, coreDistDir) &&
        path.relative(coreDistDir, resolvedFile).split(path.sep).join("/") ===
          "utils/stream.d.ts",
    },
    {
      code: "TS2420",
      matchesFile: (_resolvedFile, normalizedFile) =>
        normalizedFile.endsWith("/node_modules/langsmith/lib/run_trees.d.mts"),
    },
  ];

  function isAllowedUnrelatedDependencyDiagnostic(
    line: string,
    cwd: string
  ): boolean {
    const match = line.match(/^(.+?)\(\d+,\d+\): error (TS\d+):/);
    if (!match) {
      return false;
    }
    const resolvedFile = path.resolve(cwd, match[1]);
    if (
      isPathInside(resolvedFile, cwd) ||
      isPathInside(resolvedFile, pkgDistDir)
    ) {
      return false;
    }
    const normalizedFile = resolvedFile.split(path.sep).join("/");
    const code = match[2];
    return knownUnrelatedDependencyDiagnostics.some(
      (entry) =>
        entry.code === code && entry.matchesFile(resolvedFile, normalizedFile)
    );
  }

  function compileFixture(options: {
    exactOptionalPropertyTypes: boolean;
    skipLibCheck: boolean;
  }) {
    expect(
      fs.existsSync(universalDts),
      `Expected built declaration file at ${universalDts}`
    ).toBe(true);
    expect(
      fs.existsSync(tscScript),
      `Expected TypeScript CLI script at ${tscScript}`
    ).toBe(true);

    const tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "langchain-eopt-"))
    );
    try {
      const fixturePath = path.join(tmpDir, "check.ts");
      const tsconfigPath = path.join(tmpDir, "tsconfig.json");
      fs.writeFileSync(
        fixturePath,
        [
          "import {",
          "  initChatModel,",
          "  type ConfigurableModel,",
          "  type ConfigurableChatModelCallOptions,",
          '} from "langchain/chat_models/universal";',
          'import type { RunnableConfig } from "@langchain/core/runnables";',
          "",
          "export async function existingCallers<",
          "  C extends ConfigurableChatModelCallOptions",
          ">(",
          "  name: string,",
          "  runnableConfig: RunnableConfig,",
          "  partialOptions: Partial<C>,",
          "  concreteModel: ConfigurableModel",
          ") {",
          "  const genericModel = await initChatModel<string, C>(name);",
          "  genericModel.withConfig();",
          '  genericModel.withConfig({ tags: ["batch"] });',
          "  genericModel.withConfig(runnableConfig);",
          "  genericModel.withConfig(partialOptions);",
          "",
          "  concreteModel.withConfig();",
          '  concreteModel.withConfig({ tags: ["batch"], runName: "test" });',
          "  concreteModel.withConfig(runnableConfig);",
          "  concreteModel.withConfig({ timeout: 1000 });",
          "}",
          "",
        ].join("\n")
      );
      fs.writeFileSync(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              strict: true,
              exactOptionalPropertyTypes: options.exactOptionalPropertyTypes,
              noEmit: true,
              skipLibCheck: options.skipLibCheck,
              paths: {
                "langchain/chat_models/universal": [universalDts],
                "@langchain/core/*": [path.join(coreDistDir, "*")],
              },
            },
            include: ["check.ts"],
          },
          null,
          2
        )
      );
      const result = spawnSync(
        process.execPath,
        [tscScript, "--pretty", "false", "-p", tsconfigPath],
        {
          cwd: tmpDir,
          encoding: "utf8",
        }
      );
      return {
        cwd: tmpDir,
        status: result.status,
        signal: result.signal,
        error: result.error,
        output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  function assertCompilerCompleted(result: ReturnType<typeof compileFixture>) {
    expect(result.error, result.output).toBeUndefined();
    expect(result.signal, result.output).toBeNull();
    expect(result.status, result.output).not.toBeNull();
  }

  it.each([true, false])(
    "type-checks existing and generic withConfig callers with exactOptionalPropertyTypes=%s",
    (exactOptionalPropertyTypes) => {
      const result = compileFixture({
        exactOptionalPropertyTypes,
        skipLibCheck: true,
      });
      assertCompilerCompleted(result);
      expect(result.status, result.output).toBe(0);
    }
  );

  it("emits no declaration errors in universal.d.ts with exactOptionalPropertyTypes=true", () => {
    const result = compileFixture({
      exactOptionalPropertyTypes: true,
      skipLibCheck: false,
    });
    assertCompilerCompleted(result);
    const diagnosticLines = result.output
      .split(/\r?\n/)
      .filter((line) => /\berror TS\d+:/.test(line));
    if (result.status !== 0) {
      expect(diagnosticLines.length, result.output).toBeGreaterThan(0);
    }
    const unexpectedDiagnostics = diagnosticLines.filter(
      (line) => !isAllowedUnrelatedDependencyDiagnostic(line, result.cwd)
    );
    expect(unexpectedDiagnostics, result.output).toEqual([]);
  });
});
