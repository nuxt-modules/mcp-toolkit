---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Only accept `notifications/cancelled` within a legacy session. On endpoints without legacy sessions, which is the default, the notification is acknowledged and ignored, and a batch containing one is refused with HTTP 400. Requests are still cancelled when their response stream closes. Enable `session` to keep notification-based cancellation for legacy clients.
