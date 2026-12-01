---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Include an evlog error's code in the `isError` text a tool returns. An error from an app's catalog now reads `[402] billing.PAYMENT_DECLINED: Payment failed`, followed by its why, fix and link as before, so the model can name the error it hit.
