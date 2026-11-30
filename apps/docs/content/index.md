---
title: Nuxt MCP Toolkit
description: Add typed Model Context Protocol (MCP) servers to Nuxt on Nitro 2 & 3. Expose tools, resources, and prompts with OAuth 2.1 to Claude, Cursor, and VS Code.
seo:
  ogImage: /og.jpg
  title: Build typed MCP servers in Nuxt
  description: Add typed Model Context Protocol (MCP) servers to Nuxt on Nitro 2 & 3. Expose tools, resources, and prompts with OAuth 2.1 to Claude, Cursor, and VS Code.
---

::landing-hero
---
badge:
  label: 1.0 Beta · Nitro 2 & 3 · h3-mcp
  to: /1.x/getting-started/migration
command: npx skills add https://mcp-toolkit.nuxt.dev
installCommand: pnpm add @nuxtjs/mcp-toolkit@beta
linkLabel: Get Started
linkTo: /1.x/getting-started/installation
secondary:
  label: Migrate from 0.x
  to: /1.x/getting-started/migration
---
#title
Expose your Nuxt app to any AI

#description
Turn your Nuxt app into a typed MCP server. Add files under `server/mcp` to expose tools with OAuth 2.1 to Claude, Cursor, and VS Code.
::

::landing-ecosystem-bar
::

::landing-code
#title
Write a file. Ship an MCP endpoint.

#description
Drop TypeScript files into `server/mcp`. The module discovers each definition, generates its JSON Schema, and serves it over Streamable HTTP.

#tools
```ts
// server/mcp/tools/calculate-total.ts
import { z } from 'zod'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpTool({
  description: 'Add a list of numbers',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: z.object({
    values: z.array(z.number()).min(1).describe('Numbers to sum'),
  }),
  outputSchema: z.object({ total: z.number() }),
  handler: ({ values }) => ({
    total: values.reduce((sum, value) => sum + value, 0),
  }),
})
```

#resources
```ts
// server/mcp/resources/guide.ts
import { z } from 'zod'
import { defineMcpResource } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpResource({
  uriTemplate: 'docs://guides/{slug}',
  description: 'Read an application guide',
  mimeType: 'text/markdown',
  handler: async (_uri, variables) => {
    const { slug } = z.object({ slug: z.string().min(1) }).parse(variables)
    return await readGuide(slug)
  },
})
```

#prompts
```ts
// server/mcp/prompts/weekly-digest.ts
import { z } from 'zod'
import { defineMcpPrompt } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpPrompt({
  scopes: ['admin:analytics'],
  description: 'Generate a weekly activity digest',
  inputSchema: z.object({
    sinceDays: z.coerce.number().int().min(1).max(60).default(7),
  }),
  handler: ({ sinceDays }) =>
    `Summarize feedback and traffic for the last ${sinceDays} days.`,
})
```

#servers
```ts
// server/mcp-admin/index.ts
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { betterAuth } from '@nuxtjs/mcp-toolkit/oauth/better-auth'

export default defineMcpServer({
  name: 'admin',
  description: 'Team-only MCP server for analytics and feedback.',
  oauth: betterAuth({
    resource: 'https://nuxt.com/mcp/admin',
    issuer: 'https://nuxt.com',
    jwks: 'https://nuxt.com/api/auth/jwks',
    scopesSupported: ['offline_access', 'admin:analytics', 'admin:chats'],
  }),
  authorize: ({ sub }) => isMcpAdmin(sub),
})
```
::

::landing-connect
#title
Let users connect in one click

#description
Ship the built-in `<InstallButton>` and automatic `/mcp/deeplink` routes so users connect without hand-editing JSON. Try it live—this docs site is an MCP server.
::

::landing-bento
#title
Everything between localhost and production

#description
Isolate public and private catalogs, pause for human confirmation mid-call, test handlers in memory, and deploy wherever Nitro runs.
::

::landing-dev-tools
---
darkImage: /mcp-devtools-dark.png
imageAlt: MCP Inspector tab in Nuxt DevTools
lightImage: /mcp-devtools-light.png
linkLabel: Read the Inspector docs
to: /1.x/getting-started/inspector
---
#title
Built-in DevTools Inspector

#description
Browse schemas, execute tools with typed arguments, and inspect responses straight from Nuxt DevTools—no external client required.
::

::landing-features
#title
Built for the entire MCP surface

#description
Every protocol capability, Nuxt convention, and operational escape hatch in one typed package.

#features
:landing-feature-item{description="Drop files into server/mcp/tools, resources, or prompts. Routes, names, and schemas wire up automatically." icon="i-lucide-folder-search" title="File-based discovery" to="/1.x/servers/directories-layers"}

:landing-feature-item{description="Validate inputs and outputs with Zod, Valibot, or ArkType, and return plain objects with full TypeScript inference." icon="i-lucide-braces" title="Standard Schema types" to="/1.x/tools/define-tools"}

:landing-feature-item{description="Combine OAuth 2.1 user tokens with service tokens for CI and automation, and gate individual tools by scope." icon="i-lucide-key-round" title="Scopes & service tokens" to="/1.x/authentication/scopes"}

:landing-feature-item{description="Stream step-by-step progress back to the AI client while long-running tools fetch data or run background jobs." icon="i-lucide-activity" title="Live progress updates" to="/1.x/advanced/notifications-progress"}

:landing-feature-item{description="Read the signed-in user, request headers, and Nitro cached functions directly inside every handler." icon="i-lucide-zap" title="Request context & caching" to="/1.x/advanced/request-context"}

:landing-feature-item{description="Share tools, resources, and prompts across monorepo Nuxt Layers with predictable override semantics." icon="i-lucide-layers" title="Nuxt Layers support" to="/1.x/servers/directories-layers"}

:landing-feature-item{description="Let clients send X-MCP-Tools to subset the catalog per session without duplicating server definitions." icon="i-lucide-filter" title="Client tool allowlists" to="/1.x/servers/catalogs"}

:landing-feature-item{description="Extend the h3-mcp engine with custom plugins for logging, telemetry, or request lifecycle hooks." icon="i-lucide-plug" title="Extension plugins" to="/1.x/advanced/extension-plugins"}

:landing-feature-item{description="Install official Agent Skills so Claude Code, Cursor, or Amp author and review MCP definitions with you." icon="i-lucide-sparkles" title="Agent Skills included" to="/1.x/getting-started/agent-skills"}
::

::landing-cta
---
installCommand: pnpm add @nuxtjs/mcp-toolkit@beta
links:
  - label: Get Started
    to: /1.x/getting-started/installation
    icon: i-lucide-arrow-right
    trailing: true
    color: primary
  - label: Migrate from 0.x
    to: /1.x/getting-started/migration
    icon: i-lucide-git-branch
    color: neutral
    variant: outline
---
#title
Ready to ship your Nuxt MCP server?

#description
Install the 1.0 beta, define your first typed tool, and connect Claude, Cursor, or VS Code in minutes.
::
