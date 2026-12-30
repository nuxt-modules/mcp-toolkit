---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Share the runtime's duplicated helpers, with no change to the public API. Every secret comparison (`auth.tokens`, OAuth service tokens, signed input state and webhook challenges) now runs in constant time without revealing the secret's length. Nitro 2 apps now see the same hover docs on `mcp:*` runtime hooks as Nitro 3 apps, and the `auth.schemes` docs now state its real default, `['bearer', 'api-key']`.
