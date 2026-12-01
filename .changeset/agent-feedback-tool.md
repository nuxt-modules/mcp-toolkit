---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add agent feedback. Set `feedback: true` on a server to give agents a `send-feedback` tool for reporting a capability no tool provides, a broken or confusing tool, or something that worked well. Unexpected tool errors point agents at it. Each report is logged and passed to the new `mcp:feedback` Nitro hook and to observers' `feedback` hook, with the server, client, OAuth subject, session, trace ID and a fingerprint for duplicates added.

Send reports to GitHub (`feedback: { github: { repo } }`, one issue per problem, repeats comment on it) or a webhook without code. Credentials are read from the environment when a report arrives: `GITHUB_TOKEN` or `GH_TOKEN` by default, or `{ env: 'NAME' }`. For one server or `createMcpHandler`, `feedback()` from `nitro-mcp-toolkit/feedback` (`@nuxtjs/mcp-toolkit/feedback`) also takes your own `send` destinations and credential functions. Free text is scrubbed of tokens and emails, and reports are rate-limited per user.
