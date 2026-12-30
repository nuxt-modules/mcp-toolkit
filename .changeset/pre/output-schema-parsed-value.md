---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Tools with an `outputSchema` now send the value the schema parsed instead of the raw handler return, in `structuredContent` and in the generated JSON text. A handler may leave out fields that have a `.default()`, as its types already allowed, and clients receive them filled in; transforms and pipes reach the client applied. Before, such a result went out without its default fields, and strict clients refused it against the advertised schema. `structuredContent` in a `toolResult()` envelope is replaced with the parsed value too; its `content` blocks are sent as written.
