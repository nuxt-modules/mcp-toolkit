---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Scrubbing of agent intent, feedback text and error messages now masks complete structured values (card numbers, phone numbers, URL credentials, emails, SSNs and IPv4 addresses) before single-token key, query-parameter and prose credential rules run. Space-grouped card and phone numbers that follow a credential label are now fully redacted instead of losing only their first group.
