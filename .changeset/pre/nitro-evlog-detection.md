---
"nitro-mcp-toolkit": minor
---

`mcp()` now puts MCP fields on evlog's wide event whenever evlog's Nitro module is installed, as the Nuxt module already did. Module order does not matter. Set `evlog: false` to leave them out, or pass `{ arguments, result }` to capture more.

```ts
import evlog from 'evlog/nitro/v3'
import { defineConfig } from 'nitro'
import mcp from 'nitro-mcp-toolkit/module'

export default defineConfig({
  modules: [evlog(), mcp()],
})
```
