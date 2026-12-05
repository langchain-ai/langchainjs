let warnedChatCompletionsDeprecated = false;

/**
 * Logs the Chat Completions deprecation warning the first time it is called
 * in a process.
 *
 * @internal
 */
export function warnChatCompletionsDeprecated(): void {
  if (warnedChatCompletionsDeprecated) {
    return;
  }
  warnedChatCompletionsDeprecated = true;
  console.warn(
    "[WARNING]: Chat Completions support in @langchain/xai (`useResponsesApi: false`) is deprecated and will be removed in a future release. Remove `useResponsesApi: false` to use the Responses API, which is the default."
  );
}
