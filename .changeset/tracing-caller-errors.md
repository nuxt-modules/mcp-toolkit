---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

MCP spans report caller mistakes and clients more accurately in Vercel MCP Observability and other tracing backends. A tool that throws a 4xx H3, Nitro, Nuxt or evlog error, such as a 404 for a page an agent guessed, is now a `request_error` with `error.type` `not_found`, `forbidden`, `rate_limited` or `invalid_request`, instead of a failed `execution_failure`. A refused call to a tool the endpoint serves keeps `gen_ai.tool.name`, so it no longer shows as "Unknown". `vercel.rpc.client.name` also reads the client's `clientInfo` name when the `User-Agent` names only a runtime, and names GitHub Copilot's `github/*` clients `vscode`, as Copilot in VS Code already is.
