/**
 * Request rules for newer Claude models that Bedrock rejects with a 400.
 * See https://platform.claude.com/docs/en/build-with-claude/thinking
 */
export interface ClaudeRequestRules {
  /** Rejects forced tool use (`any` / `tool` tool choice) on every request. */
  rejectsForcedToolChoice: boolean;
  /** Rejects `budget_tokens` thinking; only adaptive thinking is accepted. */
  rejectsBudgetThinking: boolean;
  /** Replacement for `thinking: { type: "disabled" }`, when it is rejected. */
  disabledThinkingFallback?: "adaptive" | "between_tools";
}

// Ordered so that e.g. "claude-sonnet-5-5" matches before "claude-sonnet-5".
// Every model listed here also rejects `temperature` and `top_p`.
const CLAUDE_REQUEST_RULES: Array<[string, ClaudeRequestRules]> = [
  [
    "claude-opus-5-5",
    {
      rejectsForcedToolChoice: true,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "adaptive",
    },
  ],
  [
    "claude-sonnet-5-5",
    {
      rejectsForcedToolChoice: true,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "between_tools",
    },
  ],
  [
    "claude-haiku-5-5",
    { rejectsForcedToolChoice: false, rejectsBudgetThinking: true },
  ],
  [
    "claude-fable-5-1",
    {
      rejectsForcedToolChoice: true,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "adaptive",
    },
  ],
  [
    "claude-mythos-5-1",
    {
      rejectsForcedToolChoice: true,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "adaptive",
    },
  ],
  [
    "claude-fable-5",
    {
      rejectsForcedToolChoice: false,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "adaptive",
    },
  ],
  [
    "claude-mythos-5",
    {
      rejectsForcedToolChoice: false,
      rejectsBudgetThinking: true,
      disabledThinkingFallback: "adaptive",
    },
  ],
  [
    "claude-opus-5",
    { rejectsForcedToolChoice: false, rejectsBudgetThinking: true },
  ],
  [
    "claude-sonnet-5",
    { rejectsForcedToolChoice: false, rejectsBudgetThinking: true },
  ],
  [
    "claude-opus-4-8",
    { rejectsForcedToolChoice: false, rejectsBudgetThinking: true },
  ],
  [
    "claude-opus-4-7",
    { rejectsForcedToolChoice: false, rejectsBudgetThinking: true },
  ],
];

export function getClaudeRequestRules(
  model: string
): ClaudeRequestRules | undefined {
  return CLAUDE_REQUEST_RULES.find(([name]) => model.includes(name))?.[1];
}
