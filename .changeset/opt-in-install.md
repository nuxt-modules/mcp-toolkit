---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

`nitro-mcp-toolkit/install` exports `mcpInstallLink`, which builds the link that adds a server to Cursor or VS Code, and `mcpInstallBadge`, which renders the matching SVG badge. Neither mounts a route, so any Nitro app can serve them where it wants:

```ts
import { mcpInstallLink } from 'nitro-mcp-toolkit/install'
import { mcp } from 'nitro-mcp-toolkit/servers'

const link = mcpInstallLink({ client: 'vscode', name: mcp.server.name, url: 'https://example.com/mcp' })
```

In `@nuxtjs/mcp-toolkit`, the `deeplink` and `badge.svg` routes are now off by default. Set `mcp: { install: true }` to serve them, and `<InstallButton>` needs them. They are now mounted for every server, as `<route>/deeplink` and `<route>/badge.svg`, and each deeplink uses its own server's name.
