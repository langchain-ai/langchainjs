# LangChain google-common

This package contains common resources to access Google AI/ML models
and other Google services in an auth-independent way.

AI/ML models are supported using the same interface no matter if
you are using the Google AI Studio-based version of the model or
the Google Cloud Vertex AI version of the model.

## Installation

This is **not** a stand-alone package since it does not contain code to do
authorization.

Instead, you should install _one_ of the following packages:

- @langchain/google-gauth
- @langchain/google-webauth

See those packages for details about installation.

This package does **not** depend on any Google library. Instead, it relies on
REST calls to Google endpoints. This is deliberate to reduce (sometimes
conflicting) dependencies and make it usable on platforms that do not include
file storage.

## Google services supported

- Gemini model through LLM and Chat classes (both through Google AI Studio and
  Google Cloud Vertex AI). Including:
  - Function/Tool support

## Experimental web media

`SimpleWebBlobStore` uses Node.js DNS lookup before fetching and checks each destination again across up to five redirects. This is a best-effort check: it does not pin DNS answers at connect time and does not prevent DNS rebinding. Use network-level egress restrictions when resolving untrusted URLs. On runtimes without compatible DNS lookup, it skips web URLs; configure a trusted `MediaManager` resolver if you need web media there.

Set `timeoutMs` and `maxBytes` when constructing the store to override the 30-second timeout and 50 MB decoded download limit. The download limit is separate from Gemini's model and request limits; this resolver passes a stored file reference, not inline bytes.

## Known Limitations

### Tool/Function Schema Limitations

When using tools or functions with Gemini models, the following Zod schema features are not supported:

- **Discriminated Unions** (`z.discriminatedUnion()`) - Use flat objects with optional fields instead
- **Union Types** (`z.union()`) - Use separate optional fields
- **Positive Refinement** (`z.number().positive()`) - Automatically converted to `z.number().min(0.01)`

For detailed examples and workarounds, see the Tool Schema Limitations section in the @langchain/google-vertexai or @langchain/google-genai package documentation.

## Planned Features

Tasks and services that may be implemented in the future:

- Gemini embeddings
- Multimodal embeddings
- Vertex AI Search
- Vertex AI Model Garden
  - Online prediction endpoints
    - Gemma
  - Google managed models
    - Claude
- AI Studio Tuned Models
- Google Cloud Vector Store
