import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, loadNuxt } from '@nuxt/kit'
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
function agentDiscovery(version: string, mcpServerCard: boolean) {
  return defineNuxtModule({
    meta: { name: 'nuxt-agent-discovery', version },
    setup(_, nuxt) {
      if (mcpServerCard) nuxt.options.runtimeConfig.agentDiscoveryMcp = { name: 'site' }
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
  it.each(['0.8.3', '0.9.0'])('refuses %s with mcpServerCard, before the bundler fails', async (version) => {
    await expect(load({ modules: [Mcp, agentDiscovery(version, true)] }))
      .rejects.toThrow(`nuxt-agent-discovery ${version} builds its MCP Server Card from \`listMcpDefinitions\`, which @nuxtjs/mcp-toolkit 1.x removed. Set \`agentDiscovery: { discovery: { mcpServerCard: false } }\``)
  })

  it.each([
    ['0.9.0 without mcpServerCard', agentDiscovery('0.9.0', false)],
    ['0.9.1 with mcpServerCard', agentDiscovery('0.9.1', true)],
  ])('accepts %s', async (_, module) => {
    await expect(load({ modules: [Mcp, module] })).resolves.toBeDefined()
  })
})
