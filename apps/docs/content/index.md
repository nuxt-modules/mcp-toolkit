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
Build typed Model Context Protocol (MCP) servers on Nitro 2 and 3. Drop tools, resources, and prompts into `server/mcp`, isolate multiple servers, and protect private endpoints with OAuth 2.1.
::

::landing-clients
::

::landing-code
#title
Write TypeScript, ship an MCP server

#description
Define tools, resources, prompts, and authenticated servers in standard TypeScript files under `server/mcp`. The module discovers every file and serves it over HTTP.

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

::landing-architecture
---
linkLabel: See how nuxt.com wires both servers
to: /1.x/examples/admin-mcp-server
---
#title
Public and private endpoints in one app

#description
Serve open tools at `/mcp` and lock down internal tools at `/mcp/admin`. Each folder keeps its own catalog and auth rules.
::

::landing-features
#title
Everything you need to ship an MCP server

#description
Write standard TypeScript files in your Nuxt app—the toolkit handles discovery, validation, authentication, and deployment.

#features
:landing-feature-item{description="Drop files into server/mcp/tools, resources, or prompts. Routes, names, and schemas wire up automatically." icon="i-lucide-folder-search" title="File-based discovery" to="/1.x/servers/directories-layers"}

:landing-feature-item{description="Validate inputs and outputs with Zod, Valibot, or ArkType, and return plain objects with full TypeScript inference." icon="i-lucide-braces" title="Type-safe schemas" to="/1.x/tools/define-tools"}

:landing-feature-item{description="Protect private endpoints with Better Auth, Clerk, Okta, WorkOS, or service tokens, and restrict tools by scope." icon="i-lucide-shield-check" title="OAuth 2.1 & scopes" to="/1.x/authentication/providers"}

:landing-feature-item{description="Run a public /mcp endpoint and a private /mcp/admin endpoint in one Nuxt app with separate catalogs and auth." icon="i-lucide-layers" title="Multiple isolated servers" to="/1.x/servers/composition"}

:landing-feature-item{description="Web-standard runtime for Nitro 2 and Nitro 3 with no Node built-ins. Deploy to Vercel, Cloudflare Workers, Node, Deno, or Bun." icon="i-lucide-cloud" title="Deploy anywhere Nitro runs" to="/1.x/advanced/protocol-runtimes"}

:landing-feature-item{description="Add an InstallButton or deeplink so users connect your MCP server to Cursor, VS Code, or Claude in one click." icon="i-lucide-download" title="One-click client install" to="/1.x/getting-started/connection"}

:landing-feature-item{description="List tools, run arguments, and inspect responses straight from Nuxt DevTools without leaving your app." icon="i-lucide-terminal" title="Built-in DevTools Inspector" to="/1.x/getting-started/inspector"}

:landing-feature-item{description="Drive a real MCP client against your handlers in memory during CI with Vitest—no extra server or tunnel required." icon="i-lucide-flask-conical" title="Test like any route" to="/1.x/advanced/testing"}

:landing-feature-item{description="Ask users for confirmation, missing fields, or sign-in mid-tool call—right inside their AI client." icon="i-lucide-message-square-plus" title="Interactive user input" to="/1.x/advanced/elicitation"}

:landing-feature-item{description="Stream step-by-step progress back to the client while long-running tools fetch data or run jobs." icon="i-lucide-activity" title="Live progress updates" to="/1.x/advanced/notifications-progress"}

:landing-feature-item{description="Read the signed-in user, headers, and Nitro cached functions directly inside every tool handler." icon="i-lucide-zap" title="Request context & caching" to="/1.x/advanced/request-context"}

:landing-feature-item{description="Share MCP definitions across monorepo layers, and install Agent Skills so coding agents write tools with you." icon="i-lucide-sparkles" title="Nuxt Layers & Agent Skills" to="/1.x/getting-started/agent-skills"}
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
Test tools, read resources, and expand prompts straight from Nuxt DevTools—no external client setup needed.
::

::landing-cta
---
links:
  - label: Get Started
    to: /1.x/getting-started/installation
    icon: i-lucide-arrow-right
    trailing: true
    color: primary
    size: xl
  - label: Migrate from 0.x
    to: /1.x/getting-started/migration
    icon: i-lucide-git-branch
    color: neutral
    variant: outline
    size: xl
  - label: Star on GitHub
    to: https://github.com/nuxt-modules/mcp-toolkit
    icon: i-lucide-github
    color: neutral
    variant: ghost
    size: xl
---
#title
Ready to build your Nuxt MCP server?

#description
Install the 1.0 beta, define your first typed tool, and connect Claude, Cursor, or VS Code in minutes.
::
