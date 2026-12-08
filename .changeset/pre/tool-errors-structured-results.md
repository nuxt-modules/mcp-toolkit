---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

A tool that throws an error other than an H3, Nitro, Nuxt or evlog error no longer sends its message to the client. The result is the toolkit's evlog error `mcp.TOOL_FAILED` (`The tool "<name>" failed on the server.`, with a why, a fix and a docs link), the original is logged with `console.error`, and observers still receive it. With `NODE_ENV=development` the message is sent as before. Throw evlog's `createError` for a message the model should read; evlog and H3 errors keep their message, status and details at any status.

```ts
import { createError } from 'evlog'

throw createError({ status: 400, message: 'The denominator must not be zero.', fix: 'Ask the user for another value.' })
```

A plain object returned without an `outputSchema` is now sent as `structuredContent` too. Tool results and error data are serialized as compact JSON instead of indented JSON. Arrays stay text only, since 2025 protocol revisions require `structuredContent` to be an object.
