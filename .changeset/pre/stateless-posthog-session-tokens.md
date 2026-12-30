---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`posthog()` now issues a stateless base64url `Mcp-Session-Id` token on 2025-revision `initialize` responses when server-side sessions are disabled, restoring `$session_id`, `$mcp_client_name`, `$mcp_client_version`, and `$mcp_protocol_version` on follow-up requests across replicas without server state. It also reads OpenCode's `ai.opencode/sessionID` `_meta` key, ignores nil UUIDs in UUID conversation keys, and records `$mcp_session_source` (`client_metadata`, `transport`, or `generated`) on every event.
