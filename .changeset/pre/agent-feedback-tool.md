---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add agent feedback. Set `feedback: true` on a server to give agents a `send-feedback` tool for reporting a capability no tool provides, a broken or confusing tool, or something that worked well. Unexpected tool errors point agents at it. Each report is logged and passed to the new `mcp:feedback` Nitro hook and to observers' `feedback` hook, with the server, client, OAuth subject, session and trace ID added.

Send reports to a webhook with `feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } }`; the URL and headers are read from the environment when a report arrives. For one server or `createMcpHandler`, `feedback()` from `nitro-mcp-toolkit/feedback` (`@nuxtjs/mcp-toolkit/feedback`) also takes your own `send` destinations, and `sentry(Sentry)` sends reports to Sentry User Feedback through your app's Sentry SDK. Free text is scrubbed of tokens and emails, and a loop guard accepts at most 60 reports per minute per server instance.
