---
'nitro-mcp-toolkit': patch
'@nuxtjs/mcp-toolkit': patch
---

Redirect signed-out users to `login` before showing the OAuth consent page in `accounts()`. `authorize` and remembered per-account consent now run right after sign-in, `McpConsentRequest['account']` is always populated on the consent page, and the pre-login `__Host-mcp-oauth-approved` cookie is no longer needed.
