import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, loadNuxt } from '@nuxt/kit'
import { join } from 'pathe'
import { describe, expect, it } from 'vitest'
import Mcp from '../src/module'
import type { NuxtConfig } from '@nuxt/schema'

async function load(overrides: NuxtConfig) {
  // Inside the package, so the temporary app resolves the workspace's own `nuxt`.
  const rootDir = await mkdtemp(fileURLToPath(new URL('./fixtures/.options-', import.meta.url)))
  try {
    const nuxt = await loadNuxt({ cwd: rootDir, ready: true, overrides })
    const routes = nuxt.options.serverHandlers.map(handler => handler.route)
    await nuxt.close()
    return routes
  }
  finally {
    await rm(rootDir, { recursive: true, force: true })
  }
}

/** Stands in for nuxt-agent-discovery, which sets this runtime config when `mcpServerCard` is on. */
function agentDiscovery(version: string, mcpServerCard: boolean, definitionsFile?: string) {
  return defineNuxtModule({
    meta: { name: 'nuxt-agent-discovery', version },
    setup(_, nuxt) {
      if (mcpServerCard) nuxt.options.runtimeConfig.agentDiscoveryMcp = { name: 'site' }
      if (definitionsFile) {
        nuxt.options.nitro.alias ||= {}
        nuxt.options.nitro.alias['#agent-discovery/mcp'] = definitionsFile
      }
    },
  })
}

describe('module options', () => {
  it.each([
    ['default', { oauth: { issuer: 'https://auth.example.com' } }],
    ['admin', { servers: { admin: { oauth: { issuer: 'https://auth.example.com' } } } }],
  ])('refuses oauth in nuxt.config for the %s server', async (key, options) => {
    await expect(load({ modules: [[Mcp, options]] }))
      .rejects.toThrow(`\`oauth\` is no longer a module option (server \`${key}\`)`)
  })

  it('keeps install routes enabled for single-server `discovery: false, install: true`', async () => {
    const routes = await load({
      modules: [[Mcp, { discovery: false, install: true }]],
    })
    expect(routes).toContain('/mcp/deeplink')
    expect(routes).toContain('/mcp/badge.svg')
  })

  it('does not mount install routes for single-server `discovery: false` without `install: true`', async () => {
    const routes = await load({
      modules: [[Mcp, { discovery: false }]],
    })
    expect(routes).not.toContain('/mcp/deeplink')
    expect(routes).not.toContain('/mcp/badge.svg')
  })

  it('keeps `discovery: false` servers in `servers` from inheriting top-level `install: true`', async () => {
    const routes = await load({
      modules: [[Mcp, {
        install: true,
        servers: {
          default: {},
          admin: { discovery: false },
          partners: { discovery: false, install: true },
        },
      }]],
    })
    expect(routes).toContain('/mcp/deeplink')
    expect(routes).toContain('/mcp/badge.svg')
    expect(routes).not.toContain('/mcp/admin/deeplink')
    expect(routes).not.toContain('/mcp/admin/badge.svg')
    expect(routes).toContain('/mcp/partners/deeplink')
    expect(routes).toContain('/mcp/partners/badge.svg')
  })

  it('does not inherit top-level `install: true` when `servers` entries inherit top-level `discovery: false`', async () => {
    const routes = await load({
      modules: [[Mcp, {
        discovery: false,
        install: true,
        servers: {
          default: {},
          partners: { install: true },
        },
      }]],
    })
    expect(routes).not.toContain('/mcp/deeplink')
    expect(routes).not.toContain('/mcp/badge.svg')
    expect(routes).toContain('/mcp/partners/deeplink')
    expect(routes).toContain('/mcp/partners/badge.svg')
  })
})

describe('nuxt-agent-discovery', () => {
  it.each(['0.8.3', '0.9.0', '0.9.1'])('refuses %s with mcpServerCard, before the bundler fails', async (version) => {
    await expect(load({ modules: [Mcp, agentDiscovery(version, true)] }))
      .rejects.toThrow(`nuxt-agent-discovery ${version} builds its MCP Server Card from \`listMcpDefinitions\`, which @nuxtjs/mcp-toolkit 1.x removed. Set \`agentDiscovery: { discovery: { mcpServerCard: false } }\``)
  })

  it.each([
    ['0.9.0 without mcpServerCard', agentDiscovery('0.9.0', false)],
    ['0.9.1 without mcpServerCard', agentDiscovery('0.9.1', false)],
    ['0.10.0-beta.1 with mcpServerCard', agentDiscovery('0.10.0-beta.1', true)],
    ['0.10.0 with mcpServerCard', agentDiscovery('0.10.0', true)],
  ])('accepts %s', async (_, module) => {
    await expect(load({ modules: [Mcp, module] })).resolves.toBeDefined()
  })

  it('refuses a newer release whose #agent-discovery/mcp alias still re-exports listMcpDefinitions', async () => {
    const dir = await mkdtemp(fileURLToPath(new URL('./fixtures/.agent-discovery-', import.meta.url)))
    try {
      const definitions = join(dir, 'definitions.mjs')
      await writeFile(definitions, `export { listMcpDefinitions } from '@nuxtjs/mcp-toolkit/server'\n`)
      await expect(load({ modules: [Mcp, agentDiscovery('0.10.0', true, join(dir, 'definitions'))] }))
        .rejects.toThrow('nuxt-agent-discovery 0.10.0 builds its MCP Server Card from `listMcpDefinitions`')
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('accepts a 0.9.x release whose #agent-discovery/mcp alias no longer imports listMcpDefinitions', async () => {
    const dir = await mkdtemp(fileURLToPath(new URL('./fixtures/.agent-discovery-', import.meta.url)))
    try {
      const definitions = join(dir, 'definitions.mjs')
      await writeFile(definitions, `export { mcp } from '@nuxtjs/mcp-toolkit/servers'\n`)
      await expect(load({ modules: [Mcp, agentDiscovery('0.9.2', true, join(dir, 'definitions'))] }))
        .resolves.toBeDefined()
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('contributes AI catalog and Server Card links via agent-discovery:extend for discoverable servers', async () => {
    const links: Record<string, unknown>[] = []
    const caller = defineNuxtModule({
      meta: { name: 'agent-discovery-caller' },
      setup(_, nuxt) {
        nuxt.hook('modules:done', async () => {
          const callHook = nuxt.callHook as (name: string, registry: unknown) => Promise<void>
          await callHook('agent-discovery:extend', { links, userAgents: [] })
        })
      },
    })

    await load({
      modules: [
        [Mcp, {
          discovery: true,
          servers: {
            default: { websiteUrl: 'https://docs.example.com/mcp' },
            admin: { discovery: false },
            partner: { route: 'api/v1/mcp/' },
          },
        }],
        caller,
      ],
    })

    expect(links).toEqual([
      {
        href: '/.well-known/ai-catalog.json',
        rel: 'index',
        type: 'application/ai-catalog+json',
        title: 'AI catalog: MCP servers published by this site',
      },
      {
        href: '/mcp/server-card',
        rel: 'service-desc',
        type: 'application/mcp-server-card+json',
        title: 'MCP server card: MCP endpoint at /mcp',
        anchor: '/mcp',
      },
      {
        href: '/mcp',
        rel: 'service',
        title: 'MCP endpoint (streamable HTTP)',
        header: false,
      },
      {
        href: 'https://docs.example.com/mcp',
        rel: 'service-doc',
        type: 'text/html',
        anchor: '/mcp',
        header: false,
      },
      {
        href: '/api/v1/mcp/server-card',
        rel: 'service-desc',
        type: 'application/mcp-server-card+json',
        title: 'MCP server card: MCP endpoint at /api/v1/mcp',
        anchor: '/api/v1/mcp',
      },
      {
        href: '/api/v1/mcp',
        rel: 'service',
        title: 'MCP endpoint (streamable HTTP)',
        header: false,
      },
    ])
  })

  it('contributes links even when agent-discovery:extend fires before modules:done', async () => {
    const links: Record<string, unknown>[] = []
    const earlyCaller = defineNuxtModule({
      meta: { name: 'early-agent-discovery-caller' },
      async setup(_, nuxt) {
        const callHook = nuxt.callHook as (name: string, registry: unknown) => Promise<void>
        await callHook('agent-discovery:extend', { links, userAgents: [] })
      },
    })

    await load({
      modules: [[Mcp, { discovery: true }], earlyCaller],
    })

    expect(links.map(link => link.href)).toEqual([
      '/.well-known/ai-catalog.json',
      '/mcp/server-card',
      '/mcp',
    ])
  })

  it('omits agent-discovery:extend links when discovery is off or the build is static', async () => {
    for (const overrides of [
      { modules: [Mcp] },
      { modules: [[Mcp, { discovery: true }]], nitro: { static: true } },
      { modules: [[Mcp, { discovery: true }]], nitro: { preset: 'static' } },
    ] satisfies NuxtConfig[]) {
      const links: Record<string, unknown>[] = []
      const caller = defineNuxtModule({
        meta: { name: 'agent-discovery-caller' },
        setup(_, nuxt) {
          nuxt.hook('modules:done', async () => {
            const callHook = nuxt.callHook as (name: string, registry: unknown) => Promise<void>
            await callHook('agent-discovery:extend', { links, userAgents: [] })
          })
        },
      })
      await load({ ...overrides, modules: [...(overrides.modules ?? []), caller] })
      expect(links).toEqual([])
    }
  })
})
