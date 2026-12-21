---
"@langchain/google": patch
---

Update GenerateContent and Interactions API specs and add support for `gemini-nano-banana-3` and new API features:

- **Image generation & editing (`gemini-nano-banana-3`)**: Support `imageConfig` options (`background`, `"8K"`, `mimeType`, `task` such as `"UPSCALE"` / `"SVG_LAYERING"`), `imageMetadata` (`BASE_IMAGE` / `MASK`) for masked editing, image thought summaries and `ImageUrlCitation` / `image_annotation_delta` annotations in the Interactions API, and `gemini-nano-banana-3` thinking levels (mapping `"low"` to `"minimal"`).
- **Unified `responseFormat`**: Accept a shared `responseFormat` across both GenerateContent and Interactions APIs using friendly, case-insensitive strings (e.g. `"1:1"`, `"1K"`, `"image/png"`, `"inline"`), translating automatically to each API's wire format.
- **New API parameters & tools**: Add support for `store`, `labels`, `cacheControl`, `audioTranscriptionConfig`, `enableAffectiveDialog`, `translationConfig`, `structured_speech_config` / `SpeakerConfig`, `streamFunctionCallArguments`, `transcriptionConfig`, `videoConfig`, `maxTotalTokens`, `tool_search` tools, `bash` code execution, `ComputerUse` `mobile`/`desktop` environments, audio/document/spreadsheet/video processing metadata, and `ESCALATION` / `PUP_LIMITED_DISABLED` finish reasons.
- **GCP / Vertex AI default `apiVersion`**: Default GCP connections to `"v1beta1"` (previously `"v1"`) so `gemini-nano-banana-3` and newer API features work out of the box. Set `apiVersion: "v1"` to keep the previous behavior.
