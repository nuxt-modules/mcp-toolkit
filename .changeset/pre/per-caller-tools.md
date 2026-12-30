---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Show each caller only the tools they may use. A tool's `enabled(event)` decides whether this caller has it, and a server's `toolEnabled(tool, event)` sets one rule for every tool, receiving each tool as `definitions` lists it. A tool is listed and callable only when both return `true`. Both run after authentication and `authorize`, once per request that lists or calls tools.

```ts
// server/mcp/tools/delete-project.ts
export default defineMcpTool({
  tags: ['internal'],
  enabled: event => event.context.oauth?.role === 'admin',
  handler: () => deleteProject(),
})

// server/mcp/index.ts
export default defineMcpServer({
  toolEnabled: (tool, event) => !tool.tags?.includes('internal') || event.context.oauth?.employee === true,
})
```

A hidden tool is missing from `tools/list` and answers `Tool not found` when called, like a name that does not exist; `X-MCP-Tools` and scope challenges do not reveal it either. A call to a hidden tool reaches observers and the `mcp:auth` hook as a denial with `stage: 'enabled'`. `definitions` stays the full catalog. Both work on the `h3-mcp` and `sdk` engines, and endpoints that use neither keep the static catalog path.
