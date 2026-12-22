---
"@langchain/google": patch
---

Add `lyria-3.5` and `lyria-4` model profiles and fix multi-turn media part round-tripping on the GenerateContent API:

- **Model profiles**: Add profiles for `lyria-3.5` (`audioOutputs`, `imageInputs`, `reasoningOutput: false`) and `lyria-4` (`audioInputs`, `audioOutputs`, `imageInputs`, `reasoningOutput: false`), preventing unsupported `thinkingConfig` payloads from being sent to Lyria models.
- **Tests**: Add tests for new Lyria models, including new tests for latest features.
- **Multi-turn `inlineData` / `fileData` / `functionResponse` round-tripping**: Strip the LangChain `type` discriminator when converting prior `AIMessage` `inlineData`, `fileData`, and `functionResponse` blocks back into GenerateContent `Part` objects, fixing `Unknown name "type"` errors during multi-turn audio and image editing.
