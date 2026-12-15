---
"@langchain/core": patch
---

fix(core): keep the page URL of OpenAI web search `open_page` and `find` actions

The OpenAI Responses translator now puts `action.url` into the `web_search` `server_tool_call` args, so `contentBlocks` show which page the model opened or searched instead of empty args.
