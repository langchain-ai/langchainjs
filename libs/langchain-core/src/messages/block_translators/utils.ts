import type { ContentBlock } from "../content/index.js";
import type { FinishReason } from "../../language_models/event.js";

/**
 * Looks up a provider's raw finish reason, ignoring missing or non-string values.
 * @internal
 */
export function _mapFinishReason(
  raw: unknown,
  table: Readonly<Record<string, FinishReason>>
): FinishReason | undefined {
  if (typeof raw !== "string" || raw === "") return undefined;
  return Object.hasOwn(table, raw) ? table[raw] : "other";
}

export function _isContentBlock<T extends string>(
  block: unknown,
  type: T
): block is ContentBlock & { type: T } {
  return _isObject(block) && block.type === type;
}

export function _isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function _isArray<T>(value: unknown): value is T[] {
  return Array.isArray(value);
}

export function _isString(value: unknown): value is string {
  return typeof value === "string";
}

export function _isNumber(value: unknown): value is number {
  return typeof value === "number";
}

export function _isBytesArray(value: unknown): value is Uint8Array {
  // oxlint-disable-next-line no-instanceof/no-instanceof
  return value instanceof Uint8Array;
}

export function safeParseJson<T = unknown>(value: string): T | undefined {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export const iife = <T>(fn: () => T): T => fn();
