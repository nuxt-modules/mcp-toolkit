---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`accounts()` now checks client metadata document and `jwks_uri` URLs the same way as webhook callback URLs. It also refuses `.local` names and private IP addresses written in the URL, and accepts public IP addresses it used to refuse.
