---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Make list-changed and resource-updated notifications opt-in via `notifications: true` (default `false`), raise the default engine's `subscriptions/listen` limit from 100 to 1024 to match the SDK engine, classify modern header-mismatch JSON-RPC errors (`-32020`) as `request_error` (`invalid_request`) instead of `execution_failure`, and recognize `Python/<version> aiohttp/<version>` user agents as `python` in tracing.

Endpoints that never push catalog or resource updates no longer advertise `listChanged`/`subscribe` or hold idle `subscriptions/listen` streams open. Set `notifications: true` on any server that calls `handler.notify` or `event.context.mcp.notifier`.
