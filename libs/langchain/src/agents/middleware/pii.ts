import { z } from "zod/v3";
import { sha256 } from "@langchain/core/utils/hash";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import type { InferInteropZodInput } from "@langchain/core/utils/types";

import { createMiddleware } from "../middleware.js";

/**
 * Represents a detected PII match in content
 */
export interface PIIMatch {
  /**
   * The matched text
   */
  text: string;
  /**
   * The start index of the match
   */
  start: number;
  /**
   * The end index of the match
   */
  end: number;
}

/**
 * Error thrown when PII is detected and strategy is 'block'
 */
export class PIIDetectionError extends Error {
  constructor(
    public readonly piiType: string,
    public readonly matches: PIIMatch[]
  ) {
    super(`PII detected: ${piiType} found ${matches.length} occurrence(s)`);
    this.name = "PIIDetectionError";
  }
}

/**
 * Strategy for handling detected PII
 */
export type PIIStrategy = "block" | "redact" | "mask" | "hash";

/**
 * Built-in PII types
 */
export type BuiltInPIIType =
  | "email"
  | "credit_card"
  | "ip"
  | "mac_address"
  | "url";

/**
 * Custom detector function that takes content and returns matches
 */
export type PIIDetector = (content: string) => PIIMatch[];
export type Detector = PIIDetector | RegExp | string;

/**
 * Configuration for a redaction rule
 */
export interface RedactionRuleConfig {
  /**
   * Type of PII to detect (built-in or custom name)
   */
  piiType: BuiltInPIIType | string;
  /**
   * Strategy for handling detected PII
   */
  strategy: PIIStrategy;
  /**
   * Custom detector function or regex pattern string
   */
  detector?: Detector;
}

/**
 * Resolved redaction rule with a concrete detector function
 */
export interface ResolvedRedactionRule {
  piiType: string;
  strategy: PIIStrategy;
  detector: PIIDetector;
}

/**
 * Email detection regex pattern
 */
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * Credit card detection regex pattern (basic, will be validated with Luhn)
 */
const CREDIT_CARD_PATTERN = /\b(?:\d{4}[-\s]?){3}\d{4}\b/g;

/**
 * IP address detection regex pattern
 */
const IP_PATTERN =
  /\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b/g;

/**
 * MAC address detection regex pattern
 */
const MAC_ADDRESS_PATTERN = /\b(?:[0-9A-Fa-f]{2}[:-]){5}(?:[0-9A-Fa-f]{2})\b/g;

/**
 * URL detection regex pattern
 */
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+/gi;

/**
 * Luhn algorithm for credit card validation
 */
function luhnCheck(cardNumber: string): boolean {
  const digits = cardNumber.replace(/\D/g, "");
  let sum = 0;
  let isEven = false;

  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = parseInt(digits[i], 10);

    if (isEven) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }

    sum += digit;
    isEven = !isEven;
  }

  return sum % 10 === 0;
}

/**
 * Convert regex match to PIIMatch
 */
function regexMatchToPIIMatch(match: RegExpMatchArray): PIIMatch {
  return {
    text: match[0],
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  };
}

/**
 * Detect email addresses in content
 */
export function detectEmail(content: string): PIIMatch[] {
  const matches: PIIMatch[] = [];
  const regex = new RegExp(EMAIL_PATTERN);
  let match: RegExpMatchArray | null;

  while ((match = regex.exec(content)) !== null) {
    matches.push(regexMatchToPIIMatch(match));
  }

  return matches;
}

/**
 * Detect credit card numbers in content (validated with Luhn algorithm)
 */
export function detectCreditCard(content: string): PIIMatch[] {
  const matches: PIIMatch[] = [];
  const regex = new RegExp(CREDIT_CARD_PATTERN);
  let match: RegExpMatchArray | null;

  while ((match = regex.exec(content)) !== null) {
    const cardNumber = match[0].replace(/\D/g, "");
    // Credit cards are typically 13-19 digits
    if (
      cardNumber.length >= 13 &&
      cardNumber.length <= 19 &&
      luhnCheck(cardNumber)
    ) {
      matches.push(regexMatchToPIIMatch(match));
    }
  }

  return matches;
}

/**
 * Detect IP addresses in content (validated)
 */
export function detectIP(content: string): PIIMatch[] {
  const matches: PIIMatch[] = [];
  const regex = new RegExp(IP_PATTERN);
  let match: RegExpMatchArray | null;

  while ((match = regex.exec(content)) !== null) {
    const ip = match[0];
    // Additional validation: each octet should be 0-255
    const parts = ip.split(".");
    if (
      parts.length === 4 &&
      parts.every((part) => {
        const num = parseInt(part, 10);
        return num >= 0 && num <= 255;
      })
    ) {
      matches.push(regexMatchToPIIMatch(match));
    }
  }

  return matches;
}

/**
 * Detect MAC addresses in content
 */
export function detectMacAddress(content: string): PIIMatch[] {
  const matches: PIIMatch[] = [];
  const regex = new RegExp(MAC_ADDRESS_PATTERN);
  let match: RegExpMatchArray | null;

  while ((match = regex.exec(content)) !== null) {
    matches.push(regexMatchToPIIMatch(match));
  }

  return matches;
}

/**
 * Detect URLs in content
 */
export function detectUrl(content: string): PIIMatch[] {
  const matches: PIIMatch[] = [];
  const regex = new RegExp(URL_PATTERN);
  let match: RegExpMatchArray | null;

  while ((match = regex.exec(content)) !== null) {
    matches.push(regexMatchToPIIMatch(match));
  }

  return matches;
}

/**
 * Built-in detector map
 */
const BUILT_IN_DETECTORS: Record<BuiltInPIIType, PIIDetector> = {
  email: detectEmail,
  credit_card: detectCreditCard,
  ip: detectIP,
  mac_address: detectMacAddress,
  url: detectUrl,
};

/**
 * Resolve a redaction rule to a concrete detector function
 */
export function resolveRedactionRule(
  config: RedactionRuleConfig
): ResolvedRedactionRule {
  let detector: PIIDetector;

  if (config.detector) {
    if (typeof config.detector === "string") {
      // Regex pattern string
      const regex = new RegExp(config.detector, "g");
      detector = (content: string) => {
        const matches: PIIMatch[] = [];
        let match: RegExpMatchArray | null;
        const regexCopy = new RegExp(regex);

        while ((match = regexCopy.exec(content)) !== null) {
          matches.push(regexMatchToPIIMatch(match));
        }

        return matches;
      };
      // oxlint-disable-next-line no-instanceof/no-instanceof
    } else if (config.detector instanceof RegExp) {
      detector = (content: string) => {
        // oxlint-disable-next-line no-instanceof/no-instanceof
        if (!(config.detector instanceof RegExp)) {
          throw new Error("Detector is required");
        }
        const matches: PIIMatch[] = [];
        let match: RegExpMatchArray | null;
        while ((match = config.detector.exec(content)) !== null) {
          matches.push(regexMatchToPIIMatch(match));
        }

        return matches;
      };
    } else {
      detector = config.detector;
    }
  } else {
    // Use built-in detector
    const builtInType = config.piiType as BuiltInPIIType;
    if (!BUILT_IN_DETECTORS[builtInType]) {
      throw new Error(
        `Unknown PII type: ${config.piiType}. Must be one of: ${Object.keys(
          BUILT_IN_DETECTORS
        ).join(", ")}, or provide a custom detector.`
      );
    }
    detector = BUILT_IN_DETECTORS[builtInType];
  }

  return {
    piiType: config.piiType,
    strategy: config.strategy,
    detector,
  };
}

/**
 * Apply redact strategy: replace with [REDACTED_TYPE]
 */
function applyRedactStrategy(
  content: string,
  matches: PIIMatch[],
  piiType: string
): string {
  let result = content;
  // Process matches in reverse order to preserve indices
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    const replacement = `[REDACTED_${piiType.toUpperCase()}]`;
    result =
      result.slice(0, match.start) + replacement + result.slice(match.end);
  }
  return result;
}

/**
 * Apply mask strategy: partially mask PII (show last few characters)
 */
function applyMaskStrategy(
  content: string,
  matches: PIIMatch[],
  piiType: string
): string {
  let result = content;
  // Process matches in reverse order to preserve indices
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    const text = match.text;
    let masked: string;

    if (piiType === "credit_card") {
      // Show last 4 digits: ****-****-****-1234
      const digits = text.replace(/\D/g, "");
      const last4 = digits.slice(-4);
      masked = `****-****-****-${last4}`;
    } else if (piiType === "email") {
      // Show first char and domain: j***@example.com
      const [local, domain] = text.split("@");
      if (local && domain) {
        masked = `${local[0]}***@${domain}`;
      } else {
        masked = "***";
      }
    } else {
      // Default: show last 4 characters
      const visibleChars = Math.min(4, text.length);
      masked = `${"*".repeat(
        Math.max(0, text.length - visibleChars)
      )}${text.slice(-visibleChars)}`;
    }

    result = result.slice(0, match.start) + masked + result.slice(match.end);
  }
  return result;
}

/**
 * Apply hash strategy: replace with deterministic hash
 */
function applyHashStrategy(
  content: string,
  matches: PIIMatch[],
  piiType: string
): string {
  let result = content;
  // Process matches in reverse order to preserve indices
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    const hash = sha256(match.text).slice(0, 8);
    const replacement = `<${piiType}_hash:${hash}>`;
    result =
      result.slice(0, match.start) + replacement + result.slice(match.end);
  }
  return result;
}

/**
 * Apply strategy to content based on matches
 */
export function applyStrategy(
  content: string,
  matches: PIIMatch[],
  strategy: PIIStrategy,
  piiType: string
): string {
  if (matches.length === 0) {
    return content;
  }

  switch (strategy) {
    case "block":
      throw new PIIDetectionError(piiType, matches);
    case "redact":
      return applyRedactStrategy(content, matches, piiType);
    case "mask":
      return applyMaskStrategy(content, matches, piiType);
    case "hash":
      return applyHashStrategy(content, matches, piiType);
    default:
      throw new Error(`Unknown strategy: ${strategy}`);
  }
}

/**
 * Configuration schema for PII middleware
 */
const contextSchema = z.object({
  /**
   * Whether to check user messages before model call
   */
  applyToInput: z.boolean().optional(),
  /**
   * Whether to check AI messages after model call
   */
  applyToOutput: z.boolean().optional(),
  /**
   * Whether to check tool result messages after tool execution
   */
  applyToToolResults: z.boolean().optional(),
});

export type PIIMiddlewareConfig = InferInteropZodInput<typeof contextSchema>;

/**
 * Process content for PII detection and apply strategy
 */
function processContent(
  content: string,
  rule: ResolvedRedactionRule
): { content: string; matches: PIIMatch[] } {
  const matches = rule.detector(content);
  if (matches.length === 0) {
    return { content, matches: [] };
  }

  const sanitized = applyStrategy(
    content,
    matches,
    rule.strategy,
    rule.piiType
  );
  return { content: sanitized, matches };
}

/**
 * Walk a tool call's arguments and apply the rule to every string value.
 *
 * Tool arguments are the most direct way for a model to hand PII to another
 * system, so they are checked like message text. Object and array nesting is
 * preserved; only the strings that match are rewritten.
 *
 * Numbers are matched on their string form. A match on a number throws for
 * every strategy: rewriting it would have to return a string where the tool's
 * schema declares a number, so the call is rejected rather than passed through.
 */
function processArguments(
  value: unknown,
  rule: ResolvedRedactionRule
): { args: unknown; matched: boolean } {
  if (typeof value === "string") {
    const { content, matches } = processContent(value, rule);
    return { args: content, matched: matches.length > 0 };
  }

  if (typeof value === "number") {
    const matches = rule.detector(String(value));
    if (matches.length === 0) {
      return { args: value, matched: false };
    }
    // A number cannot be rewritten in place: redact, mask and hash would all
    // have to turn it into a string and break the tool's schema. Fail closed
    // for every strategy rather than pass a detected value through unhandled.
    throw new PIIDetectionError(rule.piiType, matches);
  }

  if (Array.isArray(value)) {
    let matched = false;
    const next = value.map((item) => {
      const result = processArguments(item, rule);
      matched = matched || result.matched;
      return result.args;
    });
    return { args: matched ? next : value, matched };
  }

  if (value !== null && typeof value === "object") {
    let matched = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>
    )) {
      const result = processArguments(item, rule);
      matched = matched || result.matched;
      next[key] = result.args;
    }
    return { args: matched ? next : value, matched };
  }

  return { args: value, matched: false };
}

/**
 * Creates a middleware that detects and handles personally identifiable information (PII)
 * in conversations.
 *
 * This middleware detects common PII types and applies configurable strategies to handle them.
 * It can detect emails, credit cards, IP addresses, MAC addresses, and URLs in both user input
 * and agent output.
 *
 * Built-in PII types:
 * - `email`: Email addresses
 * - `credit_card`: Credit card numbers (validated with Luhn algorithm)
 * - `ip`: IP addresses (validated)
 * - `mac_address`: MAC addresses
 * - `url`: URLs (both `http`/`https` and bare URLs)
 *
 * Strategies:
 * - `block`: Raise an exception when PII is detected
 * - `redact`: Replace PII with `[REDACTED_TYPE]` placeholders
 * - `mask`: Partially mask PII (e.g., `****-****-****-1234` for credit card)
 * - `hash`: Replace PII with deterministic hash (e.g., `<email_hash:a1b2c3d4>`)
 *
 * Strategy Selection Guide:
 * | Strategy | Preserves Identity? | Best For                                |
 * | -------- | ------------------- | --------------------------------------- |
 * | `block`  | N/A                 | Avoid PII completely                    |
 * | `redact` | No                  | General compliance, log sanitization    |
 * | `mask`   | No                  | Human readability, customer service UIs |
 * | `hash`   | Yes (pseudonymous)  | Analytics, debugging                    |
 *
 * Tool call arguments are scanned like message text. A numeric argument is matched on its
 * string form; because a number cannot be rewritten in place, any match rejects the call for
 * every strategy, `redact`, `mask` and `hash` included, instead of silently passing it through.
 *
 * @param piiType - Type of PII to detect. Can be a built-in type (`email`, `credit_card`, `ip`, `mac_address`, `url`) or a custom type name.
 * @param options - Configuration options
 * @param options.strategy - How to handle detected PII. Defaults to `"redact"`.
 * @param options.detector - Custom detector function or regex pattern string. If not provided, uses built-in detector for the `piiType`.
 * @param options.applyToInput - Whether to check user messages before model call. Defaults to `true`.
 * @param options.applyToOutput - Whether to check AI messages after model call. Defaults to `false`.
 * @param options.applyToToolResults - Whether to check tool result messages after tool execution. Defaults to `false`.
 *
 * @returns Middleware instance for use with `createAgent`
 *
 * @throws {PIIDetectionError} When PII is detected and strategy is `'block'`
 * @throws {Error} If `piiType` is not built-in and no detector is provided
 *
 * @example Basic usage
 * ```typescript
 * import { piiMiddleware } from "langchain";
 * import { createAgent } from "langchain";
 *
 * // Redact all emails in user input
 * const agent = createAgent({
 *   model: "openai:gpt-4",
 *   middleware: [
 *     piiMiddleware("email", { strategy: "redact" }),
 *   ],
 * });
 * ```
 *
 * @example Different strategies for different PII types
 * ```typescript
 * const agent = createAgent({
 *   model: "openai:gpt-4o",
 *   middleware: [
 *     piiMiddleware("credit_card", { strategy: "mask" }),
 *     piiMiddleware("url", { strategy: "redact" }),
 *     piiMiddleware("ip", { strategy: "hash" }),
 *   ],
 * });
 * ```
 *
 * @example Custom PII type with regex
 * ```typescript
 * const agent = createAgent({
 *   model: "openai:gpt-4",
 *   middleware: [
 *     piiMiddleware("api_key", {
 *       detector: "sk-[a-zA-Z0-9]{32}",
 *       strategy: "block",
 *     }),
 *   ],
 * });
 * ```
 *
 * @public
 */
export function piiMiddleware(
  piiType: BuiltInPIIType | string,
  options: {
    strategy?: PIIStrategy;
    detector?: Detector;
    applyToInput?: boolean;
    applyToOutput?: boolean;
    applyToToolResults?: boolean;
  } = {}
) {
  const { strategy = "redact", detector } = options;
  const resolvedRule = resolveRedactionRule({
    piiType,
    strategy,
    detector,
  });

  const middlewareName = `PIIMiddleware[${resolvedRule.piiType}]`;

  return createMiddleware({
    name: middlewareName,
    contextSchema,
    beforeModel: async (state, runtime) => {
      const applyToInput =
        runtime.context.applyToInput ?? options.applyToInput ?? true;
      const applyToToolResults =
        runtime.context.applyToToolResults ??
        options.applyToToolResults ??
        false;

      if (!applyToInput && !applyToToolResults) {
        return;
      }

      const messages = state.messages;
      if (!messages || messages.length === 0) {
        return;
      }

      const newMessages = [...messages];
      let anyModified = false;

      // Check user input if enabled
      if (applyToInput) {
        // Get last user message
        let lastUserIdx: number | null = null;
        for (let i = messages.length - 1; i >= 0; i--) {
          if (HumanMessage.isInstance(messages[i])) {
            lastUserIdx = i;
            break;
          }
        }

        if (lastUserIdx !== null) {
          const lastUserMsg = messages[lastUserIdx];
          if (lastUserMsg && lastUserMsg.content) {
            const content = String(lastUserMsg.content);
            const { content: newContent, matches } = processContent(
              content,
              resolvedRule
            );

            if (matches.length > 0) {
              newMessages[lastUserIdx] = new HumanMessage({
                content: newContent,
                id: lastUserMsg.id,
                name: lastUserMsg.name,
              });
              anyModified = true;
            }
          }
        }
      }

      // Check tool results if enabled
      if (applyToToolResults) {
        // Find the last AIMessage, then process all ToolMessage objects after it
        let lastAiIdx: number | null = null;
        for (let i = messages.length - 1; i >= 0; i--) {
          if (AIMessage.isInstance(messages[i])) {
            lastAiIdx = i;
            break;
          }
        }

        if (lastAiIdx !== null) {
          // Get all tool messages after the last AI message
          for (let i = lastAiIdx + 1; i < messages.length; i++) {
            const msg = messages[i];
            if (ToolMessage.isInstance(msg)) {
              if (!msg.content) {
                continue;
              }

              const content = String(msg.content);
              const { content: newContent, matches } = processContent(
                content,
                resolvedRule
              );

              if (matches.length > 0) {
                newMessages[i] = new ToolMessage({
                  content: newContent,
                  id: msg.id,
                  name: msg.name,
                  tool_call_id: msg.tool_call_id,
                });
                anyModified = true;
              }
            }
          }
        }
      }

      if (anyModified) {
        return { messages: newMessages };
      }

      return;
    },
    afterModel: async (state, runtime) => {
      const applyToOutput =
        runtime.context.applyToOutput ?? options.applyToOutput ?? false;

      if (!applyToOutput) {
        return;
      }

      const messages = state.messages;
      if (!messages || messages.length === 0) {
        return;
      }

      // Get last AI message
      let lastAiIdx: number | null = null;
      let lastAiMsg: AIMessage | null = null;
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (AIMessage.isInstance(msg)) {
          lastAiMsg = msg;
          lastAiIdx = i;
          break;
        }
      }

      if (lastAiIdx === null || !lastAiMsg) {
        return;
      }

      let newContent = lastAiMsg.content;
      let anyModified = false;

      // Detect PII in message content. A message that only carries tool calls
      // usually has empty content, so an empty message is still inspected below
      // instead of returning early.
      if (lastAiMsg.content) {
        const { content, matches } = processContent(
          String(lastAiMsg.content),
          resolvedRule
        );
        if (matches.length > 0) {
          newContent = content;
          anyModified = true;
        }
      }

      // Tool call arguments carry the same data as the message text.
      const toolCalls = (lastAiMsg.tool_calls ?? []).map((toolCall) => {
        const { args, matched } = processArguments(toolCall.args, resolvedRule);
        if (!matched) {
          return toolCall;
        }
        anyModified = true;
        return { ...toolCall, args: args as Record<string, unknown> };
      });

      const invalidToolCalls = (lastAiMsg.invalid_tool_calls ?? []).map(
        (toolCall) => {
          if (typeof toolCall.args !== "string") {
            return toolCall;
          }
          const { args, matched } = processArguments(
            toolCall.args,
            resolvedRule
          );
          if (!matched) {
            return toolCall;
          }
          anyModified = true;
          return { ...toolCall, args: args as string };
        }
      );

      if (!anyModified) {
        return;
      }

      // Create updated message
      const updatedMessage = new AIMessage({
        content: newContent,
        id: lastAiMsg.id,
        name: lastAiMsg.name,
        tool_calls: toolCalls,
        invalid_tool_calls: invalidToolCalls,
        additional_kwargs: lastAiMsg.additional_kwargs,
        response_metadata: lastAiMsg.response_metadata,
        usage_metadata: lastAiMsg.usage_metadata,
      });

      // Return updated messages
      const newMessages = [...messages];
      newMessages[lastAiIdx] = updatedMessage;
      return { messages: newMessages };
    },
  });
}
