---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Added `conversationId` (`conversationId: true` or `conversationId: { description }`) to `createMcpHandler`, `defineMcpServer`, `mcp()`, and the Nuxt `mcp` config so stateless `2026-07-28` clients without a `_meta` conversation ID (such as Raycast) group tool calls into one session. Every compatible tool (including `send-feedback`) advertises an optional `conversation_id` argument that is stripped before validation. On the first stateless call without a client `_meta` conversation ID or active legacy session, the server mints an RFC 9562 UUIDv7 and appends `{"conversation_id":"..."}` as a text block to the tool result so the agent echoes it on subsequent calls. Observers receive `operation.conversationId` (and `report.conversationId` on feedback): `posthog()` records `$mcp_conversation_id` and hashes it into `$session_id`, `evlog()` records `mcp.conversation.id`, and OpenTelemetry spans record `mcp.conversation.id`.
