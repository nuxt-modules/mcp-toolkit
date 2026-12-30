---
"@nuxtjs/mcp-toolkit": patch
---

Generated servers are now importable from `@nuxtjs/mcp-toolkit/servers`, and `nuxt prepare` types every server there. The app depends on this package directly, so the import resolves under strict pnpm, where `nitro-mcp-toolkit/servers` did not:

```ts
import { mcp, mcpAdmin } from '@nuxtjs/mcp-toolkit/servers'
```

The module now refuses to start next to `nuxt-agent-discovery` releases before 0.10.0 (or any release whose `#agent-discovery/mcp` alias still imports `listMcpDefinitions`) with `discovery.mcpServerCard` on. Those releases build their MCP Server Card from `listMcpDefinitions`, which 1.x removed, so the build used to fail inside the bundler. The error asks to set `agentDiscovery: { discovery: { mcpServerCard: false } }` and to publish the toolkit's own Server Card with `discovery: true`.
