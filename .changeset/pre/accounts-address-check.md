---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

`accounts()` now checks client metadata document and `jwks_uri` URLs the same way as webhook callback URLs. It also refuses `.local` names and private IP addresses written in the URL, and accepts public IP addresses it used to refuse. Both checks now refuse a private IPv4 address written inside an IPv6 literal, such as `https://[::ffff:127.0.0.1]/`, which webhook callback URLs used to let through.
