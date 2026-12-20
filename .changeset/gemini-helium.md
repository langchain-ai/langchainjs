---
"@langchain/google": patch
---

Add `gemini-helium` model support, `mediaProcessing: "auto"` and other `20261218` API spec 
updates, and internal changes about how thinking levels and thought signatures 
are validated:

- **Model profiles**: Add `gemini-helium` (supporting `minimal`, `low`, `medium`, `high`, and `xhigh` thinking levels) along with `reasoningEffortLevels` overrides for `gemini-3-pro-image`, `gemini-3.7-flash`, `gemini-3.8-flash`, and `gemini-nano-banana-3`.
- **API specs & `mediaProcessing`**: Update GenerateContent and Interactions OpenAPI definitions to `20261218` (adding `"AUTO"` / `"auto"` video `mediaProcessing` and `lyria-4`) and forward arbitrary `mediaProcessing` string values cleanly between GenerateContent and Interactions.
- **Versionless Gemini model support**: Update `requiresThoughtSignatures` to handle unnumbered Gemini model names (including `gemini-helium`) without parsing numeric model versions, and resolve unsupported thinking levels using profile `reasoningEffortLevels` (passing through requested levels when a model does not declare supported levels).
