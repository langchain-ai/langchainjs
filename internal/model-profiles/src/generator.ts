import * as fs from "node:fs";
import * as path from "node:path";
import { format, type FormatConfig } from "oxfmt";
import type { ModelProfile } from "@langchain/core/language_models/profile";
import type { Model, ProviderMap } from "./api-schema.js";
import { type ModelProfileOverride, applyOverrides } from "./config.js";
import { findMonorepoRoot, validatePathInMonorepo } from "./config.js";

/**
 * Converts a Model from the API schema to a ModelProfile.
 */
function modelToProfile(model: Model): ModelProfile {
  return {
    maxInputTokens: model.limit?.context,
    imageInputs: model.modalities?.input?.includes("image") ?? false,
    audioInputs: model.modalities?.input?.includes("audio") ?? false,
    pdfInputs: model.modalities?.input?.includes("pdf") ?? false,
    videoInputs: model.modalities?.input?.includes("video") ?? false,
    maxOutputTokens: model.limit?.output,
    reasoningOutput: model.reasoning ?? false,
    imageOutputs: model.modalities?.output?.includes("image") ?? false,
    audioOutputs: model.modalities?.output?.includes("audio") ?? false,
    videoOutputs: model.modalities?.output?.includes("video") ?? false,
    toolCalling: model.tool_call ?? false,
    structuredOutput: model.structured_output ?? false,
  };
}

/**
 * Converts a JavaScript value to TypeScript source for an expression.
 */
function valueToSource(value: unknown): string {
  if (value === undefined || value === null) {
    return "undefined";
  }
  if (
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => valueToSource(item)).join(", ")}]`;
  }
  // Fallback to a JSON string for complex types
  return JSON.stringify(JSON.stringify(value));
}

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Converts an object key to TypeScript source, quoting it unless it is a
 * plain identifier.
 */
function keyToSource(key: string): string {
  return IDENTIFIER_PATTERN.test(key) ? key : JSON.stringify(key);
}

/**
 * Converts a camelCase field name to a CONSTANT_CASE identifier.
 */
function toConstantName(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
}

/**
 * Array-valued fields (e.g. `fileMimeTypes`) are often identical across many
 * models. Rather than duplicating the literal in every model's object,
 * assign each distinct repeated array a shared top-level constant and
 * reference it by name wherever it appears.
 */
function hoistSharedArrayConstants(models: Record<string, ModelProfile>): {
  declarations: string[];
  identifierFor: Map<string, string>;
} {
  const groups = new Map<
    string,
    { key: string; value: unknown[]; count: number }
  >();
  for (const profile of Object.values(models)) {
    for (const [key, value] of Object.entries(profile)) {
      if (!Array.isArray(value)) continue;
      const groupKey = `${key}\u0000${JSON.stringify(value)}`;
      const existing = groups.get(groupKey);
      if (existing) existing.count += 1;
      else groups.set(groupKey, { key, value, count: 1 });
    }
  }

  const usedNames = new Map<string, number>();
  const identifierFor = new Map<string, string>();
  const declarations: string[] = [];
  for (const [groupKey, group] of groups) {
    if (group.count < 2) continue; // not worth hoisting a one-off value
    const baseName = toConstantName(group.key);
    const suffix = usedNames.get(baseName) ?? 0;
    usedNames.set(baseName, suffix + 1);
    const identifier = suffix === 0 ? baseName : `${baseName}_${suffix + 1}`;
    identifierFor.set(groupKey, identifier);
    declarations.push(`const ${identifier} = ${valueToSource(group.value)};`);
  }
  return { declarations, identifierFor };
}

/**
 * Generates TypeScript source for the model profiles module.
 *
 * The output is assembled as text, not with the TypeScript compiler API,
 * because TypeScript 7 no longer ships that API. Oxfmt formats it afterwards.
 *
 * Models are sorted by ID so the output, including the names of shared
 * constants, does not depend on the order models.dev returns them in.
 */
function generateTypeScript(
  unsortedModels: Record<string, ModelProfile>
): string {
  const models = Object.fromEntries(
    Object.entries(unsortedModels).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    )
  );
  const { declarations: sharedConstantDeclarations, identifierFor } =
    hoistSharedArrayConstants(models);

  const modelEntries = Object.entries(models).map(([modelName, profile]) => {
    const properties = Object.entries(profile)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => {
        const sharedIdentifier = Array.isArray(value)
          ? identifierFor.get(`${key}\u0000${JSON.stringify(value)}`)
          : undefined;
        return `    ${keyToSource(key)}: ${
          sharedIdentifier ?? valueToSource(value)
        },`;
      });
    return [`  ${JSON.stringify(modelName)}: {`, ...properties, "  },"].join(
      "\n"
    );
  });

  return [
    "/**",
    " * This file was automatically generated by an automated script. Do not edit manually.",
    " */",
    'import type { ModelProfile } from "@langchain/core/language_models/profile";',
    ...sharedConstantDeclarations,
    "const PROFILES: Record<string, ModelProfile> = {",
    ...modelEntries,
    "};",
    "export default PROFILES;",
    "",
  ].join("\n");
}

/**
 * Fetches provider data from the models.dev API.
 */
async function fetchProviderData(): Promise<ProviderMap> {
  const response = await fetch("https://models.dev/api.json", {
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch models.dev API: ${response.statusText}`);
  }

  return (await response.json()) as ProviderMap;
}

/**
 * Generates model profiles for a provider with overrides applied.
 */
export async function generateModelProfiles(
  providerId: string,
  providerOverrides: ModelProfileOverride,
  modelOverrides: Record<string, ModelProfileOverride>,
  outputPath: string
): Promise<void> {
  console.log(`Fetching provider data from models.dev API...`);
  const data = await fetchProviderData();

  const provider = data[providerId];
  if (!provider) {
    throw new Error(`Provider "${providerId}" not found in models.dev API`);
  }

  console.log(
    `Found provider "${providerId}" with ${
      Object.keys(provider.models).length
    } models`
  );

  const profiles: Record<string, ModelProfile> = {};

  for (const [modelName, modelData] of Object.entries(provider.models)) {
    const baseProfile = modelToProfile(modelData);
    const modelSpecificOverrides = modelOverrides[modelName];

    const finalProfile = applyOverrides(
      baseProfile,
      providerOverrides,
      modelSpecificOverrides
    );

    profiles[modelName] = finalProfile;
  }

  // A model that models.dev doesn't list, such as one in limited access, gets
  // a profile built from its overrides alone.
  for (const [modelName, modelSpecificOverrides] of Object.entries(
    modelOverrides
  )) {
    if (modelName in profiles) continue;
    profiles[modelName] = applyOverrides(
      {},
      providerOverrides,
      modelSpecificOverrides
    );
  }

  const typescriptCode = generateTypeScript(profiles);

  // Validate that the output path is within the monorepo (defensive check)
  // outputPath should already be validated by parseConfig, but we validate again for safety
  const resolvedOutputPath = validatePathInMonorepo(outputPath);

  // Ensure the directory exists
  const outputDir = path.dirname(resolvedOutputPath);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Format with Oxfmt using project's configuration
  let formattedCode: string;
  try {
    const oxfmtConfig = await loadOxfmtConfig();
    const result = await format(
      resolvedOutputPath,
      typescriptCode,
      oxfmtConfig
    );
    if (result.errors.length > 0) {
      throw new Error(result.errors[0]?.message ?? "Unknown oxfmt error");
    }
    formattedCode = result.code;
  } catch (error) {
    console.warn(
      "⚠️ Failed to format code with oxfmt, using unformatted code:",
      error instanceof Error ? error.message : String(error)
    );
    formattedCode = typescriptCode;
  }

  fs.writeFileSync(resolvedOutputPath, formattedCode, "utf-8");
  console.log(`✅ Generated model profiles file: ${resolvedOutputPath}`);
}

/**
 * Copies `text` while skipping over JSON string literals untouched, letting
 * `handle` decide what to emit for every character outside a string.
 */
function mapOutsideStrings(
  text: string,
  handle: (index: number) => { emit: string; next: number }
): string {
  let result = "";
  let index = 0;
  while (index < text.length) {
    if (text[index] === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      result += text.slice(index, end + 1);
      index = end + 1;
    } else {
      const { emit, next } = handle(index);
      result += emit;
      index = next;
    }
  }
  return result;
}

/**
 * Turns JSONC text into plain JSON by removing `//` and `/* *\/` comments and
 * trailing commas, leaving string contents untouched.
 */
export function stripJsonComments(text: string): string {
  const withoutComments = mapOutsideStrings(text, (index) => {
    if (text.startsWith("//", index)) {
      const end = text.indexOf("\n", index);
      return { emit: "", next: end === -1 ? text.length : end };
    }
    if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      return { emit: "", next: end === -1 ? text.length : end + 2 };
    }
    return { emit: text[index], next: index + 1 };
  });
  return mapOutsideStrings(withoutComments, (index) => {
    const char = withoutComments[index];
    if (char === "," && /^\s*[}\]]/.test(withoutComments.slice(index + 1))) {
      return { emit: "", next: index + 1 };
    }
    return { emit: char, next: index + 1 };
  });
}

const OXFMT_CONFIG_FILES = [".oxfmtrc.jsonc", ".oxfmtrc.json"];
let cachedOxfmtConfig: FormatConfig | undefined;

async function loadOxfmtConfig(): Promise<FormatConfig | undefined> {
  if (cachedOxfmtConfig) return cachedOxfmtConfig;

  const monorepoRoot = findMonorepoRoot();
  for (const filename of OXFMT_CONFIG_FILES) {
    const configPath = path.join(monorepoRoot, filename);
    try {
      const raw = await fs.promises.readFile(configPath, "utf-8");
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(stripJsonComments(raw)) as Record<string, unknown>;
      } catch (parseError) {
        const msg = `Failed to parse ${configPath}: ${
          parseError instanceof Error ? parseError.message : String(parseError)
        }`;
        throw new Error(msg);
      }
      if ("$schema" in parsed) {
        delete parsed.$schema;
      }
      cachedOxfmtConfig = parsed as FormatConfig;
      return cachedOxfmtConfig;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }

  return undefined;
}
