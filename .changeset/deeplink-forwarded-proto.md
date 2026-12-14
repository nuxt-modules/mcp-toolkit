---
"@nuxtjs/mcp-toolkit": patch
---

Honor `x-forwarded-proto` in `<route>/deeplink` via `getRequestURL(event, { xForwardedProto: true })`, so Cursor and VS Code install links behind TLS-terminating proxies such as Vercel embed `https://` endpoint URLs instead of `http://`.
