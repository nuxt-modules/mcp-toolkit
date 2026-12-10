---
"@nuxtjs/mcp-toolkit": patch
---

The `/llms.txt` integration now hooks `llms:generate` through `useServerHooks()` from `nuxt/server` instead of importing from `nitropack/runtime`. It behaves the same on today's Nitro server builder and no longer depends on Nitro 2's runtime API, matching nuxt-llms' own guidance.
