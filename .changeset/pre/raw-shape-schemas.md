---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

A definition whose `inputSchema`, `outputSchema` or `payloadSchema` is not a Standard Schema, such as a 0.x raw Zod shape `{ text: z.string() }`, now fails with `mcp.INVALID_DEFINITIONS`, naming the definition, its file and the field, and pointing to `z.object()`. Before, it failed with `TypeError: Cannot read properties of undefined (reading 'vendor')`, which named neither, and an event type with such a `payloadSchema` failed as soon as its file was imported.
