---
seo:
  title: Ultra-fast MCP servers, deployed anywhere — Nitro MCP Toolkit
  description: Turn any Nitro v3 app into an optimized Model Context Protocol (MCP) server. One file per tool, typed end to end, ready for every runtime Nitro deploys to.
---

::landing-hero
---
installCommand: npm i nitro-mcp-toolkit
linkLabel: Get Started
linkTo: /getting-started/installation
---
#title
Ultra-fast MCP servers, deployed anywhere

#description
Turn any Nitro v3 app into an optimized Model Context Protocol server. Drop a file under `server/mcp` and it becomes a tool, resource or prompt — typed end to end, and ready for every runtime Nitro deploys to, from Node to serverless to the edge.
::

::landing-features
#title
Make your server accessible to AI

#description
Use the Model Context Protocol to standardize how LLMs interact with your Nitro application.

#features
:landing-feature-item{description="Drop files under server/mcp/tools, resources and prompts. Names and titles come from filenames — most files never spell either out." icon="i-lucide-folder-tree" title="File-based Discovery"}

:landing-feature-item{description="Zod, Valibot or ArkType — any Standard Schema library works. Arguments are validated against inputSchema and typed from it." icon="i-lucide-shield-check" title="Standard Schema"}

:landing-feature-item{description="h3-mcp owns the protocol. The toolkit is discovery and developer experience on top, running anywhere Nitro deploys." icon="i-lucide-layers" title="Built on h3-mcp"}

:landing-feature-item{description="Targets protocol revision 2026-07-28 and falls back to the 2025 revisions automatically. One endpoint serves both generations of clients." icon="i-lucide-git-branch" title="Dual Protocol Era"}

:landing-feature-item{description="Declare an outputSchema to narrow the handler's return type and route plain returns into structuredContent." icon="i-lucide-braces" title="Structured Output"}

:landing-feature-item{description="Adding or deleting a definition file is picked up in development without a restart. Every build prints what each endpoint serves." icon="i-lucide-refresh-cw" title="Hot Reload"}

:landing-feature-item{description="Group definitions by subdirectory or explicitly, add free-form tags. Both are advertised in _meta so clients can sort and filter." icon="i-lucide-tags" title="Groups & Tags"}

:landing-feature-item{description="DNS-rebinding-safe origin checks by default, an exact-match allowlist for deployed web clients, and token auth when you need a credential." icon="i-lucide-shield" title="Secure by Default"}

:landing-feature-item{description="Pause a tool mid-call to ask the client for confirmation or input, then pick up where it left off once the answer arrives." icon="i-lucide-message-circle-question" title="Elicitation"}

:landing-feature-item{description="Install the module twice for separate endpoints, each with its own route, directory and configuration." icon="i-lucide-server" title="Multiple Servers"}

:landing-feature-item{description="Every handler receives the H3Event serving the request, with per-call context — cancellation, era, notifications — typed under event.context.mcp." icon="i-lucide-code-2" title="Typed Event Context"}

:landing-feature-item{description="Read the full catalog a server registered as plain JSON from nitro-mcp-toolkit/servers — the same set every client sees." icon="i-lucide-list" title="Definitions Catalog"}

  :::landing-feature-cta
  ---
  icon: i-lucide-arrow-right
  label: Get Started
  to: /getting-started/installation
  ---
  #title
  Start building now
  :::
::

::landing-code
#title
Just Write Code

#description
Define tools, resources and prompts using standard TypeScript files. No complex configuration or boilerplate required.

#tools
```ts
// server/mcp/tools/search.ts
import { defineMcpTool } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpTool({
  description: 'Search the catalogue',
  annotations: { readOnlyHint: true },
  inputSchema: z.object({
    query: z.string().describe('What to look for'),
    limit: z.number().default(10),
  }),
  handler: async ({ query, limit }) => {
    const rows = await db.search(query, limit)
    return rows // objects and arrays are serialized for you
  },
})
```

#resources
```ts
// server/mcp/resources/docs.ts
import { defineMcpResource } from 'nitro-mcp-toolkit'

export default defineMcpResource({
  uriTemplate: 'docs://{slug}',
  list: () => pages.map(slug => ({ name: slug, uri: `docs://${slug}` })),
  complete: ctx => ({
    values: pages.filter(page => page.startsWith(ctx.argument.value)),
  }),
  handler: (uri, { slug }) => renderPage(String(slug)),
})
```

#prompts
```ts
// server/mcp/prompts/summarize.ts
import { defineMcpPrompt } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpPrompt({
  inputSchema: z.object({
    text: z.string(),
    // Prompt arguments arrive as strings on the wire.
    words: z.coerce.number().default(50),
  }),
  handler: ({ text, words }) => `Summarize the following in ${words} words:\n\n${text}`,
})
```
::

::landing-cta
---
links:
  - label: Get Started
    to: /getting-started/installation
    icon: i-lucide-arrow-right
    trailing: true
    color: neutral
    size: xl
  - label: Star on GitHub
    to: https://github.com/nuxt-modules/mcp-toolkit
    icon: i-lucide-github
    trailing: true
    color: neutral
    variant: ghost
    size: xl
---
#title
Ready to build your first MCP Server?

#description
Add the module to your Nitro config, write one file, and your server speaks MCP.
::
