---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`handler.server` exposes what an endpoint advertises to clients: `name`, `version`, and `title`, `description`, `icons` and `websiteUrl` when set, after defaults and the server file are applied. Read it from any handler, including one imported from `nitro-mcp-toolkit/servers`:

```ts
import { mcp } from 'nitro-mcp-toolkit/servers'

export default defineHandler(() => mcp.server.name)
```

`mcp()` returns its `handlerId` alongside the Nitro module, and no longer generates the internal `#mcp-config:<route>` module. In `@nuxtjs/mcp-toolkit`, the `llms.txt` section now lists every configured server instead of only the default one, and each server's documentation link is titled after the server.
