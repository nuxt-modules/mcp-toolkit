---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

The input helpers (`inputRequired`, `mcpElicit`, `mcpElicitUrl`, `getElicitedContent`, `getInputResponses`, `getMissingInputs`, `canRequestInput`, `getSupportedInputs`, `defineRequestState`) are now the toolkit's own, so they behave the same on every engine and an SDK-engine bundle carries no h3-mcp code. Their failures come from the error catalog: `mcp.INPUT_UNAVAILABLE`, `mcp.INVALID_INPUT_REQUEST`, `mcp.MISSING_CLIENT_CAPABILITY` and `mcp.INVALID_REQUEST_STATE`, with `why`, `fix` and `link` in `data`. A tool that misuses them now gets a JSON-RPC error instead of an `isError` result. State sealed with `defineRequestState` before this release still opens.
