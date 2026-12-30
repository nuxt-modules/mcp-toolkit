---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Agent intent, feedback text and error messages now have credentials written in prose redacted, such as "password is hunter2" or "the API key was k1-live-42", not only `password=…` pairs. Observers, evlog, PostHog and spans receive `password is [REDACTED]`.
