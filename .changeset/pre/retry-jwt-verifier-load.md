---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Retry loading the JWT verifier when the first load fails. `createMcpOAuth` with `jwt` loads jose on the first token it verifies, and a failed load, such as a server chunk the deployment could not fetch, used to be cached, so every later token failed until the server restarted. The next token now loads it again.
