---
"langchain": minor
---

feat(langchain): add `anthropicPauseTurnMiddleware` to finish turns Anthropic pauses with `stop_reason: "pause_turn"` during server-tool use, instead of ending the agent run on the paused turn
