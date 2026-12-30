---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Add shared `eventsOptions.storage`, automatic `events/poll` logging from `emit()` (`eventsOptions.poll`), dynamic per-caller `pollIntervalMs` / `poll.intervalMs` callbacks and per-response `check().nextPollMs`, atomic Redis/Upstash event logs (`EVAL` + `MGET`/`HMGET`) in `createMcpEventLog()`, and safe `NODE_ENV=test` in-memory fallback for `'upstash'` and `'redis'` storage presets.
